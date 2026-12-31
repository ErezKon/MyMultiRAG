/** `GET /api/models`: only providers whose API key is configured. */

export type ProviderId = 'openai' | 'anthropic' | 'google';

export interface ModelOption {
    id: string;
    label: string;
}

export interface Provider {
    id: ProviderId;
    label: string;
    models: ModelOption[];
}

export interface ProviderModels {
    providers: Provider[];
    defaultModel: string | null;
}
