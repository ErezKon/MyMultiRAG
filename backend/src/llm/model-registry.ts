import { config } from '../config';
import { AppError } from '../utils/errors';
import { getSnapshot } from './catalog/catalog.service';
import type { ModelRecord, ProviderId, ProviderInfo } from './catalog/types';

/**
 * Which chat models the UI may offer: lookups in the current model snapshot (see
 * `catalog/catalog.service.ts`). Only ids from the snapshot are ever passed to a provider (never
 * arbitrary client strings).
 */
export { PROVIDER_LABELS } from './catalog/types';
export type { ModelRecord, ProviderId, ProviderInfo } from './catalog/types';

/** A model id together with the provider that serves it. */
export type ResolvedModel = Pick<ModelRecord, 'provider' | 'id'>;

/** A minimal record for an id that is not offered (e.g. an explicit `VISION_MODEL`): everything else unknown. */
export function bareRecord(provider: ProviderId, id: string): ModelRecord {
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
    };
}

/** Available providers with their models, in UI order (OpenAI, Anthropic, Google). */
export function listProviders(): ProviderInfo[] {
    return getSnapshot().providers;
}

/** Look up a model id in the available providers; `null` when it is not offered. */
export function findModel(id: string): ModelRecord | null {
    for (const p of listProviders()) {
        const found = p.models.find((m) => m.id === id);
        if (found) return found;
    }
    return null;
}

/**
 * Resolve a client-supplied model id.
 * @throws AppError 400 `MODEL_NOT_AVAILABLE` when no available provider offers the id.
 */
export function resolveModel(id: string): ModelRecord {
    const found = findModel(id);
    if (!found) throw new AppError(400, 'MODEL_NOT_AVAILABLE', `Model "${id}" is not available`);
    return found;
}

/** `DEFAULT_MODEL` when it is available, else the first available model, else `null`. */
export function defaultModel(): string | null {
    if (config.DEFAULT_MODEL && findModel(config.DEFAULT_MODEL)) return config.DEFAULT_MODEL;
    return listProviders()[0]?.models[0]?.id ?? null;
}
