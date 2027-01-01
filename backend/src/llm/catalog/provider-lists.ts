import { z } from 'zod';
import { config } from '../../config';
import { getJson } from '../../utils/http-json';
import type { ProviderId } from './types';

const Flag = z.looseObject({ supported: z.boolean().optional() }).optional();

/** What Anthropic reports per model (only the parts we use). */
const CapabilitiesSchema = z.looseObject({
    effort: z.looseObject({ supported: z.boolean().optional(), low: Flag, medium: Flag, high: Flag, xhigh: Flag, max: Flag }).optional(),
    thinking: z.looseObject({ types: z.looseObject({ enabled: Flag, adaptive: Flag, disabled: Flag }).optional() }).optional(),
    server_tools: z.looseObject({ web_search: Flag }).optional(),
});
export type AnthropicCapabilities = z.infer<typeof CapabilitiesSchema>;

/** A model that exists at a provider. */
export interface ListedModel {
    id: string;
    displayName?: string;
    contextWindow?: number;
    maxOutputTokens?: number;
    /** Anthropic: `active` | `deprecated` | `retired`. */
    lifecycle?: string;
    /** Anthropic only. */
    capabilities?: AnthropicCapabilities;
}

// Optional details never make a list unusable: a value of an unexpected type counts as missing.
const text = z.string().optional().catch(undefined);
const count = z.number().positive().optional().catch(undefined);

const OpenAiPage = z.looseObject({ data: z.array(z.looseObject({ id: z.string() })) });
const AnthropicPage = z.looseObject({
    data: z.array(
        z.looseObject({
            id: z.string(),
            display_name: text,
            max_input_tokens: count,
            max_tokens: count,
            lifecycle: text,
            capabilities: CapabilitiesSchema.optional().catch(undefined),
        }),
    ),
    has_more: z.boolean().optional(),
    last_id: z.string().nullish(),
});
const GeminiPage = z.looseObject({
    models: z
        .array(
            z.looseObject({
                name: z.string(),
                displayName: text,
                inputTokenLimit: count,
                outputTokenLimit: count,
                supportedGenerationMethods: z.array(z.string()).optional(),
            }),
        )
        .default([]),
    nextPageToken: z.string().optional(),
});

/** Stop a server that never ends its pagination. */
const MAX_PAGES = 50;

const withoutTrailingSlash = (url: string): string => url.replace(/\/+$/, '');

async function getPage<S extends z.ZodType>(schema: S, provider: ProviderId, url: string, headers: Record<string, string>): Promise<z.infer<S>> {
    const parsed = schema.safeParse(await getJson<unknown>(url, { headers, timeoutMs: config.MODELS_FETCH_TIMEOUT_MS }));
    if (!parsed.success) throw new Error(`Unexpected ${provider} model list format`);
    return parsed.data;
}

async function listOpenAi(key: string): Promise<ListedModel[]> {
    const base = withoutTrailingSlash(config.OPENAI_BASE_URL ?? 'https://api.openai.com/v1');
    const page = await getPage(OpenAiPage, 'openai', `${base}/models`, { Authorization: `Bearer ${key}` });
    return page.data.map(({ id }) => ({ id }));
}

async function listAnthropic(key: string): Promise<ListedModel[]> {
    const base = withoutTrailingSlash(config.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com');
    const models: ListedModel[] = [];
    let after: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
        const query = new URLSearchParams({ limit: '1000', ...(after ? { after_id: after } : {}) });
        const page = await getPage(AnthropicPage, 'anthropic', `${base}/v1/models?${query}`, {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
        });
        for (const m of page.data) {
            models.push({
                id: m.id,
                displayName: m.display_name,
                contextWindow: m.max_input_tokens,
                maxOutputTokens: m.max_tokens,
                lifecycle: m.lifecycle,
                capabilities: m.capabilities,
            });
        }
        if (!page.has_more || !page.last_id) return models;
        after = page.last_id;
    }
    throw new Error('anthropic model list has too many pages');
}

async function listGoogle(key: string): Promise<ListedModel[]> {
    const models: ListedModel[] = [];
    let pageToken: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
        const query = new URLSearchParams({ pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
        const page = await getPage(GeminiPage, 'google', `https://generativelanguage.googleapis.com/v1beta/models?${query}`, {
            'x-goog-api-key': key,
        });
        for (const m of page.models) {
            if (!m.supportedGenerationMethods?.includes('generateContent')) continue;
            models.push({
                id: m.name.replace(/^models\//, ''),
                displayName: m.displayName,
                contextWindow: m.inputTokenLimit,
                maxOutputTokens: m.outputTokenLimit,
            });
        }
        if (!page.nextPageToken) return models;
        pageToken = page.nextPageToken;
    }
    throw new Error('google model list has too many pages');
}

/** The server-wide API key of a provider, if configured. */
export function providerApiKey(provider: ProviderId): string | undefined {
    return { openai: config.OPENAI_API_KEY, anthropic: config.ANTHROPIC_API_KEY, google: config.GOOGLE_API_KEY }[provider];
}

/**
 * Ask a provider which models exist for our API key.
 * @throws when the provider has no key, the request fails, or the response is not a model list
 */
export async function fetchProviderList(provider: ProviderId): Promise<ListedModel[]> {
    const key = providerApiKey(provider);
    if (!key) throw new Error(`No API key for ${provider}`);
    return { openai: listOpenAi, anthropic: listAnthropic, google: listGoogle }[provider](key);
}
