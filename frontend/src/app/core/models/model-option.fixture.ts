import type { ModelOption } from './provider-models.model';

/** A complete `ModelOption` for specs; pass only what the test is about. */
export function modelOption(id: string, extra: Partial<ModelOption> = {}): ModelOption {
    return {
        id,
        provider: 'openai',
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
        ...extra,
    };
}
