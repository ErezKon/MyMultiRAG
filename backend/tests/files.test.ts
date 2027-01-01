import fs from 'node:fs';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { AgentModel } from '../src/db/models/agent.model';
import { ChunkModel } from '../src/db/models/chunk.model';
import { FileContentModel } from '../src/db/models/file-content.model';
import * as storage from '../src/files/storage.service';
import { ingestQueue } from '../src/ingestion/queue';
import { OTHER_USER, sessionCookie } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

// Phase 3: the real queue would now parse + embed uploaded files. These are API tests only, so the
// processor is a no-op (ingestion is covered by ingest.test.ts).
jest.mock('../src/ingestion/ingest.service', () => ({ processFile: async () => 'skipped' }));

const app = createApp();
const cookie = sessionCookie();
const tmpDir = path.join(path.resolve(config.UPLOAD_DIR), '.tmp');
const tmpCount = () => (fs.existsSync(tmpDir) ? fs.readdirSync(tmpDir).length : 0);

async function newAgent(name: string): Promise<string> {
    const res = await request(app).post('/api/agents').set('Cookie', cookie).send({ name });
    expect(res.status).toBe(201);
    return String(res.body._id);
}

const upload = (agentId: string) => request(app).post(`/api/agents/${agentId}/files`).set('Cookie', cookie);

