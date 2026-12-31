import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError, toErrorResponse } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { parseInput } from '../utils/validate';
import { currentUser, requireAuth } from './auth.middleware';
import { verifyGoogleCredential } from './google-verify';
import { clearSessionCookie, setSessionCookie, signSession } from './session';

const log = getLogger('[auth]');

const GoogleLoginBody = z.object({ credential: z.string().min(1).max(10_000) });

/** 20 sign-in attempts per minute per client IP. */
const loginLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
        const { status, body } = toErrorResponse(
            new AppError(429, 'RATE_LIMITED', 'Too many sign-in attempts, try again in a minute'),
        );
        res.status(status).json(body);
    },
});

/** `/api/auth/*` routes. */
export function authRouter(): Router {
    const router = Router();

    router.post('/google', loginLimiter, async (req, res) => {
        const { credential } = parseInput(GoogleLoginBody, req.body);
        try {
            const user = await verifyGoogleCredential(credential);
            setSessionCookie(res, signSession(user));
            log.info(`sign-in ok: ${user.email}`);
            res.json(user);
        } catch (err) {
            if (err instanceof AppError) log.warn(`sign-in refused: ${err.code}`);
            throw err;
        }
    });

    router.get('/me', requireAuth, (req, res) => {
        res.json(currentUser(req));
    });

    router.post('/logout', requireAuth, (_req, res) => {
        clearSessionCookie(res);
        res.status(204).end();
    });

    return router;
}
