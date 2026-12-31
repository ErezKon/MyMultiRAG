import './chat-env';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { AgentModel } from '../src/db/models/agent.model';
import { ConversationModel } from '../src/db/models/conversation.model';
import { MessageModel } from '../src/db/models/message.model';
import type { StreamAnswerParams } from '../src/rag/rag-agent';
import type { SourceCollector } from '../src/rag/sources';
import { ALLOWED_USER, sessionCookie } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

type Script = (p: StreamAnswerParams, collector: SourceCollector) => Promise<string>;
const mockRag: { collector?: SourceCollector; script?: Script; calls: StreamAnswerParams[] } = { calls: [] };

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
jest.mock('../src/llm/llm-provider', () => ({ createChatModel: () => ({}) }));
jest.mock('../src/ingestion/ingest.service', () => ({ processFile: async () => 'skipped' }));

const app = createApp();
const cookie = sessionCookie();
const otherCookie = sessionCookie({ email: 'second@example.com', name: 'Second', picture: '' });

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

const register = (c: SourceCollector, i: number) =>
    c.register({ key: `chunk:${i}`, fileId: new Types.ObjectId().toHexString(), fileName: `file${i}.pdf`, label: `Page ${i}`, text: `passage ${i}`, retrieved: true });

describeWithMongo('chat + conversations API (real MongoDB, RAG agent mocked)', () => {
    let agentId: string;

    beforeAll(async () => {
        await connectTestDb();
        const agent = await AgentModel.create({
            name: 'Car',
            files: [{ originalName: 'big.pdf', ext: '.pdf', mimeType: 'application/pdf', size: 1, source: 'upload', status: 'ready', segmentCount: 1, charCount: 1_000_000 }],
        });
        agentId = agent.id;
    });
    afterAll(disconnectTestDb);
    beforeEach(() => {
        mockRag.calls = [];
        mockRag.script = undefined;
    });

    async function newConversation(c = cookie, model = 'claude-test-1'): Promise<string> {
        const res = await request(app).post('/api/conversations').set('Cookie', c).send({ agentId, model });
        expect(res.status).toBe(201);
        return String(res.body._id);
    }

    it('GET /models lists exactly the providers whose keys are set', async () => {
        const res = await request(app).get('/api/models').set('Cookie', cookie);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            providers: [{ id: 'anthropic', label: 'Anthropic', models: [{ id: 'claude-test-1', label: 'claude-test-1' }, { id: 'claude-test-2', label: 'claude-test-2' }] }],
            defaultModel: 'claude-test-2',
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

        const server = app.listen(0);
        try {
            const { port } = server.address() as AddressInfo;
            const gotToken = new Promise<http.ClientRequest>((resolve, reject) => {
                const req = http.request({ port, method: 'POST', path: `/api/conversations/${id}/messages`, headers: { cookie, 'content-type': 'application/json' } });
                req.on('response', (res) => {
                    let buf = '';
                    res.setEncoding('utf8');
                    res.on('data', (d: string) => {
                        buf += d;
                        if (buf.includes('event: token')) resolve(req);
                    });
                    res.on('error', () => undefined);
                });
                req.on('error', () => undefined);
                setTimeout(() => reject(new Error('no token event')), 5000);
                req.end(JSON.stringify({ content: 'long question' }));
            });
            const req = await gotToken;

            const busy = await request(app).post(`/api/conversations/${id}/messages`).set('Cookie', cookie).send({ content: 'again' });
            expect(busy.status).toBe(409);
            expect(busy.body.error.code).toBe('CONVERSATION_BUSY');

            req.destroy();
            let assistant = null;
            for (let i = 0; i < 50 && !assistant; i++) {
                await new Promise((r) => setTimeout(r, 50));
                assistant = await MessageModel.findOne({ conversationId: id, role: 'assistant' }).lean();
            }
            expect(aborted).toBe(true);
            expect(assistant).toMatchObject({ status: 'partial', content: 'Half an ans', model: 'claude-test-1' });
        } finally {
            await new Promise((r) => server.close(r));
        }

        // The lock is released: the conversation accepts a new message.
        mockRag.script = async () => '';
        expect(parseSse((await postMessage(id, { content: 'retry' })).body).pop()!.event).toBe('done');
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
