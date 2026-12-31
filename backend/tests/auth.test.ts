import request from 'supertest';

const verifyIdToken = jest.fn();
jest.mock('google-auth-library', () => ({
    OAuth2Client: jest.fn().mockImplementation(() => ({ verifyIdToken })),
}));

import { createApp } from '../src/app';
import { verifyGoogleCredential } from '../src/auth/google-verify';
import { SESSION_COOKIE } from '../src/auth/session';
import { ALLOWED_USER, sessionCookie } from './helpers';

const ticket = (payload: object) => ({ getPayload: () => payload });

describe('verifyGoogleCredential', () => {
    beforeEach(() => verifyIdToken.mockReset());

    it('accepts an allow-listed, verified email (case-insensitive) and passes the audience', async () => {
        verifyIdToken.mockResolvedValue(ticket({ email: 'ALLOWED@example.com', email_verified: true, name: 'A', picture: 'p' }));
        await expect(verifyGoogleCredential('tok')).resolves.toEqual({ email: 'allowed@example.com', name: 'A', picture: 'p' });
        expect(verifyIdToken).toHaveBeenCalledWith({ idToken: 'tok', audience: 'test-client-id.apps.googleusercontent.com' });
    });

    it('refuses emails not in ALLOWED_EMAILS with 403 EMAIL_NOT_ALLOWED', async () => {
        verifyIdToken.mockResolvedValue(ticket({ email: 'stranger@example.com', email_verified: true }));
        await expect(verifyGoogleCredential('tok')).rejects.toMatchObject({ status: 403, code: 'EMAIL_NOT_ALLOWED' });
    });

    it('refuses unverified emails', async () => {
        verifyIdToken.mockResolvedValue(ticket({ email: 'allowed@example.com', email_verified: false }));
        await expect(verifyGoogleCredential('tok')).rejects.toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED' });
    });

    it('maps verification failures to 401', async () => {
        verifyIdToken.mockRejectedValue(new Error('Wrong recipient'));
        await expect(verifyGoogleCredential('tok')).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIAL' });
    });
});

describe('auth routes and requireAuth', () => {
    const app = createApp();
    beforeEach(() => verifyIdToken.mockReset());

    it('POST /api/auth/google sets an httpOnly strict session cookie', async () => {
        verifyIdToken.mockResolvedValue(ticket({ email: 'allowed@example.com', email_verified: true, name: 'Allowed' }));
        const res = await request(app).post('/api/auth/google').send({ credential: 'tok' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ email: 'allowed@example.com', name: 'Allowed', picture: '' });
        const cookie = String(res.headers['set-cookie']);
        expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Strict/);
        expect(cookie).toMatch(/Path=\//);
    });

    it('POST /api/auth/google → 403 for a non-allowed account, 400 without credential', async () => {
        verifyIdToken.mockResolvedValue(ticket({ email: 'x@evil.com', email_verified: true }));
        const res = await request(app).post('/api/auth/google').send({ credential: 'tok' });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: { code: 'EMAIL_NOT_ALLOWED', message: 'This Google account is not allowed' } });
        expect(res.headers['set-cookie']).toBeUndefined();

        const bad = await request(app).post('/api/auth/google').send({});
        expect(bad.status).toBe(400);
        expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('GET /api/auth/me without a cookie → 401 in the error shape', async () => {
        const res = await request(app).get('/api/auth/me');
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: { code: 'NOT_AUTHENTICATED', message: 'Please sign in' } });
    });

    it('GET /api/auth/me with a bad cookie → 401', async () => {
        const res = await request(app).get('/api/auth/me').set('Cookie', `${SESSION_COOKIE}=not-a-jwt`);
        expect(res.status).toBe(401);
    });

    it('GET /api/auth/me with a good cookie → the user', async () => {
        const res = await request(app).get('/api/auth/me').set('Cookie', sessionCookie());
        expect(res.status).toBe(200);
        expect(res.body).toEqual(ALLOWED_USER);
    });

    it('a valid cookie for an email no longer allowed → 403', async () => {
        const res = await request(app)
            .get('/api/auth/me')
            .set('Cookie', sessionCookie({ email: 'removed@example.com', name: 'R', picture: '' }));
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('EMAIL_NOT_ALLOWED');
    });

    it('protected /api routes require the cookie', async () => {
        const anon = await request(app).get('/api/agents');
        expect(anon.status).toBe(401);
        expect(anon.body.error.code).toBe('NOT_AUTHENTICATED');
        // Signed in: an unknown protected route reaches the 404 handler (not 401).
        const authed = await request(app).get('/api/nope').set('Cookie', sessionCookie());
        expect(authed.status).toBe(404);
        expect(authed.body.error.code).toBe('NOT_FOUND');
    });

    it('POST /api/auth/logout clears the cookie', async () => {
        const res = await request(app).post('/api/auth/logout').set('Cookie', sessionCookie());
        expect(res.status).toBe(204);
        expect(String(res.headers['set-cookie'])).toMatch(new RegExp(`${SESSION_COOKIE}=;`));
    });
});
