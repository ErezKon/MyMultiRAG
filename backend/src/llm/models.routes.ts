import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError, toErrorResponse } from '../utils/errors';
import { getSnapshot, refreshModels } from './catalog/catalog.service';
import { defaultModel, listProviders } from './model-registry';

/** 6 manual refreshes per hour per client IP. */
const refreshLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 6,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
        const { status, body } = toErrorResponse(
            new AppError(429, 'RATE_LIMITED', 'The model list was refreshed too often, try again later'),
        );
        res.status(status).json(body);
    },
});

const modelsBody = () => ({ providers: listProviders(), defaultModel: defaultModel(), refreshedAt: getSnapshot().fetchedAt });

/** `/api/models`: the offered models, and a refresh on demand. */
export function modelsRouter(): Router {
    const router = Router();

    router.get('/', (_req, res) => {
        res.json(modelsBody());
    });

    // A failed refresh is still 200: the previous models stay and `refreshedAt` does not move.
    router.post('/refresh', refreshLimiter, async (_req, res) => {
        await refreshModels();
        res.json(modelsBody());
    });

    return router;
}
