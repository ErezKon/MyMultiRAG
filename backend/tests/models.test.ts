import request from 'supertest';
import { createApp } from '../src/app';
import { setModelSnapshot } from '../src/llm/catalog/catalog.service';
import { providerInfo, sessionCookie } from './helpers';

const mockRefresh = { calls: 0 };
jest.mock('../src/llm/catalog/catalog.service', () => {
    const actual = jest.requireActual('../src/llm/catalog/catalog.service');
    return {
        ...actual,
        refreshModels: async () => {
            mockRefresh.calls++;
            const { providerInfo: info } = jest.requireActual('./helpers');
            actual.setModelSnapshot([info('openai', ['gpt-test-a'])], new Date('2026-02-01T00:00:00Z'));
            return actual.getSnapshot();
        },
    };
});

const app = createApp();
const cookie = sessionCookie();

describe('/api/models', () => {
    it('GET with an empty snapshot lists nothing', async () => {
        const res = await request(app).get('/api/models').set('Cookie', cookie);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ providers: [], defaultModel: null, refreshedAt: null });
    });

    it('both routes need a session', async () => {
        expect((await request(app).get('/api/models')).status).toBe(401);
        expect((await request(app).post('/api/models/refresh')).status).toBe(401);
        expect(mockRefresh.calls).toBe(0);
    });

    it('POST /refresh refreshes and returns the same body as GET; the 7th call in an hour is refused', async () => {
        setModelSnapshot([providerInfo('google', ['gemini-test-a'])], new Date('2026-01-01T00:00:00Z'));
        const first = await request(app).post('/api/models/refresh').set('Cookie', cookie);
        expect(first.status).toBe(200);
        expect(first.body).toEqual({
            providers: [providerInfo('openai', ['gpt-test-a'])],
            defaultModel: 'gpt-test-a',
            refreshedAt: '2026-02-01T00:00:00.000Z',
        });
        expect((await request(app).get('/api/models').set('Cookie', cookie)).body).toEqual(first.body);

        for (let i = 2; i <= 6; i++) expect((await request(app).post('/api/models/refresh').set('Cookie', cookie)).status).toBe(200);
        const refused = await request(app).post('/api/models/refresh').set('Cookie', cookie);
        expect(refused.status).toBe(429);
        expect(refused.body.error.code).toBe('RATE_LIMITED');
        expect(mockRefresh.calls).toBe(6);
        expect((await request(app).get('/api/models').set('Cookie', cookie)).status).toBe(200); // GET is not limited
    });
});
