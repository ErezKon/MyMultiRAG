import { Router } from 'express';
import { defaultModel, listProviders } from './model-registry';

/** `GET /api/models`: providers whose API key is set (and whose list is non-empty) + the default model. */
export function modelsRouter(): Router {
    const router = Router();

    router.get('/', (_req, res) => {
        res.json({ providers: listProviders(), defaultModel: defaultModel() });
    });

    return router;
}
