/** Shared types of the model catalog (A6). Re-exported by `llm/model-registry.ts`. */

export type ProviderId = 'openai' | 'anthropic' | 'google';

/** Every provider, in UI order. */
export const PROVIDER_IDS: readonly ProviderId[] = ['openai', 'anthropic', 'google'];

/** Display names of the providers. */
export const PROVIDER_LABELS: Record<ProviderId, string> = { openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google Gemini' };

/** Which reasoning levels the user may pick, and how they are sent. */
export interface ReasoningSpec {
    kind: 'effort' | 'budget';
    levels: string[];
    /** Anthropic: the model supports adaptive thinking. */
    adaptive?: boolean;
    /** `kind: 'budget'`: thinking tokens per level. */
    budgets?: Record<string, number>;
}

/** USD per 1M tokens. */
export interface ModelPricing {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
}

/** One offered model. */
export interface ModelRecord {
    /** Provider API id. */
    id: string;
    provider: ProviderId;
    label: string;
    description: string;
    status: 'active' | 'beta' | 'deprecated';
    /** `YYYY-MM-DD`. */
    releaseDate: string | null;
    contextWindow: number | null;
    maxOutputTokens: number | null;
    /** `null` when unknown. */
    pricing: ModelPricing | null;
    /** `null` = no selectable reasoning level. */
    reasoning: ReasoningSpec | null;
    input: { image: boolean; pdf: boolean };
    webSearch: boolean;
}

/** A provider with its offered models, in display order. */
export interface ProviderInfo {
    id: ProviderId;
    label: string;
    models: ModelRecord[];
}
