import fs from 'node:fs';
import { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { ChunkModel } from '../src/db/models/chunk.model';
import { ConversationModel } from '../src/db/models/conversation.model';
import { FileContentModel } from '../src/db/models/file-content.model';
import { MessageModel } from '../src/db/models/message.model';
import * as storage from '../src/files/storage.service';
import { sessionCookie } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

// Uploads in these tests would otherwise run the real ingestion queue (covered by ingest.test.ts).
jest.mock('../src/ingestion/ingest.service', () => ({ processFile: async () => 'skipped' }));

const app = createApp();
const cookie = sessionCookie();
const api = {
    get: (url: string) => request(app).get(url).set('Cookie', cookie),
    post: (url: string, body?: object) => request(app).post(url).set('Cookie', cookie).send(body),
    patch: (url: string, body?: object) => request(app).patch(url).set('Cookie', cookie).send(body),
    delete: (url: string) => request(app).delete(url).set('Cookie', cookie),
};

describeWithMongo('agents API (real MongoDB)', () => {
    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);

    it('requires a session', async () => {
        expect((await request(app).get('/api/agents')).status).toBe(401);
    });

    it('creates, reads, lists (sorted by name) and updates agents', async () => {
        const house = await api.post('/api/agents', { name: '  House  ', description: 'Home docs', systemPrompt: 'Answer about the house.' });
        expect(house.status).toBe(201);
        expect(house.body).toMatchObject({ name: 'House', description: 'Home docs', systemPrompt: 'Answer about the house.', files: [] });
        expect(house.body._id).toMatch(/^[a-f0-9]{24}$/);
        expect(house.body.__v).toBeUndefined();

        const car = await api.post('/api/agents', { name: 'רכב' });
        expect(car.status).toBe(201);
        expect(car.body).toMatchObject({ name: 'רכב', description: '', systemPrompt: '' });
        await api.post('/api/agents', { name: 'apartment' });

        const list = await api.get('/api/agents');
        expect(list.status).toBe(200);
        expect(list.body.map((a: { name: string }) => a.name)).toEqual(['apartment', 'House', 'רכב']);

        const one = await api.get(`/api/agents/${house.body._id}`);
        expect(one.status).toBe(200);
        expect(one.body.name).toBe('House');

        const patched = await api.patch(`/api/agents/${house.body._id}`, { systemPrompt: 'New prompt', description: 'd2' });
        expect(patched.status).toBe(200);
        expect(patched.body).toMatchObject({ name: 'House', systemPrompt: 'New prompt', description: 'd2' });
    });

    it('rejects duplicate names with 409, case-insensitively, on create and rename', async () => {
        const a = await api.post('/api/agents', { name: 'Stocks' });
        expect(a.status).toBe(201);
        const dup = await api.post('/api/agents', { name: 'Stocks' });
        expect(dup.status).toBe(409);
        expect(dup.body.error.code).toBe('DUPLICATE_NAME');
        expect((await api.post('/api/agents', { name: 'STOCKS' })).status).toBe(409);

        const b = await api.post('/api/agents', { name: 'Bonds' });
        const rename = await api.patch(`/api/agents/${b.body._id}`, { name: 'stocks' });
        expect(rename.status).toBe(409);
        // Renaming an agent to its own name (different case) is fine.
        expect((await api.patch(`/api/agents/${a.body._id}`, { name: 'STOCKS' })).status).toBe(200);
    });

    it('validates bodies and ids', async () => {
        const cases: Array<[string, object]> = [
            ['missing name', {}],
            ['blank name', { name: '   ' }],
            ['long name', { name: 'x'.repeat(81) }],
            ['long prompt', { name: 'P', systemPrompt: 'x'.repeat(20_001) }],
            ['unknown field', { name: 'Q', files: [] }],
            ['wrong type', { name: 42 }],
        ];
        for (const [label, body] of cases) {
            const res = await api.post('/api/agents', body);
            expect({ label, status: res.status, code: res.body.error?.code }).toEqual({ label, status: 400, code: 'VALIDATION_ERROR' });
        }
        const agent = await api.post('/api/agents', { name: 'Valid' });
        expect((await api.patch(`/api/agents/${agent.body._id}`, {})).status).toBe(400);

        const badId = await api.get('/api/agents/not-an-id');
        expect(badId.status).toBe(400);
        expect(badId.body.error.code).toBe('INVALID_ID');
        const missing = await api.get(`/api/agents/${new Types.ObjectId().toHexString()}`);
        expect(missing.status).toBe(404);
        expect(missing.body.error.code).toBe('AGENT_NOT_FOUND');
        expect((await api.delete(`/api/agents/${new Types.ObjectId().toHexString()}`)).status).toBe(404);
    });

    it('DELETE cascades to files on disk, extracted text, chunks, conversations and messages', async () => {
        const created = await api.post('/api/agents', { name: 'Doomed' });
        const agentId = new Types.ObjectId(String(created.body._id));
        const upload = await request(app)
            .post(`/api/agents/${agentId}/files`)
            .set('Cookie', cookie)
            .attach('files', Buffer.from('hello'), 'a.txt');
        expect(upload.status).toBe(201);
        const fileId = new Types.ObjectId(String(upload.body.files[0]._id));

        const keepAgent = new Types.ObjectId();
        await FileContentModel.create({ agentId, fileId, segments: [{ index: 0, label: 'Document', text: 'hello' }] });
        await ChunkModel.create({ agentId, fileId, fileName: 'a.txt', segmentLabel: 'Document', index: 0, text: 'hello', embedding: [1], embeddingModel: 'm' });
        await ChunkModel.create({ agentId: keepAgent, fileId: new Types.ObjectId(), fileName: 'b', segmentLabel: 'D', index: 0, text: 't', embedding: [1], embeddingModel: 'm' });
        const conv = await ConversationModel.create({ userEmail: 'allowed@example.com', agentId, agentName: 'Doomed', model: 'm' });
        await MessageModel.create({ conversationId: conv._id, role: 'user', content: 'hi' });
        const dir = storage.agentDir(agentId.toHexString());
        expect(fs.existsSync(dir)).toBe(true);

        const del = await api.delete(`/api/agents/${agentId}`);
        expect(del.status).toBe(204);

        expect(fs.existsSync(dir)).toBe(false);
        expect(await FileContentModel.countDocuments({ agentId })).toBe(0);
        expect(await ChunkModel.countDocuments({ agentId })).toBe(0);
        expect(await ChunkModel.countDocuments({ agentId: keepAgent })).toBe(1);
        expect(await ConversationModel.countDocuments({ agentId })).toBe(0);
        expect(await MessageModel.countDocuments({ conversationId: conv._id })).toBe(0);
        expect((await api.get(`/api/agents/${agentId}`)).status).toBe(404);
    });
});
