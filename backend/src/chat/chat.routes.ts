import { Router } from 'express';
import { postMessage } from './chat.service';

/** `POST /api/conversations/:id/messages` → SSE stream (A5). */
export function chatRouter(): Router {
    const router = Router();
    router.post('/:id/messages', postMessage);
    return router;
}
