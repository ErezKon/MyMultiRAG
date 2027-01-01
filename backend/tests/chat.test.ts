import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { AgentModel } from '../src/db/models/agent.model';
import { AttachmentModel } from '../src/db/models/attachment.model';
import { ConversationModel } from '../src/db/models/conversation.model';
import { MessageModel } from '../src/db/models/message.model';
import * as storage from '../src/files/storage.service';
import { setModelSnapshot } from '../src/llm/catalog/catalog.service';
import type { PlainAnswerParams } from '../src/chat/plain-stream';
import type { StreamAnswerParams } from '../src/rag/rag-agent';
import type { SourceCollector } from '../src/rag/sources';
import anthropicAnswer from './fixtures/web-anthropic.json';
import { ALLOWED_USER, modelRecord, OTHER_USER, providerInfo, sessionCookie } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

type Script = (p: StreamAnswerParams, collector: SourceCollector) => Promise<string>;
const mockRag: { collector?: SourceCollector; script?: Script; calls: StreamAnswerParams[]; models: unknown[][] } = { calls: [], models: [] };

// The RAG agent is mocked; buildTools captures the request's collector so scripts can register sources.
jest.mock('../src/rag/tools', () => ({
    ...jest.requireActual('../src/rag/tools'),
    buildTools: (_agentId: string, collector: SourceCollector) => {
        mockRag.collector = collector;
        return [];
    },
}));
jest.mock('../src/rag/rag-agent', () => ({
    createRagAgent: () => ({}),
    streamAnswer: (p: StreamAnswerParams) => {
        mockRag.calls.push(p);
        return mockRag.script!(p, mockRag.collector!);
    },
}));
type PlainScript = (p: PlainAnswerParams) => Promise<string>;
const mockPlain: { script?: PlainScript; message?: unknown; calls: PlainAnswerParams[] } = { calls: [] };
jest.mock('../src/chat/plain-stream', () => ({
    streamPlainAnswer: async (p: PlainAnswerParams) => {
        mockPlain.calls.push(p);
        return { text: await mockPlain.script!(p), message: mockPlain.message ?? null };
    },
}));
jest.mock('../src/llm/llm-provider', () => ({
    createChatModel: (...args: unknown[]) => {
        mockRag.models.push(args);
        return {};
    },
}));
jest.mock('../src/ingestion/ingest.service', () => ({ processFile: async () => 'skipped' }));

const app = createApp();
const cookie = sessionCookie();
const otherCookie = sessionCookie(OTHER_USER);

interface SseEvent {
    event: string;
    data: any;
}

function parseSse(raw: string): SseEvent[] {
    return raw
        .split('\n\n')
        .filter((block) => block.trim() && !block.startsWith(':'))
        .map((block) => ({ event: /^event: (.+)$/m.exec(block)![1], data: JSON.parse(/^data: (.+)$/m.exec(block)![1]) }));
}

function postMessage(conversationId: string, body: object, c = cookie) {
    return request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Cookie', c)
        .send(body)
        .buffer(true)
        .parse((res, cb) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => (data += chunk));
            res.on('end', () => cb(null, data));
        });
}

/** Send a message, drop the connection after the first token; returns the assistant message saved then. */
async function disconnectAfterToken(id: string, beforeDrop: () => Promise<void> = async () => undefined) {
    const server = app.listen(0);
    try {
        const { port } = server.address() as AddressInfo;
        const req = await new Promise<http.ClientRequest>((resolve, reject) => {
            const r = http.request({ port, method: 'POST', path: `/api/conversations/${id}/messages`, headers: { cookie, 'content-type': 'application/json' } });
            r.on('response', (res) => {
                let buf = '';
                res.setEncoding('utf8');
                res.on('data', (d: string) => {
                    buf += d;
                    if (buf.includes('event: token')) resolve(r);
                });
                res.on('error', () => undefined);
            });
            r.on('error', () => undefined);
            setTimeout(() => reject(new Error('no token event')), 5000);
            r.end(JSON.stringify({ content: 'long question' }));
        });
        await beforeDrop();
        req.destroy();
        let assistant = null;
        for (let i = 0; i < 50 && !assistant; i++) {
            await new Promise((r) => setTimeout(r, 50));
            assistant = await MessageModel.findOne({ conversationId: id, role: 'assistant' }).lean();
        }
        return assistant;
    } finally {
        await new Promise((r) => server.close(r));
    }
}

const register = (c: SourceCollector, i: number) =>
    c.register({ key: `chunk:${i}`, fileId: new Types.ObjectId().toHexString(), fileName: `file${i}.pdf`, label: `Page ${i}`, text: `passage ${i}`, retrieved: true });

