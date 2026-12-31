import cookieParser from 'cookie-parser';
import express, { type Express, Router } from 'express';
import helmet from 'helmet';
import { agentsRouter } from './agents/agents.routes';
import { requireAuth } from './auth/auth.middleware';
import { authRouter } from './auth/auth.routes';
import { chatRouter } from './chat/chat.routes';
import { conversationsRouter } from './chat/conversations.routes';
import { config } from './config';
import { mongoState } from './db/connect';
import { acceptedExtensions } from './files/file-types';
import { filesRouter } from './files/files.routes';
import { getEmbeddingStatus } from './ingestion/embeddings';
import { modelsRouter } from './llm/models.routes';
import { errorMiddleware, notFoundHandler } from './utils/errors';

/** Public (no session) endpoints: health and runtime config for the browser. */
function publicRouter(): Router {
    const router = Router();

    router.get('/health', (_req, res) => {
        res.json({ status: 'ok', mongo: mongoState(), embeddings: getEmbeddingStatus() });
    });

    router.get('/config/public', (_req, res) => {
        res.json({
            googleClientId: config.GOOGLE_CLIENT_ID,
            googlePickerApiKey: config.GOOGLE_PICKER_API_KEY ?? '',
            googleAppId: config.GOOGLE_APP_ID ?? '',
            driveEnabled: Boolean(config.GOOGLE_PICKER_API_KEY && config.GOOGLE_APP_ID),
            maxUploadMb: config.MAX_UPLOAD_MB,
            maxFilesPerUpload: config.MAX_FILES_PER_UPLOAD,
            acceptedExtensions: [...acceptedExtensions],
        });
    });

    return router;
}

/**
 * Build the Express app (no `listen`, so tests can use supertest directly).
 * Order: security/parsers → public routes → `requireAuth` → protected routers → 404 → errors.
 */
export function createApp(): Express {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 2); // nginx (rag-frontend) + Caddy
    app.use(helmet());
    app.use(express.json({ limit: '1mb' }));
    app.use(cookieParser());

    app.use('/api', publicRouter());
    app.use('/api/auth', authRouter());

    app.use('/api', requireAuth);
    // Protected routers.
    app.use('/api/models', modelsRouter());
    app.use('/api/agents/:id/files', filesRouter());
    app.use('/api/agents', agentsRouter());
    app.use('/api/conversations', chatRouter());
    app.use('/api/conversations', conversationsRouter());

    app.use(notFoundHandler);
    app.use(errorMiddleware);
    return app;
}
