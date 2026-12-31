/** Error body of every failed `/api` call (A5). */
export interface ApiError {
    error: {
        code: string;
        message: string;
    };
}

/** True when `body` has the A5 error shape. */
export function isApiError(body: unknown): body is ApiError {
    if (typeof body !== 'object' || body === null || !('error' in body)) return false;
    const err = (body as { error: unknown }).error;
    return typeof err === 'object' && err !== null
        && typeof (err as { message?: unknown }).message === 'string'
        && typeof (err as { code?: unknown }).code === 'string';
}
