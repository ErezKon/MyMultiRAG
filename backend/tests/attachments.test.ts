import fs from 'node:fs';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { claimAttachments, toContentBlocks } from '../src/chat/attachments.service';
import { config } from '../src/config';
import { AttachmentModel } from '../src/db/models/attachment.model';
import { ConversationModel } from '../src/db/models/conversation.model';
import * as storage from '../src/files/storage.service';
import { ALLOWED_USER, modelRecord, OTHER_USER, sessionCookie } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

const app = createApp();
const cookie = sessionCookie();
const otherCookie = sessionCookie(OTHER_USER);
const tmpDir = path.join(path.resolve(config.UPLOAD_DIR), '.tmp');
const tmpCount = () => (fs.existsSync(tmpDir) ? fs.readdirSync(tmpDir).length : 0);
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', name));
const samplePdf = fixture('sample.pdf');
const seeing = modelRecord('openai', 'gpt-test-a', { input: { image: true, pdf: true } });

describe('GET /config/public', () => {
    it('exposes the attachment limits and types', async () => {
        const res = await request(app).get('/api/config/public');
        expect(res.body).toMatchObject({
            chatAttachmentMaxMb: 1,
            chatAttachmentsMaxFiles: 2,
            chatAttachmentExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf'],
        });
    });
});

describe('toContentBlocks', () => {
    // Checked live: these are the shapes the installed LangChain classes convert correctly.
    it('uses one image shape for all providers, and a PDF shape per provider', async () => {
        const conversationId = new Types.ObjectId();
        const [png, pdf] = [Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('%PDF-1.4')];
        const files = [
            { _id: new Types.ObjectId(), name: 'a.png', mimeType: 'image/png', size: png.length },
            { _id: new Types.ObjectId(), name: 'b.pdf', mimeType: 'application/pdf', size: pdf.length },
        ];
        await storage.saveBuffer(`chat-${conversationId}`, String(files[0]._id), '.png', png);
        await storage.saveBuffer(`chat-${conversationId}`, String(files[1]._id), '.pdf', pdf);
        const image = { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } };
        const data = pdf.toString('base64');
        const standard = { type: 'file', source_type: 'base64', mime_type: 'application/pdf', data, metadata: { filename: 'b.pdf' } };
        const native = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: 'b.pdf' };
        for (const [provider, block] of [['openai', standard], ['google', standard], ['anthropic', native]] as const) {
            const budget = { remaining: 100 };
            expect(await toContentBlocks(conversationId, files, { provider, input: { image: true, pdf: true } }, budget)).toEqual([image, block]);
            expect(budget.remaining).toBe(100 - png.length - pdf.length);
        }
    });
});

