import request from 'supertest';
import { createApp } from '../src/app';
import { sessionCookie } from './helpers';

describe('GET /api/models without provider keys', () => {
    it('lists no providers and no default model (the Anthropic default list alone is not enough)', async () => {
        const res = await request(createApp()).get('/api/models').set('Cookie', sessionCookie());
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ providers: [], defaultModel: null });
    });
});
