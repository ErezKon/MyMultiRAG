import { OAuth2Client } from 'google-auth-library';
import { config } from '../config';
import { AppError } from '../utils/errors';
import type { SessionUser } from './session';

let client: OAuth2Client | null = null;

function getClient(): OAuth2Client {
    client ??= new OAuth2Client(config.GOOGLE_CLIENT_ID);
    return client;
}

/** True when `email` is in `ALLOWED_EMAILS` (case-insensitive). */
export function isEmailAllowed(email: string): boolean {
    return config.allowedEmails.has(email.trim().toLowerCase());
}

/**
 * Verify a Google Identity Services ID token (the `credential` from the sign-in button).
 * @throws AppError 401 `INVALID_CREDENTIAL`, 403 `EMAIL_NOT_VERIFIED` or 403 `EMAIL_NOT_ALLOWED`.
 */
export async function verifyGoogleCredential(idToken: string): Promise<SessionUser> {
    let payload;
    try {
        const ticket = await getClient().verifyIdToken({ idToken, audience: config.GOOGLE_CLIENT_ID });
        payload = ticket.getPayload();
    } catch {
        throw new AppError(401, 'INVALID_CREDENTIAL', 'Google sign-in could not be verified');
    }
    if (!payload?.email) {
        throw new AppError(401, 'INVALID_CREDENTIAL', 'Google sign-in did not include an email address');
    }
    if (payload.email_verified !== true) {
        throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'This Google account email is not verified');
    }
    const email = payload.email.toLowerCase();
    if (!isEmailAllowed(email)) {
        throw new AppError(403, 'EMAIL_NOT_ALLOWED', 'This Google account is not allowed');
    }
    return { email, name: payload.name ?? email, picture: payload.picture ?? '' };
}
