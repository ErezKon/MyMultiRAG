import { z } from 'zod';
import { config } from '../../config';
import { getJson } from '../../utils/http-json';
import { getLogger } from '../../utils/logger';
import { PROVIDER_IDS, type ProviderId } from './types';

const log = getLogger('[models]');

// Loose on purpose: unknown fields are ignored and everything but `id` may be missing.
const CatalogEntrySchema = z.looseObject({
    id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
    tool_call: z.boolean().optional(),
    reasoning: z.boolean().optional(),
    reasoning_options: z
        .array(
            z.looseObject({
                type: z.string().optional(),
                values: z.array(z.string()).optional(),
                min: z.number().optional(),
                max: z.number().optional(),
            }),
        )
        .optional(),
    modalities: z.looseObject({ input: z.array(z.string()).optional(), output: z.array(z.string()).optional() }).optional(),
    limit: z.looseObject({ context: z.number().optional(), output: z.number().optional() }).optional(),
    cost: z
        .looseObject({
            input: z.number().optional(),
            output: z.number().optional(),
            cache_read: z.number().optional(),
            cache_write: z.number().optional(),
        })
        .optional(),
    release_date: z.string().optional(),
    status: z.string().optional(),
    /** Set on non-chat models only (`embedding`, `image`, …). */
    type: z.string().optional(),
});

/** One model of the public catalog (the fields we use). */
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;
export type Catalog = Record<ProviderId, Record<string, CatalogEntry>>;

const ProviderSchema = z.looseObject({ models: z.record(z.string(), z.unknown()) });

/** Parse one provider of the catalog; entries that do not fit are skipped, not fatal. */
function parseProvider(provider: ProviderId, raw: unknown): Record<string, CatalogEntry> {
    const parsed = ProviderSchema.safeParse(raw);
    const entries: Record<string, CatalogEntry> = {};
    let skipped = 0;
    for (const [id, value] of Object.entries(parsed.data?.models ?? {})) {
        const entry = CatalogEntrySchema.safeParse(value);
        if (entry.success) entries[id] = entry.data;
        else skipped++;
    }
    if (skipped) log.warn(`catalog: skipped ${skipped} unreadable ${provider} entries`);
    // An empty provider means the catalog changed shape: fail, so the previous models are kept.
    if (Object.keys(entries).length === 0) throw new Error(`Model catalog has no usable "${provider}" models`);
    return entries;
}

/**
 * Download the public model catalog (tool support, prices, reasoning options).
 * @throws when the request fails or the catalog lacks one of our providers
 */
export async function fetchCatalog(): Promise<Catalog> {
    const raw = await getJson<Record<string, unknown> | null>(config.MODEL_CATALOG_URL, { timeoutMs: config.MODELS_FETCH_TIMEOUT_MS });
    return Object.fromEntries(PROVIDER_IDS.map((id) => [id, parseProvider(id, raw?.[id])])) as Catalog;
}
