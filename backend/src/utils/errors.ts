import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { getLogger } from './logger';

const log = getLogger('[http]');

/** Error with an HTTP status and a stable machine-readable code (A5 error shape). */
export class AppError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = 'AppError';
    }
}

/** Body of every error response: `{ error: { code, message } }`. */
export interface ErrorBody {
    error: { code: string; message: string };
}

/** Summarise a ZodError into one human-readable line. */
export function formatZodError(err: ZodError): string {
    return err.issues
        .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
        .join('; ');
}

/** Map any thrown value to a status + safe body. Never exposes stacks or internal messages. */
export function toErrorResponse(err: unknown): { status: number; body: ErrorBody } {
    if (err instanceof AppError) {
        return { status: err.status, body: { error: { code: err.code, message: err.message } } };
    }
    if (err instanceof ZodError) {
        return { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: formatZodError(err) } } };
    }
    // body-parser errors carry a `type` and `status`.
    const e = err as { type?: string; status?: number } | null;
    if (e?.type === 'entity.parse.failed') {
        return { status: 400, body: { error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } } };
    }
    if (e?.type === 'entity.too.large') {
        return { status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } } };
    }
    return { status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } } };
}

/** Central error middleware — the only place errors become HTTP responses. */
export const errorMiddleware: ErrorRequestHandler = (err, req, res, _next) => {
    const { status, body } = toErrorResponse(err);
    if (status >= 500) log.error(`${req.method} ${req.originalUrl} failed`, err);
    else log.debug(`${req.method} ${req.originalUrl} → ${status} ${body.error.code}`);
    if (res.headersSent) {
        res.end();
        return;
    }
    res.status(status).json(body);
};

/** Fallback for unknown routes. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
};
