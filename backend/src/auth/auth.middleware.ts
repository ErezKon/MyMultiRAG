import type { RequestHandler } from 'express';
import { AppError } from '../utils/errors';
import { isEmailAllowed } from './google-verify';
import { clearSessionCookie, SESSION_COOKIE, verifySession, type SessionUser } from './session';

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            /** Set by `requireAuth`. */
            user?: SessionUser;
        }
    }
}

/**
 * Require a valid session cookie; sets `req.user`.
 * 401 `NOT_AUTHENTICATED` without a valid cookie; 403 `EMAIL_NOT_ALLOWED` when the email has since
 * been removed from `ALLOWED_EMAILS` (the cookie is cleared in both failure cases).
 */
export const requireAuth: RequestHandler = (req, res, next) => {
    const user = verifySession(req.cookies?.[SESSION_COOKIE]);
    if (!user) {
        if (req.cookies?.[SESSION_COOKIE]) clearSessionCookie(res);
        next(new AppError(401, 'NOT_AUTHENTICATED', 'Please sign in'));
        return;
    }
    if (!isEmailAllowed(user.email)) {
        clearSessionCookie(res);
        next(new AppError(403, 'EMAIL_NOT_ALLOWED', 'This Google account is not allowed'));
        return;
    }
    req.user = user;
    next();
};

/** Return `req.user`, throwing 401 if a route forgot `requireAuth`. */
export function currentUser(req: Express.Request): SessionUser {
    if (!req.user) throw new AppError(401, 'NOT_AUTHENTICATED', 'Please sign in');
    return req.user;
}
