/** `GET /api/models` (A5, A6): the offered models of every provider whose API key is configured. */

export type ProviderId = 'openai' | 'anthropic' | 'google';
export type ModelStatus = 'active' | 'beta' | 'deprecated';

/** USD per 1M tokens. */
export interface ModelPricing {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
}

/** Which reasoning levels the user may pick. Only `levels` matters to the UI. */
export interface ReasoningSpec {
    kind: 'effort' | 'budget';
    levels: string[];
    adaptive?: boolean;
    budgets?: Record<string, number>;
}

/** One offered model (the backend's `ModelRecord`). */
export interface ModelOption {
    id: string;
    provider: ProviderId;
    label: string;
    description: string;
    status: ModelStatus;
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

export interface Provider {
    id: ProviderId;
    label: string;
    models: ModelOption[];
}

export interface ProviderModels {
    providers: Provider[];
    defaultModel: string | null;
    /** When the list was last fetched from the providers (ISO date); `null` = never. */
    refreshedAt: string | null;
}
