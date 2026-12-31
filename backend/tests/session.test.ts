import jwt from 'jsonwebtoken';
import { signSession, verifySession } from '../src/auth/session';
import { config } from '../src/config';
import { ALLOWED_USER } from './helpers';

describe('session JWT', () => {
    it('round-trips the user', () => {
        expect(verifySession(signSession(ALLOWED_USER))).toEqual(ALLOWED_USER);
    });

    it('expires after SESSION_TTL_DAYS', () => {
        const payload = jwt.decode(signSession(ALLOWED_USER)) as { iat: number; exp: number };
        expect(payload.exp - payload.iat).toBe(config.SESSION_TTL_DAYS * 24 * 3600);
    });

    it('rejects expired tokens', () => {
        const expired = jwt.sign({ ...ALLOWED_USER, exp: Math.floor(Date.now() / 1000) - 10 }, config.SESSION_SECRET);
        expect(verifySession(expired)).toBeNull();
    });

    it('rejects tampered, foreign-secret, alg=none and missing tokens', () => {
        const token = signSession(ALLOWED_USER);
        const [h, , s] = token.split('.');
        const forged = Buffer.from(JSON.stringify({ email: 'evil@example.com' })).toString('base64url');
        expect(verifySession(`${h}.${forged}.${s}`)).toBeNull();
        expect(verifySession(jwt.sign(ALLOWED_USER, 'another-secret-another-secret-123'))).toBeNull();
        const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(ALLOWED_USER)).toString('base64url')}.`;
        expect(verifySession(none)).toBeNull();
        expect(verifySession(undefined)).toBeNull();
        expect(verifySession('garbage')).toBeNull();
    });
});