describeWithMongo('files API (real MongoDB)', () => {
    let enqueue: jest.SpyInstance;

    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);
    beforeEach(() => {
        enqueue = jest.spyOn(ingestQueue, 'enqueue').mockImplementation(() => undefined);
    });

    it('uploads a Hebrew-named .txt: keeps the name, stores <agentId>/<fileId>.txt, pending, enqueued', async () => {
        const agentId = await newAgent('Hebrew');
        const content = Buffer.from('שלום עולם\nhello world\n', 'utf8');

        const res = await upload(agentId).attach('files', content, 'שלום.txt');

        expect(res.status).toBe(201);
        expect(res.body.files).toHaveLength(1);
        const file = res.body.files[0];
        expect(file).toMatchObject({
            originalName: 'שלום.txt',
            ext: '.txt',
            mimeType: 'text/plain',
            size: content.length,
            source: 'upload',
            status: 'pending',
            segmentCount: 0,
            charCount: 0,
            extraction: null,
        });
        const onDisk = path.join(path.resolve(config.UPLOAD_DIR), agentId, `${file._id}.txt`);
        expect(fs.readFileSync(onDisk).equals(content)).toBe(true);
        expect(enqueue).toHaveBeenCalledWith(agentId, file._id);
        expect(tmpCount()).toBe(0);

        // Download returns the same bytes, a UTF-8 file name and the right content type.
        const dl = await request(app)
            .get(`/api/agents/${agentId}/files/${file._id}/download`)
            .set('Cookie', cookie)
            .buffer(true)
            .parse((r, cb) => {
                const parts: Buffer[] = [];
                r.on('data', (c: Buffer) => parts.push(c));
                r.on('end', () => cb(null, Buffer.concat(parts)));
            });
        expect(dl.status).toBe(200);
        expect((dl.body as Buffer).equals(content)).toBe(true);
        expect(dl.headers['content-type']).toBe('text/plain; charset=utf-8');
        expect(dl.headers['content-disposition']).toBe(`inline; filename="????.txt"; filename*=UTF-8''${encodeURIComponent('שלום.txt')}`);
    });

    it('accepts several files in one request (field "files")', async () => {
        const agentId = await newAgent('Multi');
        const res = await upload(agentId)
            .attach('files', Buffer.from('a,b\n1,2\n'), 'data.CSV')
            .attach('files', Buffer.from('# T'), 'notes.md');
        expect(res.status).toBe(201);
        expect(res.body.files.map((f: { originalName: string; ext: string }) => [f.originalName, f.ext])).toEqual([
            ['data.CSV', '.csv'],
            ['notes.md', '.md'],
        ]);
        expect(enqueue).toHaveBeenCalledTimes(2);
    });

    it('unsupported extension → 415 with the accepted list, nothing stored', async () => {
        const agentId = await newAgent('Reject');
        const res = await upload(agentId).attach('files', Buffer.from('MZ'), 'virus.exe');
        expect(res.status).toBe(415);
        expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
        expect(res.body.error.message).toContain('.pdf');
        expect(fs.existsSync(storage.agentDir(agentId))).toBe(false);
        expect(tmpCount()).toBe(0);
        expect((await AgentModel.findById(agentId))?.files).toHaveLength(0);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('oversize file → 413, staging cleaned up, nothing stored', async () => {
        const agentId = await newAgent('Big');
        const res = await upload(agentId).attach('files', Buffer.alloc(config.MAX_UPLOAD_MB * 1024 * 1024 + 1, 'a'), 'big.txt');
        expect(res.status).toBe(413);
        expect(res.body.error.code).toBe('FILE_TOO_LARGE');
        expect(tmpCount()).toBe(0);
        expect(fs.existsSync(storage.agentDir(agentId))).toBe(false);
    });

    it('too many files → 413 TOO_MANY_FILES; no files / wrong field → 400', async () => {
        const agentId = await newAgent('Count');
        let req = upload(agentId);
        for (let i = 0; i <= config.MAX_FILES_PER_UPLOAD; i++) req = req.attach('files', Buffer.from('x'), `f${i}.txt`);
        const many = await req;
        expect(many.status).toBe(413);
        expect(many.body.error.code).toBe('TOO_MANY_FILES');

        const none = await upload(agentId).field('x', 'y');
        expect(none.status).toBe(400);
        expect(none.body.error.code).toBe('NO_FILES');

        const wrongField = await upload(agentId).attach('file', Buffer.from('x'), 'a.txt');
        expect(wrongField.status).toBe(400);
        expect(wrongField.body.error.code).toBe('UNEXPECTED_FIELD');
        expect(tmpCount()).toBe(0);
    });

    it('a malicious file name never reaches the path', async () => {
        const agentId = await newAgent('Escape');
        const res = await upload(agentId).attach('files', Buffer.from('x'), '../../../escape.txt');
        expect(res.status).toBe(201);
        const file = res.body.files[0];
        expect(file.originalName).toBe('escape.txt');
        expect(fs.readdirSync(storage.agentDir(agentId))).toEqual([`${file._id}.txt`]);
        expect(fs.existsSync(path.resolve(config.UPLOAD_DIR, '..', 'escape.txt'))).toBe(false);
    });

    it('unknown agent → 404 before anything is written; bad ids → 400', async () => {
        const res = await upload(new Types.ObjectId().toHexString()).attach('files', Buffer.from('x'), 'a.txt');
        expect(res.status).toBe(404);
        expect(tmpCount()).toBe(0);
        expect((await upload('nope').attach('files', Buffer.from('x'), 'a.txt')).status).toBe(400);
        const agentId = await newAgent('Ids');
        const dl = await request(app).get(`/api/agents/${agentId}/files/bad/download`).set('Cookie', cookie);
        expect(dl.status).toBe(400);
        const missing = await request(app).delete(`/api/agents/${agentId}/files/${new Types.ObjectId()}`).set('Cookie', cookie);
        expect(missing.status).toBe(404);
        expect(missing.body.error.code).toBe('FILE_NOT_FOUND');
    });

    it('another user gets 404 on every file route, and nothing changes', async () => {
        const agentId = await newAgent('Private files');
        const res = await upload(agentId).attach('files', Buffer.from('secret'), 's.txt');
        const fileId = String(res.body.files[0]._id);
        enqueue.mockClear();
        const fetchSpy = jest.spyOn(globalThis, 'fetch');
        const other = sessionCookie(OTHER_USER);
        const base = `/api/agents/${agentId}/files`;

        const attempts = [
            await request(app).post(base).set('Cookie', other).attach('files', Buffer.from('x'), 'x.txt'),
            await request(app).post(`${base}/drive`).set('Cookie', other).send({ accessToken: 't', files: [{ id: 'a', name: 'a.txt', mimeType: 'text/plain' }] }),
            await request(app).delete(`${base}/${fileId}`).set('Cookie', other),
            await request(app).post(`${base}/${fileId}/reindex`).set('Cookie', other),
            await request(app).get(`${base}/${fileId}/download`).set('Cookie', other),
        ];

        expect(attempts.map((r) => [r.status, r.body.error?.code])).toEqual(Array(5).fill([404, 'AGENT_NOT_FOUND']));
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(enqueue).not.toHaveBeenCalled();
        expect(tmpCount()).toBe(0);
        expect(fs.readdirSync(storage.agentDir(agentId))).toEqual([`${fileId}.txt`]);
        expect((await AgentModel.findById(agentId))?.files.map((f) => f._id.toHexString())).toEqual([fileId]);
    });

    it('DELETE file removes the bytes, extracted text and chunks', async () => {
        const agentId = await newAgent('DelFile');
        const res = await upload(agentId).attach('files', Buffer.from('bye'), 'bye.txt').attach('files', Buffer.from('stay'), 'stay.txt');
        const [bye, stay] = res.body.files as Array<{ _id: string }>;
        const fileId = new Types.ObjectId(bye._id);
        await FileContentModel.create({ agentId, fileId, segments: [] });
        await ChunkModel.create({ agentId, fileId, fileName: 'bye.txt', segmentLabel: 'Document', index: 0, text: 'bye', embedding: [1], embeddingModel: 'm' });

        const del = await request(app).delete(`/api/agents/${agentId}/files/${bye._id}`).set('Cookie', cookie);
        expect(del.status).toBe(204);
        expect(fs.existsSync(storage.pathFor(agentId, bye._id, '.txt'))).toBe(false);
        expect(fs.existsSync(storage.pathFor(agentId, stay._id, '.txt'))).toBe(true);
        expect(await FileContentModel.countDocuments({ fileId })).toBe(0);
        expect(await ChunkModel.countDocuments({ fileId })).toBe(0);
        const agent = await AgentModel.findById(agentId);
        expect(agent?.files.map((f) => f._id.toHexString())).toEqual([stay._id]);
    });

    it('reindex resets the status to pending, clears the error and enqueues → 202', async () => {
        const agentId = await newAgent('Reindex');
        const res = await upload(agentId).attach('files', Buffer.from('x'), 'r.txt');
        const fileId = String(res.body.files[0]._id);
        await AgentModel.updateOne({ _id: agentId, 'files._id': fileId }, { $set: { 'files.$.status': 'error', 'files.$.error': 'boom' } });
        enqueue.mockClear();

        const re = await request(app).post(`/api/agents/${agentId}/files/${fileId}/reindex`).set('Cookie', cookie);
        expect(re.status).toBe(202);
        expect(re.body.files[0].status).toBe('pending');
        expect(re.body.files[0].error).toBeUndefined();
        expect(enqueue).toHaveBeenCalledWith(agentId, fileId);
    });

    it('download of a file missing on disk → 404 FILE_MISSING', async () => {
        const agentId = await newAgent('Missing');
        const res = await upload(agentId).attach('files', Buffer.from('x'), 'm.txt');
        const fileId = String(res.body.files[0]._id);
        fs.rmSync(storage.pathFor(agentId, fileId, '.txt'));
        const dl = await request(app).get(`/api/agents/${agentId}/files/${fileId}/download`).set('Cookie', cookie);
        expect(dl.status).toBe(404);
        expect(dl.body.error.code).toBe('FILE_MISSING');
    });

    describe('POST /files/drive', () => {
        it('stores successful files and returns {agent, failed}', async () => {
            const agentId = await newAgent('Drive');
            jest.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(new Response('drive text', { status: 200 }))
                .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Forbidden' } }), { status: 403 }));
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);

            const res = await request(app)
                .post(`/api/agents/${agentId}/files/drive`)
                .set('Cookie', cookie)
                .send({
                    accessToken: 'ya29.token',
                    files: [
                        { id: 'ok1', name: 'מכתב.txt', mimeType: 'text/plain' },
                        { id: 'no1', name: 'closed.pdf', mimeType: 'application/pdf' },
                    ],
                });

            expect(res.status).toBe(201);
            expect(res.body.failed).toEqual([{ name: 'closed.pdf', reason: 'Google Drive returned HTTP 403: Forbidden' }]);
            expect(res.body.agent.files).toHaveLength(1);
            expect(res.body.agent.files[0]).toMatchObject({ originalName: 'מכתב.txt', source: 'gdrive', driveFileId: 'ok1', status: 'pending' });
            expect(JSON.stringify(res.body)).not.toContain('ya29.token');
            expect(enqueue).toHaveBeenCalledTimes(1);
        });

        it('returns 200 with the reasons when every file failed', async () => {
            const agentId = await newAgent('DriveFail');
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);
            const res = await request(app)
                .post(`/api/agents/${agentId}/files/drive`)
                .set('Cookie', cookie)
                .send({ accessToken: 't', files: [{ id: 'f', name: 'Folder', mimeType: 'application/vnd.google-apps.folder' }] });
            expect(res.status).toBe(200);
            expect(res.body.agent.files).toHaveLength(0);
            expect(res.body.failed).toHaveLength(1);
        });

        it('validates the body', async () => {
            const agentId = await newAgent('DriveBad');
            const bad = [
                {},
                { accessToken: 't', files: [] },
                { accessToken: 't', files: [{ id: '../x', name: 'a', mimeType: 'text/plain' }] },
                { accessToken: '', files: [{ id: 'a', name: 'a', mimeType: 'text/plain' }] },
            ];
            for (const body of bad) {
                const res = await request(app).post(`/api/agents/${agentId}/files/drive`).set('Cookie', cookie).send(body);
                expect(res.status).toBe(400);
            }
        });
    });
});