describeWithMongo('chat attachments API (real MongoDB)', () => {
    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);

    async function newConversation(agentId: Types.ObjectId | null = null): Promise<string> {
        return (await ConversationModel.create({ userEmail: ALLOWED_USER.email, agentId, agentName: '', model: seeing.id })).id;
    }
    const url = (id: string, rest = '') => `/api/conversations/${id}/attachments${rest}`;
    const upload = (id: string, c = cookie) => request(app).post(url(id)).set('Cookie', c);
    async function uploadOne(id: string, bytes = Buffer.from('x'), name = 'a.png'): Promise<string> {
        const res = await upload(id).attach('files', bytes, name);
        expect(res.status).toBe(201);
        return String(res.body[0]._id);
    }
    const claim = (id: string, ids: string[]) => claimAttachments(ALLOWED_USER.email, new Types.ObjectId(id), ids, new Types.ObjectId(), seeing);
    const dirOf = (id: string) => storage.agentDir(`chat-${id}`);
    const expectNothingStored = async (id: string) => {
        expect(await AttachmentModel.countDocuments({ conversationId: id })).toBe(0);
        expect(fs.existsSync(dirOf(id))).toBe(false);
        expect(tmpCount()).toBe(0);
    };

    it('uploads, stores by id, and downloads the same bytes with the Hebrew name', async () => {
        const id = await newConversation();
        const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]);
        const res = await upload(id).attach('files', image, 'תמונה.PNG').attach('files', samplePdf, 'doc.pdf');
        expect(res.status).toBe(201);
        expect(res.body).toEqual([
            { _id: expect.any(String), name: 'תמונה.PNG', mimeType: 'image/png', size: 6 },
            { _id: expect.any(String), name: 'doc.pdf', mimeType: 'application/pdf', size: samplePdf.length },
        ]);
        const [png, pdf] = res.body as Array<{ _id: string }>;
        expect(fs.readdirSync(dirOf(id)).sort()).toEqual([`${png._id}.png`, `${pdf._id}.pdf`].sort());
        expect(tmpCount()).toBe(0);
        expect(await AttachmentModel.findById(png._id).lean()).toMatchObject({ userEmail: ALLOWED_USER.email, ext: '.png', messageId: null, createdAt: expect.any(Date) });

        const dl = await request(app).get(url(id, `/${png._id}/download`)).set('Cookie', cookie).buffer(true).parse((r, cb) => {
            const parts: Buffer[] = [];
            r.on('data', (c: Buffer) => parts.push(c));
            r.on('end', () => cb(null, Buffer.concat(parts)));
        });
        expect(dl.status).toBe(200);
        expect((dl.body as Buffer).equals(image)).toBe(true);
        expect(dl.headers['content-type']).toBe('image/png');
        expect(dl.headers['content-disposition']).toBe(`inline; filename="?????.PNG"; filename*=UTF-8''${encodeURIComponent('תמונה.PNG')}`);
    });

    it('refuses a wrong type (415), a big file (413), too many files (413) and no file (400), storing nothing', async () => {
        const id = await newConversation();
        const type = await upload(id).attach('files', Buffer.from('x'), 'notes.txt');
        expect([type.status, type.body.error.code]).toEqual([415, 'UNSUPPORTED_FILE_TYPE']);
        expect(type.body.error.message).toContain('.png, .jpg, .jpeg, .webp, .gif, .pdf');

        const big = await upload(id).attach('files', Buffer.alloc(config.CHAT_ATTACHMENT_MAX_MB * 1024 * 1024 + 1), 'big.png');
        expect([big.status, big.body.error.code]).toEqual([413, 'FILE_TOO_LARGE']);

        let req = upload(id);
        for (let i = 0; i <= config.CHAT_ATTACHMENTS_MAX_FILES; i++) req = req.attach('files', Buffer.from('x'), `f${i}.png`);
        const many = await req;
        expect([many.status, many.body.error.code]).toEqual([413, 'TOO_MANY_FILES']);

        const none = await upload(id).field('x', 'y');
        expect([none.status, none.body.error.code]).toEqual([400, 'NO_FILES']);
        await expectNothingStored(id);
    });

    it('refuses a damaged or password-protected PDF, and the files uploaded with it', async () => {
        const id = await newConversation();
        for (const [bytes, reason] of [
            [Buffer.from('%PDF-1.4 not really'), 'damaged'],
            [Buffer.alloc(0), 'damaged'],
            [fixture('locked.pdf'), 'password-protected'],
        ] as const) {
            const res = await upload(id).attach('files', Buffer.from('x'), 'ok.png').attach('files', bytes, 'חוזה.pdf');
            expect([res.status, res.body.error.code]).toEqual([400, 'UNREADABLE_PDF']);
            expect(res.body.error.message).toContain('"חוזה.pdf"');
            expect(res.body.error.message).toContain(reason);
            await expectNothingStored(id);
        }
        await uploadOne(id, fixture('scanned.pdf'), 'scan.pdf'); // a PDF without text is fine
    });

    it('refuses an agent conversation with OPEN_CHAT_ONLY', async () => {
        const id = await newConversation(new Types.ObjectId());
        const res = await upload(id).attach('files', Buffer.from('x'), 'a.png');
        expect([res.status, res.body.error.code]).toEqual([400, 'OPEN_CHAT_ONLY']);
        await expectNothingStored(id);
    });

    it('is 404 for another user and for an attachment of another conversation', async () => {
        const id = await newConversation();
        const fileId = await uploadOne(id);
        const foreign = [
            await upload(id, otherCookie).attach('files', Buffer.from('x'), 'a.png'),
            await request(app).delete(url(id, `/${fileId}`)).set('Cookie', otherCookie),
            await request(app).get(url(id, `/${fileId}/download`)).set('Cookie', otherCookie),
        ];
        expect(foreign.map((r) => [r.status, r.body.error?.code])).toEqual(Array(3).fill([404, 'CONVERSATION_NOT_FOUND']));

        const second = await newConversation();
        const mixed = [
            await request(app).delete(url(second, `/${fileId}`)).set('Cookie', cookie),
            await request(app).get(url(second, `/${fileId}/download`)).set('Cookie', cookie),
        ];
        expect(mixed.map((r) => [r.status, r.body.error?.code])).toEqual(Array(2).fill([404, 'ATTACHMENT_NOT_FOUND']));
        expect((await request(app).get(url(id, '/bad/download')).set('Cookie', cookie)).status).toBe(400);
        expect((await request(app).get(url(id, `/${fileId}/download`))).status).toBe(401);
        expect(fs.readdirSync(dirOf(id))).toEqual([`${fileId}.png`]);
    });

    it('deletes a pending attachment, but not one that was sent', async () => {
        const id = await newConversation();
        const [pending, sent] = [await uploadOne(id), await uploadOne(id)];
        await claim(id, [sent]);
        const del = (fileId: string) => request(app).delete(url(id, `/${fileId}`)).set('Cookie', cookie);
        expect((await del(pending)).status).toBe(204);
        expect((await del(pending)).status).toBe(404);
        const refused = await del(sent);
        expect([refused.status, refused.body.error.code]).toEqual([400, 'INVALID_ATTACHMENT']);
        expect(fs.readdirSync(dirOf(id))).toEqual([`${sent}.png`]);
    });

    it('gives the other attachments back when one disappears while being claimed', async () => {
        const id = await newConversation();
        const [kept, gone] = [await uploadOne(id), await uploadOne(id)];
        const updateMany = AttachmentModel.updateMany.bind(AttachmentModel);
        jest.spyOn(AttachmentModel, 'updateMany').mockImplementationOnce((async (...args: Parameters<typeof updateMany>) => {
            await AttachmentModel.deleteOne({ _id: gone });
            return updateMany(...args);
        }) as never);
        await expect(claim(id, [kept, gone])).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
        expect((await AttachmentModel.findById(kept).lean())!.messageId).toBeNull();
    });

    it('deleting the conversation removes its attachments and their directory only', async () => {
        const [id, other] = [await newConversation(), await newConversation()];
        await claim(id, [await uploadOne(id)]);
        await uploadOne(id);
        await uploadOne(other);
        expect((await request(app).delete(`/api/conversations/${id}`).set('Cookie', cookie)).status).toBe(204);
        await expectNothingStored(id);
        expect(await AttachmentModel.countDocuments({ conversationId: other })).toBe(1);
        expect(fs.readdirSync(dirOf(other))).toHaveLength(1);
    });
});
