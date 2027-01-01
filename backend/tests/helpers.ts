import { SESSION_COOKIE, signSession, type SessionUser } from '../src/auth/session';
import { PROVIDER_LABELS, type ModelRecord, type ProviderId, type ProviderInfo } from '../src/llm/catalog/types';

export const ALLOWED_USER: SessionUser = { email: 'allowed@example.com', name: 'Allowed', picture: '' };

/** A second allow-listed user (see `setup.ts`), for ownership checks. */
export const OTHER_USER: SessionUser = { email: 'second@example.com', name: 'Second', picture: '' };

/** A `Cookie` header value carrying a valid session for `user`. */
export function sessionCookie(user: SessionUser = ALLOWED_USER): string {
    return `${SESSION_COOKIE}=${signSession(user)}`;
}

/** A made-up offered model for `setModelSnapshot(...)`; the label equals the id. */
export function modelRecord(provider: ProviderId, id: string, overrides: Partial<ModelRecord> = {}): ModelRecord {
    return {
        id,
        provider,
        label: id,
        description: '',
        status: 'active',
        releaseDate: null,
        contextWindow: null,
        maxOutputTokens: null,
        pricing: null,
        reasoning: null,
        input: { image: false, pdf: false },
        webSearch: false,
        ...overrides,
    };
}

/** A provider entry for `setModelSnapshot(...)`; models are ids or full records. */
export function providerInfo(id: ProviderId, models: Array<string | ModelRecord>): ProviderInfo {
    return { id, label: PROVIDER_LABELS[id], models: models.map((m) => (typeof m === 'string' ? modelRecord(id, m) : m)) };
}
