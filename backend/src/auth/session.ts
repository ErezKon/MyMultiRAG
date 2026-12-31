import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';

/** The signed-in user, as stored in the session JWT and exposed on `req.user`. */
export interface SessionUser {
    email: string;
    name: string;
    picture: string;
}

export const SESSION_COOKIE = 'rag_session';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Sign a session JWT for `user` (HS256, expiry `SESSION_TTL_DAYS`). */
export function signSession(user: SessionUser): string {
    return jwt.sign({ email: user.email, name: user.name, picture: user.picture }, config.SESSION_SECRET, {
        algorithm: 'HS256',
        expiresIn: `${config.SESSION_TTL_DAYS}d`,
    });
}

/** Verify a session JWT. Returns the user, or `null` when missing, tampered or expired. */
export function verifySession(token: string | undefined): SessionUser | null {
    if (!token) return null;
    try {
        const payload = jwt.verify(token, config.SESSION_SECRET, { algorithms: ['HS256'] });
        if (typeof payload !== 'object' || typeof payload.email !== 'string') return null;
        return {
            email: payload.email,
            name: typeof payload.name === 'string' ? payload.name : '',
            picture: typeof payload.picture === 'string' ? payload.picture : '',
        };
    } catch {
        return null;
    }
}

function cookieOptions(): CookieOptions {
    return { httpOnly: true, sameSite: 'strict', secure: config.COOKIE_SECURE, path: '/' };
}

/** Set the `rag_session` cookie. */
export function setSessionCookie(res: Response, token: string): void {
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: config.SESSION_TTL_DAYS * DAY_MS });
}

/** Clear the `rag_session` cookie. */
export function clearSessionCookie(res: Response): void {
    res.clearCookie(SESSION_COOKIE, cookieOptions());
}
