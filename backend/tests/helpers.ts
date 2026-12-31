import { SESSION_COOKIE, signSession, type SessionUser } from '../src/auth/session';

export const ALLOWED_USER: SessionUser = { email: 'allowed@example.com', name: 'Allowed', picture: '' };

/** A `Cookie` header value carrying a valid session for `user`. */
export function sessionCookie(user: SessionUser = ALLOWED_USER): string {
    return `${SESSION_COOKIE}=${signSession(user)}`;
}