describeWithMongo('chat + conversations API (real MongoDB, RAG agent mocked)', () => {
    let agentId: string;

    beforeAll(async () => {
        await connectTestDb();
        setModelSnapshot([providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])], new Date('2026-01-02T03:04:05Z'));
        const agent = await AgentModel.create({
            ownerEmail: ALLOWED_USER.email,
            name: 'Car',
            files: [{ originalName: 'big.pdf', ext: '.pdf', mimeType: 'application/pdf', size: 1, source: 'upload', status: 'ready', segmentCount: 1, charCount: 1_000_000 }],
        });
        agentId = agent.id;
    });
    afterAll(disconnectTestDb);
    beforeEach(() => {
        mockRag.calls = [];
        mockRag.models = [];
        mockRag.script = undefined;
        mockPlain.calls = [];
        mockPlain.script = undefined;
        mockPlain.message = undefined;
    });

    async function newConversation(c = cookie, model = 'claude-test-1'): Promise<string> {
        const res = await request(app).post('/api/conversations').set('Cookie', c).send({ agentId, model });
        expect(res.status).toBe(201);
        return String(res.body._id);
    }

    it('GET /models returns the snapshot, the default model and the refresh time', async () => {
        const res = await request(app).get('/api/models').set('Cookie', cookie);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            providers: [providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])],
            defaultModel: 'claude-test-1',
            refreshedAt: '2026-01-02T03:04:05.000Z',
        });
        expect((await request(app).get('/api/models')).status).toBe(401);
    });

    it('streams start → tool → token → sources → title → done, persists both messages, cites only [n] used', async () => {
        const id = await newConversation();
        mockRag.script = async (p, collector) => {
            p.emit({ type: 'tool', status: 'start', id: 't1', name: 'search_documents', args: { query: 'פוליסה' } });
            [1, 2, 3].forEach((i) => register(collector, i));
            p.emit({ type: 'tool', status: 'end', id: 't1', name: 'search_documents', result: 'Found 3 passage(s) for "פוליסה":\n\n[1] …' });
            p.emit({ type: 'token', text: 'הפוליסה בתוקף ' });
            p.emit({ type: 'token', text: '[2].' });
            return 'הפוליסה בתוקף [2].';
        };

        const res = await postMessage(id, { content: '  מתי   פג תוקף\nהפוליסה של הרכב שלי? אני צריך לדעת את התאריך המדויק בבקשה  ' });

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
        expect(res.headers['cache-control']).toBe('no-cache, no-transform');
        expect(res.headers['x-accel-buffering']).toBe('no');
        const events = parseSse(res.body);
        expect(events.map((e) => e.event)).toEqual(['start', 'tool', 'tool', 'token', 'token', 'sources', 'title', 'done']);
        expect(events[1].data).toEqual({ id: 't1', name: 'search_documents', status: 'start', summary: 'Searching documents: פוליסה' });
        expect(events[2].data).toEqual({ id: 't1', name: 'search_documents', status: 'end', summary: 'Found 3 passage(s) for "פוליסה":' });
        expect(events[5].data.sources).toEqual([expect.objectContaining({ n: 2, fileName: 'file2.pdf', label: 'Page 2', snippet: 'passage 2' })]);
        const title = 'מתי פג תוקף הפוליסה של הרכב שלי? אני צריך לדעת את התאריך המד';
        expect(title).toHaveLength(60);
        expect(events[6].data).toEqual({ title });

        const messages = await MessageModel.find({ conversationId: id }).sort({ createdAt: 1 }).lean();
        expect(messages.map((m) => [m.role, m.status])).toEqual([['user', 'complete'], ['assistant', 'complete']]);
        expect(String(messages[0]._id)).toBe(events[0].data.userMessageId);
        expect(String(messages[1]._id)).toBe(events[7].data.messageId);
        expect(messages[1]).toMatchObject({ content: 'הפוליסה בתוקף [2].', model: 'claude-test-1' });
        expect(messages[1].sources!.map((s) => s.n)).toEqual([2]);
        expect((await ConversationModel.findById(id).lean())!.title).toBe(title);

        // Second exchange: history is sent, no title event, model switch is persisted.
        mockRag.script = async (p) => {
            p.emit({ type: 'token', text: 'No citations here.' });
            return 'No citations here.';
        };
        const second = parseSse((await postMessage(id, { content: 'thanks', model: 'claude-test-2' })).body);
        expect(second.map((e) => e.event)).toEqual(['start', 'token', 'sources', 'done']);
        expect(second[2].data.sources).toEqual([]);
        expect(mockRag.calls[1].history).toEqual([
            { role: 'user', content: 'מתי   פג תוקף\nהפוליסה של הרכב שלי? אני צריך לדעת את התאריך המדויק בבקשה' },
            { role: 'assistant', content: 'הפוליסה בתוקף [2].' },
        ]);
        expect(mockRag.calls[1].userText).toBe('thanks');
        expect((await ConversationModel.findById(id).lean())!.model).toBe('claude-test-2');
        const last = await MessageModel.findOne({ conversationId: id, role: 'assistant' }).sort({ createdAt: -1 }).lean();
        expect(last!.model).toBe('claude-test-2');
    });

    it('with no [n] in the answer, sends every retrieved source (max 8)', async () => {
        const id = await newConversation();
        mockRag.script = async (p, collector) => {
            for (let i = 1; i <= 10; i++) register(collector, i);
            p.emit({ type: 'token', text: 'Summary.' });
            return 'Summary.';
        };
        const events = parseSse((await postMessage(id, { content: 'summarise' })).body);
        expect(events.find((e) => e.event === 'sources')!.data.sources.map((s: { n: number }) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('on a provider auth error: saves status error and sends a safe error event', async () => {
        const id = await newConversation();
        mockRag.script = async (p) => {
            p.emit({ type: 'token', text: 'Partial ' });
            throw Object.assign(new Error('401 {"type":"authentication_error","message":"invalid x-api-key sk-secret"}'), { status: 401 });
        };
        const res = await postMessage(id, { content: 'hello' });
        const events = parseSse(res.body);
        expect(events.map((e) => e.event)).toEqual(['start', 'token', 'title', 'error']);
        expect(events[3].data).toEqual({ message: 'The Anthropic API key was rejected' });
        expect(res.body).not.toContain('sk-secret');
        const assistant = await MessageModel.findOne({ conversationId: id, role: 'assistant' }).lean();
        expect(assistant).toMatchObject({ status: 'error', content: 'Partial ' });
    });

    it('client disconnect aborts the run and saves the partial answer; a parallel message gets 409', async () => {
        const id = await newConversation();
        let aborted = false;
        mockRag.script = async (p) => {
            p.emit({ type: 'token', text: 'Half an ans' });
            return new Promise<string>((_resolve, reject) => {
                p.signal!.addEventListener('abort', () => {
                    aborted = true;
                    reject(new Error('Aborted'));
                });
            });
        };

        const assistant = await disconnectAfterToken(id, async () => {
            const busy = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: 'again' });
            expect(busy.status).toBe(409);
            expect(busy.body.error.code).toBe('CONVERSATION_BUSY');
        });
        expect(aborted).toBe(true);
        expect(assistant).toMatchObject({ status: 'partial', content: 'Half an ans', model: 'claude-test-1' });

        // The lock is released: the conversation accepts a new message.
        mockRag.script = async () => '';
        expect(parseSse((await postMessage(id, { content: 'retry' })).body).pop()!.event).toBe('done');
    });

    describe('open chat', () => {
        async function newOpenChat(body: object = {}, c = cookie): Promise<string> {
            const res = await request(app).post('/api/conversations').set('Cookie', c).send({ model: 'claude-test-1', ...body });
            expect(res.status).toBe(201);
            expect(res.body).toMatchObject({ agentId: null, agentName: '', title: 'New chat' });
            return String(res.body._id);
        }
        const say = (...tokens: string[]): PlainScript => async (p) => {
            tokens.forEach((text) => p.emit({ type: 'token', text }));
            return tokens.join('');
        };

        it('is created without an agentId, or with null', async () => {
            await newOpenChat();
            await newOpenChat({ agentId: null });
            const bad = await request(app).post('/api/conversations').set('Cookie', cookie).send({ agentId: '', model: 'claude-test-1' });
            expect(bad.status).toBe(400);
        });

        it('streams start → token → sources([]) → title → done, persists, and sends the history on the second turn', async () => {
            const id = await newOpenChat();
            mockPlain.script = say('Paris ', '[1].');
            const events = parseSse((await postMessage(id, { content: 'Capital of France?' })).body);
            expect(events.map((e) => e.event)).toEqual(['start', 'token', 'token', 'sources', 'title', 'done']);
            expect(events[3].data).toEqual({ sources: [] });
            expect(events[4].data).toEqual({ title: 'Capital of France?' });

            const messages = await MessageModel.find({ conversationId: id }).sort({ createdAt: 1, _id: 1 }).lean();
            expect(messages.map((m) => [m.role, m.status, m.content])).toEqual([
                ['user', 'complete', 'Capital of France?'],
                ['assistant', 'complete', 'Paris [1].'],
            ]);
            expect(messages[1]).toMatchObject({ model: 'claude-test-1', sources: [] });
            expect(String(messages[1]._id)).toBe(events[5].data.messageId);
            expect((await ConversationModel.findById(id).lean())!.agentId).toBeNull();

            mockPlain.script = say('Berlin.');
            const second = parseSse((await postMessage(id, { content: 'And Germany?' })).body);
            expect(second.map((e) => e.event)).toEqual(['start', 'token', 'sources', 'done']);
            expect(mockPlain.calls[1]).toMatchObject({
                history: [
                    { role: 'user', content: 'Capital of France?' },
                    { role: 'assistant', content: 'Paris [1].' },
                ],
                userContent: 'And Germany?',
                systemPrompt: expect.stringContaining('general assistant'),
            });
            expect(mockPlain.calls[1].tools).toBeUndefined();
            expect(mockRag.calls).toHaveLength(0);
        });

        it('saves the partial answer when the client disconnects', async () => {
            const id = await newOpenChat();
            mockPlain.script = (p) => {
                p.emit({ type: 'token', text: 'Half' });
                return new Promise((_resolve, reject) => p.signal!.addEventListener('abort', () => reject(new Error('Aborted'))));
            };
            expect(await disconnectAfterToken(id)).toMatchObject({ status: 'partial', content: 'Half', sources: [] });
        });

        it('sends a safe error and saves status error when the model fails', async () => {
            const id = await newOpenChat();
            mockPlain.script = async () => {
                throw Object.assign(new Error('429 sk-secret'), { status: 429 });
            };
            const events = parseSse((await postMessage(id, { content: 'q' })).body);
            expect(events.map((e) => e.event)).toEqual(['start', 'title', 'error']);
            expect(events[2].data.message).toBe('The Anthropic rate limit was reached; please try again shortly');
            expect(await MessageModel.findOne({ conversationId: id, role: 'assistant' }).lean()).toMatchObject({ status: 'error', sources: [] });
        });

        it('GET ?agentId=none lists only the caller’s open chats; agent chats keep working', async () => {
            await ConversationModel.deleteMany({});
            const open = await newOpenChat();
            const withAgent = await newConversation();
            const theirs = await newOpenChat({}, otherCookie);
            const list = async (agent: string | undefined, c = cookie) => {
                const res = await request(app).get('/api/conversations').query(agent ? { agentId: agent } : {}).set('Cookie', c);
                expect(res.status).toBe(200);
                return res.body.map((x: { _id: string }) => x._id).sort();
            };
            expect(await list('none')).toEqual([open]);
            expect(await list('none', otherCookie)).toEqual([theirs]);
            expect(await list(agentId)).toEqual([withAgent]);
            expect(await list(undefined)).toEqual([open, withAgent].sort());
            expect((await postMessage(open, { content: 'q' }, otherCookie)).status).toBe(404);

            mockRag.script = async () => 'from the agent';
            expect(parseSse((await postMessage(withAgent, { content: 'q' })).body).pop()!.event).toBe('done');
            expect(mockRag.calls).toHaveLength(1);
            expect(mockPlain.calls).toHaveLength(0);
            // Leave no conversation of the other user behind: a later test counts them.
            await ConversationModel.deleteMany({});
        });
    });

    describe('attachments in open chat', () => {
        const seeing = modelRecord('anthropic', 'claude-test-see', { input: { image: true, pdf: true } });
        const imagesOnly = modelRecord('anthropic', 'claude-test-img', { input: { image: true, pdf: false } });
        const PDF = fs.readFileSync(path.join(__dirname, 'fixtures/sample.pdf'));
        const PNG = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1');
        const text = (t: string) => ({ type: 'text', text: t });
        const image = (bytes: Buffer, mime = 'image/png') => ({ type: 'image_url', image_url: { url: `data:${mime};base64,${bytes.toString('base64')}` } });
        const pdf = (bytes: Buffer, title: string) => ({
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') },
            title,
        });

        beforeAll(() => setModelSnapshot([providerInfo('anthropic', [seeing, imagesOnly, 'claude-test-1'])]));
        afterAll(() => setModelSnapshot([providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])]));
        beforeEach(() => {
            mockPlain.script = async () => 'ok';
        });

        async function newChat(): Promise<string> {
            const res = await request(app).post('/api/conversations').set('Cookie', cookie).send({ model: seeing.id });
            return String(res.body._id);
        }
        async function attach(id: string, bytes: Buffer, name: string): Promise<string> {
            const res = await request(app).post(`/api/conversations/${id}/attachments`).set('Cookie', cookie).attach('files', bytes, name);
            expect(res.status).toBe(201);
            return String(res.body[0]._id);
        }
        const send = async (id: string, content: string, body: object = {}) => {
            expect(parseSse((await postMessage(id, { content, ...body })).body).pop()!.event).toBe('done');
            return mockPlain.calls[mockPlain.calls.length - 1];
        };
        /** A refused message: the JSON error, with nothing saved or claimed. */
        async function refused(id: string, body: object) {
            const before = await MessageModel.countDocuments({ conversationId: id });
            const claimed = await AttachmentModel.countDocuments({ conversationId: id, messageId: { $ne: null } });
            const res = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: 'q', ...body });
            expect(res.status).toBe(400);
            expect(await MessageModel.countDocuments({ conversationId: id })).toBe(before);
            expect(await AttachmentModel.countDocuments({ conversationId: id, messageId: { $ne: null } })).toBe(claimed);
            return res.body.error.code;
        }

        it('sends the files as content blocks in the given order, stores them on the message, and sends them again next turn', async () => {
            const id = await newChat();
            const doc = PDF;
            const pngId = await attach(id, PNG, 'תמונה.png');
            const pdfId = await attach(id, doc, 'doc.pdf');
            const blocks = [text('what is this?'), pdf(doc, 'doc.pdf'), image(PNG)];

            const first = await send(id, 'what is this?', { attachmentIds: [pdfId, pngId] });
            expect(first.userContent).toEqual(blocks);
            expect(first.history).toEqual([]);

            const got = await request(app).get(`/api/conversations/${id}`).set('Cookie', cookie);
            expect(got.body.messages[0].attachments).toEqual([
                { _id: pdfId, name: 'doc.pdf', mimeType: 'application/pdf', size: doc.length },
                { _id: pngId, name: 'תמונה.png', mimeType: 'image/png', size: PNG.length },
            ]);
            expect(got.body.messages[1].attachments).toBeUndefined();
            expect((await AttachmentModel.find({ conversationId: id }).lean()).map((a) => String(a.messageId))).toEqual(Array(2).fill(got.body.messages[0]._id));

            const second = await send(id, 'and now?');
            expect(second.userContent).toBe('and now?');
            expect(second.history).toEqual([
                { role: 'user', content: blocks },
                { role: 'assistant', content: 'ok' },
            ]);
            // A model that takes images only gets a note instead of the PDF.
            const third = await send(id, 'again', { model: imagesOnly.id });
            expect(third.history[0].content).toEqual([text('what is this?'), text('[Attachment not sent: doc.pdf]'), image(PNG)]);
        });

        it('declares the real type of an image with a wrong extension', async () => {
            const id = await newChat();
            const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');
            const call = await send(id, 'q', { attachmentIds: [await attach(id, webp, 'photo.jpg')] });
            expect(call.userContent).toEqual([text('q'), image(webp, 'image/webp')]);
        });

        it('re-sends the newest files within the budget and replaces the rest', async () => {
            const id = await newChat();
            const big = Buffer.alloc(600 * 1024, 1); // the budget is 1 MB (tests/setup.ts)
            await send(id, 'one', { attachmentIds: [await attach(id, big, 'old.png')] });
            await send(id, 'two', { attachmentIds: [await attach(id, big, 'new.png')] });
            const { history } = await send(id, 'three');
            expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
            expect(history[0].content).toEqual([text('one'), text('[Attachment not sent: old.png]')]);
            // Not toEqual: a diff of the base64 data would be unreadable.
            const [question, sent] = history[2].content as Array<{ text?: string; image_url?: { url: string } }>;
            expect(question).toEqual(text('two'));
            expect(sent.image_url!.url.endsWith(big.toString('base64'))).toBe(true);
        });

        it('keeps the files of a question whose answer failed', async () => {
            const id = await newChat();
            const fileId = await attach(id, PNG, 'a.png');
            mockPlain.script = async () => {
                throw new Error('boom');
            };
            await postMessage(id, { content: 'one', attachmentIds: [fileId] });
            mockPlain.script = async () => 'ok';
            await send(id, 'two');
            expect((await send(id, 'three')).history).toEqual([
                { role: 'user', content: [text('one\n\ntwo'), image(PNG)] },
                { role: 'assistant', content: 'ok' },
            ]);
        });

        it('replaces a file that is missing on disk', async () => {
            const id = await newChat();
            const fileId = await attach(id, PNG, 'gone.png');
            fs.rmSync(storage.pathFor(`chat-${id}`, fileId, '.png'));
            expect((await send(id, 'q', { attachmentIds: [fileId] })).userContent).toEqual([text('q'), text('[Attachment not sent: gone.png]')]);
        });

        it('refuses a file type the model does not take', async () => {
            const id = await newChat();
            const pdfId = await attach(id, PDF, 'doc.pdf');
            expect(await refused(id, { attachmentIds: [pdfId], model: imagesOnly.id })).toBe('ATTACHMENT_NOT_SUPPORTED');
            expect(await refused(id, { attachmentIds: [pdfId], model: 'claude-test-1' })).toBe('ATTACHMENT_NOT_SUPPORTED');
            await send(id, 'q', { attachmentIds: [pdfId] }); // still pending, and the conversation is not locked
        });

        it('refuses ids that are already sent, foreign, unknown, malformed or too many', async () => {
            const id = await newChat();
            const sentId = await attach(id, PNG, 'a.png');
            await send(id, 'q', { attachmentIds: [sentId] });
            const pendingId = await attach(id, PNG, 'b.png');
            const elsewhere = await attach(await newChat(), PNG, 'c.png');
            for (const bad of [sentId, elsewhere, new Types.ObjectId().toHexString()]) {
                expect(await refused(id, { attachmentIds: [pendingId, bad] })).toBe('INVALID_ATTACHMENT');
            }
            expect(await refused(id, { attachmentIds: ['nope'] })).toBe('VALIDATION_ERROR');
            expect(await refused(id, { attachmentIds: Array(3).fill(pendingId) })).toBe('VALIDATION_ERROR');
        });

        it('refuses attachments in an agent chat', async () => {
            const id = await newConversation(cookie, seeing.id);
            expect(await refused(id, { attachmentIds: [new Types.ObjectId().toHexString()] })).toBe('OPEN_CHAT_ONLY');
            expect(mockRag.calls).toHaveLength(0);
        });
    });

    describe('web search in open chat', () => {
        const searcher = modelRecord('anthropic', 'claude-test-web', { webSearch: true });
        const plain = modelRecord('anthropic', 'claude-test-1');

        beforeAll(() => setModelSnapshot([providerInfo('anthropic', [searcher, plain])]));
        afterAll(() => setModelSnapshot([providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])]));
        beforeEach(() => {
            mockPlain.message = anthropicAnswer;
            mockPlain.script = async (p) => {
                p.emit({ type: 'token', text: 'ok' });
                return 'ok';
            };
        });

        const create = (body: object) => request(app).post('/api/conversations').set('Cookie', cookie).send(body);
        const newChat = async (body: object = {}) => String((await create({ model: searcher.id, ...body })).body._id);
        const stored = async (id: string) => (await ConversationModel.findById(id).lean())!.webSearch;
        /** Send a message; returns the events, whether the model got the search tool, and the prompt. */
        async function send(id: string, body: object = {}) {
            const events = parseSse((await postMessage(id, { content: 'q', ...body })).body);
            expect(events[events.length - 1].event).toBe('done');
            const { tools, systemPrompt } = mockPlain.calls[mockPlain.calls.length - 1];
            return { events, tools, systemPrompt };
        }

        it('binds the tool, sends the tool event after start, and sends and stores the web sources', async () => {
            const id = await newChat();
            const { events, tools, systemPrompt } = await send(id, { webSearch: true });
            expect(tools).toEqual([expect.objectContaining({ type: 'web_search_20250305' })]);
            expect(systemPrompt).toContain('You can search the web');
            expect(events.map((e) => e.event)).toEqual(['start', 'tool', 'token', 'sources', 'title', 'done']);
            expect(events[1].data).toEqual({ id: 'web', name: 'web_search', status: 'start', summary: 'Searching the web…' });
            const { sources } = events[3].data;
            expect(sources).toHaveLength(10);
            expect(sources[0]).toEqual({
                n: 1,
                kind: 'web',
                url: 'https://thestacksentinel.com/nodejs/releases/',
                fileName: 'Latest Node.js Version: 26.15.1 LTS and All Release Dates',
                label: 'thestacksentinel.com',
                snippet: 'Latest Node.js LTS: 26.15.1 (December 17, 2026).',
            });
            const got = await request(app).get(`/api/conversations/${id}`).set('Cookie', cookie);
            expect(got.body.messages[1].sources).toEqual(sources);
            expect(got.body.conversation.webSearch).toBe(true);
        });

        it('keeps the setting for the next message until it is turned off', async () => {
            const id = await newChat({ webSearch: true });
            expect((await send(id)).tools).toHaveLength(1);
            const off = await send(id, { webSearch: false });
            expect(off.tools).toBeUndefined();
            expect(off.systemPrompt).toContain('You cannot search the web');
            expect(off.events.map((e) => e.event)).toEqual(['start', 'token', 'sources', 'done']);
            expect(off.events[2].data).toEqual({ sources: [] });
            expect(await stored(id)).toBe(false);
            expect((await send(id)).tools).toBeUndefined();
        });

        it('runs without search, silently, on a model that has none', async () => {
            const id = await newChat();
            const { events, tools } = await send(id, { webSearch: true, model: plain.id });
            expect(tools).toBeUndefined();
            expect(events.map((e) => e.event)).not.toContain('tool');
            expect(await stored(id)).toBe(false);
        });

        it('can be changed with PATCH', async () => {
            const id = await newChat();
            const patch = (body: object) => request(app).patch(`/api/conversations/${id}`).set('Cookie', cookie).send(body);
            expect((await patch({ webSearch: true })).body.webSearch).toBe(true);
            expect((await patch({ title: 'renamed' })).body.webSearch).toBe(true);
            expect((await patch({ webSearch: 'yes' })).status).toBe(400);
            expect((await patch({ webSearch: false })).body.webSearch).toBe(false);
        });

        it('is refused in an agent chat: message, create and update', async () => {
            const id = await newConversation(cookie, searcher.id);
            const calls = [
                request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: 'q', webSearch: true }),
                request(app).patch(`/api/conversations/${id}`).set('Cookie', cookie).send({ webSearch: true }),
                create({ agentId, model: searcher.id, webSearch: true }),
            ];
            for (const res of await Promise.all(calls)) {
                expect(res.status).toBe(400);
                expect(res.body.error).toEqual({ code: 'OPEN_CHAT_ONLY', message: 'Web search is only available in an open chat' });
            }
            expect(await MessageModel.countDocuments({ conversationId: id })).toBe(0);

            mockRag.script = async () => 'ok';
            const events = parseSse((await postMessage(id, { content: 'q', webSearch: false })).body);
            expect(events.map((e) => e.event)).toEqual(['start', 'sources', 'title', 'done']);
        });
    });

    describe('reasoning level', () => {
        const thinker = modelRecord('anthropic', 'claude-test-think', { reasoning: { kind: 'effort', levels: ['low', 'high'], adaptive: true } });
        const plain = modelRecord('anthropic', 'claude-test-1');

        beforeAll(() => setModelSnapshot([providerInfo('anthropic', [thinker, plain])]));
        afterAll(() => setModelSnapshot([providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])]));
        beforeEach(() => {
            mockRag.script = async () => 'ok';
        });

        /** Send a message; returns the level given to `createChatModel` and the stored ones. */
        async function send(id: string, body: object) {
            expect(parseSse((await postMessage(id, { content: 'q', ...body })).body).pop()!.event).toBe('done');
            const answer = await MessageModel.findOne({ conversationId: id, role: 'assistant' }).sort({ createdAt: -1, _id: -1 }).lean();
            const [model, opts] = mockRag.models.pop() as [{ id: string }, { reasoning: string | null }];
            return { model: model.id, used: opts.reasoning, message: answer!.reasoning, conversation: (await ConversationModel.findById(id).lean())!.reasoning };
        }
        const all = (level: string) => ({ model: thinker.id, used: level, message: level, conversation: level });
        const none = (model: string) => ({ model, used: null, message: undefined, conversation: null });

        it('uses the posted level, keeps it for the next message, and null resets it', async () => {
            const id = await newConversation(cookie, thinker.id);
            expect(await send(id, {})).toEqual(none(thinker.id));
            expect(await send(id, { reasoning: 'high' })).toEqual(all('high'));
            expect(await send(id, {})).toEqual(all('high'));
            expect(await send(id, { reasoning: null })).toEqual(none(thinker.id));
        });

        it('ignores a level the model does not offer', async () => {
            const id = await newConversation(cookie, thinker.id);
            expect(await send(id, { reasoning: 'xhigh' })).toEqual(none(thinker.id));
            expect(await send(id, { reasoning: 'low' })).toEqual(all('low'));
            expect(await send(id, { model: plain.id })).toEqual(none(plain.id));
            expect(await send(id, { reasoning: 'high' })).toEqual(none(plain.id));
        });

        it('stores the level on a failed answer too', async () => {
            const id = await newConversation(cookie, thinker.id);
            mockRag.script = async () => {
                throw Object.assign(new Error('400 bad effort'), { status: 400 });
            };
            const events = parseSse((await postMessage(id, { content: 'q', reasoning: 'low' })).body);
            expect(events.pop()!.data.message).toBe('The Anthropic request was rejected; try another model or reasoning level');
            expect(await MessageModel.findOne({ conversationId: id, role: 'assistant' }).lean()).toMatchObject({ status: 'error', reasoning: 'low' });
        });

        it('is accepted when creating and updating a conversation; only the type is validated', async () => {
            const created = await request(app).post('/api/conversations').set('Cookie', cookie).send({ agentId, model: thinker.id, reasoning: 'low' });
            expect(created.status).toBe(201);
            expect(created.body.reasoning).toBe('low');
            const url = `/api/conversations/${created.body._id}`;
            expect(await send(created.body._id, {})).toEqual(all('low'));

            const patch = (body: object) => request(app).patch(url).set('Cookie', cookie).send(body);
            expect((await patch({ reasoning: 'high' })).body.reasoning).toBe('high');
            expect((await patch({ title: 'renamed' })).body.reasoning).toBe('high');
            expect((await patch({ reasoning: null })).body.reasoning).toBeNull();
            expect((await patch({ reasoning: 5 })).status).toBe(400);
            expect((await patch({ reasoning: 'x'.repeat(21) })).status).toBe(400);
        });
    });

    it('rejects bad input with JSON errors before streaming', async () => {
        const id = await newConversation();
        const empty = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: '   ' });
        expect(empty.status).toBe(400);
        expect(empty.body.error.code).toBe('VALIDATION_ERROR');
        const badModel = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: 'q', model: 'gpt-made-up' });
        expect(badModel.status).toBe(400);
        expect(badModel.body.error.code).toBe('MODEL_NOT_AVAILABLE');
        const foreign = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', otherCookie).send({ content: 'q' });
        expect(foreign.status).toBe(404);
        expect((await request(app).post('/api/conversations/nope/messages').set('Cookie', cookie).send({ content: 'q' })).status).toBe(400);
        expect(await MessageModel.countDocuments({ conversationId: id })).toBe(0);
    });

    describe('conversations CRUD + search', () => {
        it('creates with an available model only, for an existing agent', async () => {
            expect((await request(app).post('/api/conversations').set('Cookie', cookie).send({ agentId, model: 'nope' })).body.error.code).toBe('MODEL_NOT_AVAILABLE');
            const missing = await request(app).post('/api/conversations').set('Cookie', cookie).send({ agentId: new Types.ObjectId().toHexString(), model: 'claude-test-1' });
            expect(missing.status).toBe(404);
            const ok = await request(app).post('/api/conversations').set('Cookie', cookie).send({ agentId, model: 'claude-test-1' });
            expect(ok.body).toMatchObject({ userEmail: ALLOWED_USER.email, agentId, agentName: 'Car', model: 'claude-test-1', title: 'New chat' });
            expect(ok.body.__v).toBeUndefined();
        });

        it('refuses another user’s agent, for a new conversation and for an existing one', async () => {
            const created = await request(app).post('/api/conversations').set('Cookie', otherCookie).send({ agentId, model: 'claude-test-1' });
            expect(created.status).toBe(404);
            expect(created.body.error.code).toBe('AGENT_NOT_FOUND');
            expect(await ConversationModel.countDocuments({ userEmail: OTHER_USER.email })).toBe(0);

            // A conversation left over from when agents were shared: readable, but it cannot use the agent.
            const old = await ConversationModel.create({ userEmail: OTHER_USER.email, agentId, agentName: 'Car', model: 'claude-test-1' });
            expect((await request(app).get(`/api/conversations/${old.id}`).set('Cookie', otherCookie)).status).toBe(200);
            const posted = await request(app).post(`/api/conversations/${old.id}/messages`).set('Cookie', otherCookie).send({ content: 'q' });
            expect(posted.status).toBe(404);
            expect(posted.body.error.code).toBe('AGENT_NOT_FOUND');
            expect(mockRag.calls).toHaveLength(0);
            expect(await MessageModel.countDocuments({ conversationId: old._id })).toBe(0);
        });

        it('get / patch / delete are scoped to the owner', async () => {
            const id = await newConversation();
            await MessageModel.create({ conversationId: id, role: 'user', content: 'hi' });
            const got = await request(app).get(`/api/conversations/${id}`).set('Cookie', cookie);
            expect(got.body.conversation._id).toBe(id);
            expect(got.body.messages.map((m: { content: string }) => m.content)).toEqual(['hi']);
            expect((await request(app).get(`/api/conversations/${id}`).set('Cookie', otherCookie)).status).toBe(404);
            expect((await request(app).patch(`/api/conversations/${id}`).set('Cookie', otherCookie).send({ title: 'x' })).status).toBe(404);
            expect((await request(app).delete(`/api/conversations/${id}`).set('Cookie', otherCookie)).status).toBe(404);

            const patched = await request(app).patch(`/api/conversations/${id}`).set('Cookie', cookie).send({ title: 'רכב', model: 'claude-test-2' });
            expect(patched.body).toMatchObject({ title: 'רכב', model: 'claude-test-2' });
            expect((await request(app).patch(`/api/conversations/${id}`).set('Cookie', cookie).send({ model: 'nope' })).status).toBe(400);
            expect((await request(app).patch(`/api/conversations/${id}`).set('Cookie', cookie).send({})).status).toBe(400);

            expect((await request(app).delete(`/api/conversations/${id}`).set('Cookie', cookie)).status).toBe(204);
            expect(await MessageModel.countDocuments({ conversationId: id })).toBe(0);
            expect((await request(app).get(`/api/conversations/${id}`).set('Cookie', cookie)).status).toBe(404);
        });

        it('search matches titles and message content (Hebrew partial words), only within the caller’s email', async () => {
            await ConversationModel.deleteMany({});
            const mine = await ConversationModel.create({ userEmail: ALLOWED_USER.email, agentId, agentName: 'Car', model: 'claude-test-1', title: 'ביטוח רכב', lastMessageAt: new Date(2026, 0, 2) });
            const mine2 = await ConversationModel.create({ userEmail: ALLOWED_USER.email, agentId, agentName: 'Car', model: 'claude-test-1', title: 'Boiler', lastMessageAt: new Date(2026, 0, 3) });
            const theirs = await ConversationModel.create({ userEmail: 'second@example.com', agentId, agentName: 'Car', model: 'claude-test-1', title: 'ביטוח דירה', lastMessageAt: new Date(2026, 0, 4) });
            await MessageModel.create({ conversationId: mine2._id, role: 'assistant', content: `${'x '.repeat(100)}הביטוחים של הדוד (a.b*) מכוסים${' y'.repeat(100)}` });
            await MessageModel.create({ conversationId: theirs._id, role: 'user', content: 'ביטוח' });

            const res = await request(app).get('/api/conversations').query({ search: 'ביטוח' }).set('Cookie', cookie);
            expect(res.body.map((c: { title: string }) => c.title)).toEqual(['Boiler', 'ביטוח רכב']);
            const snippet: string = res.body[0].snippet;
            expect(snippet).toContain('הביטוחים של הדוד');
            expect(snippet.length).toBeLessThanOrEqual(122);
            expect(res.body[1].snippet).toBeUndefined();

            // Regex metacharacters are literal.
            const meta = await request(app).get('/api/conversations').query({ search: '(a.b*)' }).set('Cookie', cookie);
            expect(meta.body.map((c: { _id: string }) => c._id)).toEqual([mine2.id]);
            expect((await request(app).get('/api/conversations').query({ search: '.*' }).set('Cookie', cookie)).body).toEqual([]);

            const other = await request(app).get('/api/conversations').query({ search: 'ביטוח' }).set('Cookie', otherCookie);
            expect(other.body.map((c: { _id: string }) => c._id)).toEqual([theirs.id]);

            const all = await request(app).get('/api/conversations').query({ agentId, limit: 1 }).set('Cookie', cookie);
            expect(all.body.map((c: { _id: string }) => c._id)).toEqual([mine2.id]);
            expect(all.body[0].userEmail).toBeUndefined();
            expect(mine.id).toBeTruthy();
            expect((await request(app).get('/api/conversations').query({ agentId: 'bad' }).set('Cookie', cookie)).status).toBe(400);
        });
    });
});
