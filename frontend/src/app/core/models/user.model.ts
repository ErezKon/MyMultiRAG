/** The signed-in user (`GET /api/auth/me`, `POST /api/auth/google`). `picture` may be empty. */
export interface User {
    email: string;
    name: string;
    picture: string;
}

/** `GET /api/health` (public). */
export interface Health {
    status: 'ok';
    mongo: 'up' | 'down';
    embeddings: 'ready' | 'loading' | 'error';
}
