/**
 * Mint a session cookie for manual API testing (no Google sign-in needed).
 *
 * Usage (inside the backend container, which has the real env):
 *   docker exec rag-backend npx tsx scripts/dev-cookie.ts [email]
 * Prints a `Cookie` header value: `rag_session=<jwt>`. The email defaults to the first entry of
 * ALLOWED_EMAILS and must be allow-listed, otherwise every request gets 403.
 * The cookie is a real credential for SESSION_TTL_DAYS — do not paste it anywhere public.
 */
import { SESSION_COOKIE, signSession } from '../src/auth/session';
import { config } from '../src/config';

const email = (process.argv[2] ?? [...config.allowedEmails][0] ?? '').toLowerCase();
if (!config.allowedEmails.has(email)) {
    console.error(`"${email}" is not in ALLOWED_EMAILS`);
    process.exit(1);
}
process.stdout.write(`${SESSION_COOKIE}=${signSession({ email, name: 'Dev cookie', picture: '' })}\n`);
