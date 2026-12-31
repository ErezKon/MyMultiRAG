import { config, type AppConfig } from '../config';
import { AppError } from '../utils/errors';

/**
 * Which chat models the UI may offer, built from config: a provider is listed only when its API
 * key is set **and** its model list is non-empty. Only ids from these lists are ever passed to a
 * provider (never arbitrary client strings).
 */
export type ProviderId = 'openai' | 'anthropic' | 'google';

export interface ModelInfo {
    id: string;
    label: string;
}

export interface ProviderInfo {
    id: ProviderId;
    label: string;
    models: ModelInfo[];
}

/** A model id together with the provider that serves it. */
export interface ResolvedModel {
    provider: ProviderId;
    id: string;
}

type RegistryConfig = Pick<
    AppConfig,
    'OPENAI_API_KEY' | 'OPENAI_MODELS' | 'ANTHROPIC_API_KEY' | 'ANTHROPIC_MODELS' | 'GOOGLE_API_KEY' | 'GEMINI_MODELS' | 'DEFAULT_MODEL'
>;

/** Display names of the providers. */
export const PROVIDER_LABELS: Record<ProviderId, string> = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google Gemini' };

const toModels = (ids: string[]): ModelInfo[] => ids.map((id) => ({ id, label: id }));

/**
 * Available providers, in UI order (OpenAI, Anthropic, Google).
 * @param cfg configuration (defaults to the process config; tests pass their own)
 */
export function listProviders(cfg: RegistryConfig = config): ProviderInfo[] {
    const all: Array<{ id: ProviderId; label: string; key?: string; ids: string[] }> = [
        { id: 'openai', label: PROVIDER_LABELS.openai, key: cfg.OPENAI_API_KEY, ids: cfg.OPENAI_MODELS },
        { id: 'anthropic', label: PROVIDER_LABELS.anthropic, key: cfg.ANTHROPIC_API_KEY, ids: cfg.ANTHROPIC_MODELS },
        { id: 'google', label: PROVIDER_LABELS.google, key: cfg.GOOGLE_API_KEY, ids: cfg.GEMINI_MODELS },
    ];
    return all.filter((p) => Boolean(p.key) && p.ids.length > 0).map((p) => ({ id: p.id, label: p.label, models: toModels(p.ids) }));
}

/** Look up a model id in the available providers; `null` when it is not offered. */
export function findModel(id: string, cfg: RegistryConfig = config): ResolvedModel | null {
    for (const p of listProviders(cfg)) {
        if (p.models.some((m) => m.id === id)) return { provider: p.id, id };
    }
    return null;
}

/**
 * Resolve a client-supplied model id.
 * @throws AppError 400 `MODEL_NOT_AVAILABLE` when the id is not in any available provider's list.
 */
export function resolveModel(id: string, cfg: RegistryConfig = config): ResolvedModel {
    const found = findModel(id, cfg);
    if (!found) throw new AppError(400, 'MODEL_NOT_AVAILABLE', `Model "${id}" is not available`);
    return found;
}

/** `DEFAULT_MODEL` when it is available, else the first available model, else `null`. */
export function defaultModel(cfg: RegistryConfig = config): string | null {
    if (cfg.DEFAULT_MODEL && findModel(cfg.DEFAULT_MODEL, cfg)) return cfg.DEFAULT_MODEL;
    return listProviders(cfg)[0]?.models[0]?.id ?? null;
}
