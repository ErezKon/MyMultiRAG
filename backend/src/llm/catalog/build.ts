import type { AppConfig } from '../../config';
import type { CatalogEntry } from './models-dev';
import { usesResponsesApi, type OpenAiApiConfig } from '../reasoning';
import type { ListedModel } from './provider-lists';
import type { ModelPricing, ModelRecord, ProviderId, ReasoningSpec } from './types';

/** Joins a provider's model list with the public catalog (A6). Pure: no I/O, no global config. */

export type BuildConfig = OpenAiApiConfig & Pick<AppConfig, 'MODELS_EXCLUDE' | 'MODELS_INCLUDE'>;

/** Effort values each provider's API (and LangChain class) accepts. */
const SENDABLE_EFFORTS: Record<ProviderId, readonly string[]> = {
    openai: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    anthropic: ['low', 'medium', 'high', 'xhigh', 'max'],
    google: ['minimal', 'low', 'medium', 'high', 'xhigh'],
};
const ANTHROPIC_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const DEFAULT_BUDGETS = { low: 2048, medium: 8192, high: 16_384 };
const MIN_BUDGET = 1024;
const MAX_BUDGET = 32_000;

/** Does `id` match `pattern`, where `*` stands for any characters (also none)? */
export function matchesPattern(id: string, pattern: string): boolean {
    const source = pattern
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${source}$`).test(id);
}

/** Token-budget levels, clamped to the model's range; `withOff` adds a level that disables thinking. */
function budgetSpec(min: number | undefined, max: number | undefined, withOff: boolean): ReasoningSpec {
    const lowest = Math.max(min ?? MIN_BUDGET, MIN_BUDGET);
    const highest = max ?? MAX_BUDGET;
    const budgets: Record<string, number> = withOff ? { off: 0 } : {};
    for (const [level, tokens] of Object.entries(DEFAULT_BUDGETS)) {
        budgets[level] = Math.min(Math.max(tokens, lowest), highest);
    }
    return { kind: 'budget', levels: Object.keys(budgets), budgets };
}

/** The selectable reasoning levels of a model, or `null` when there are none. */
export function reasoningSpec(provider: ProviderId, entry: CatalogEntry | undefined, listed: ListedModel): ReasoningSpec | null {
    const opts = entry?.reasoning_options ?? [];
    const budget = opts.find((o) => o.type === 'budget_tokens');

    // Anthropic says itself what each model supports; that beats the catalog.
    if (provider === 'anthropic' && listed.capabilities) {
        const { effort, thinking } = listed.capabilities;
        if (effort?.supported) {
            const levels = ANTHROPIC_EFFORTS.filter((level) => effort[level]?.supported);
            return levels.length ? { kind: 'effort', levels, adaptive: thinking?.types?.adaptive?.supported === true } : null;
        }
        return thinking?.types?.enabled?.supported ? budgetSpec(MIN_BUDGET, budget?.max, false) : null;
    }

    const effort = opts.find((o) => o.type === 'effort' && o.values);
    if (effort) {
        const levels = effort.values!.filter((v) => SENDABLE_EFFORTS[provider].includes(v));
        return levels.length ? { kind: 'effort', levels } : null;
    }
    if (budget) {
        const canDisable = provider === 'google' && (budget.min === 0 || opts.some((o) => o.type === 'toggle'));
        return budgetSpec(budget.min, budget.max, canDisable);
    }
    return null;
}

function statusOf(entry: CatalogEntry | undefined, listed: ListedModel): ModelRecord['status'] {
    if (entry?.status === 'deprecated' || listed.lifecycle === 'deprecated') return 'deprecated';
    return entry?.status === 'beta' || entry?.status === 'alpha' ? 'beta' : 'active';
}

function pricingOf(cost: CatalogEntry['cost']): ModelPricing | null {
    if (cost?.input === undefined || cost.output === undefined) return null;
    return {
        input: cost.input,
        output: cost.output,
        ...(cost.cache_read === undefined ? {} : { cacheRead: cost.cache_read }),
        ...(cost.cache_write === undefined ? {} : { cacheWrite: cost.cache_write }),
    };
}

function supportsWebSearch(provider: ProviderId, listed: ListedModel, cfg: BuildConfig): boolean {
    switch (provider) {
        case 'anthropic':
            return listed.capabilities?.server_tools?.web_search?.supported === true;
        case 'openai':
            return usesResponsesApi(cfg); // the web search tool exists only there
        case 'google':
            return listed.id.startsWith('gemini-'); // Google Search; Gemma models do not have it
    }
}

/** Merge what the provider and the catalog know about one model. `entry` is missing for `MODELS_INCLUDE` ids. */
export function toModelRecord(provider: ProviderId, listed: ListedModel, entry: CatalogEntry | undefined, cfg: BuildConfig): ModelRecord {
    const inputs = entry?.modalities?.input ?? [];
    const { context, output } = entry?.limit ?? {};
    const own = provider === 'anthropic'; // Anthropic's own limits are authoritative
    return {
        id: listed.id,
        provider,
        label: entry?.name || listed.displayName || listed.id,
        description: entry?.description ?? '',
        status: statusOf(entry, listed),
        releaseDate: entry?.release_date ?? null,
        contextWindow: (own ? (listed.contextWindow ?? context) : (context ?? listed.contextWindow)) ?? null,
        maxOutputTokens: (own ? (listed.maxOutputTokens ?? output) : (output ?? listed.maxOutputTokens)) ?? null,
        pricing: pricingOf(entry?.cost),
        reasoning: reasoningSpec(provider, entry, listed),
        input: { image: inputs.includes('image'), pdf: inputs.includes('pdf') },
        webSearch: supportsWebSearch(provider, listed, cfg),
    };
}

/** A chat model that can call tools and answers with text only. */
function isToolChatModel(entry: CatalogEntry | undefined): boolean {
    const output = entry?.modalities?.output;
    return entry?.tool_call === true && entry.type === undefined && output?.length === 1 && output[0] === 'text';
}

/** Non-deprecated first, then newest, then by id. */
function compareModels(a: ModelRecord, b: ModelRecord): number {
    const byStatus = Number(a.status === 'deprecated') - Number(b.status === 'deprecated');
    if (byStatus) return byStatus;
    const [dateA, dateB] = [a.releaseDate ?? '', b.releaseDate ?? ''];
    if (dateA !== dateB) return dateA < dateB ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The models of one provider that may be offered, in display order.
 * @param listed models that exist at the provider
 * @param catalogForProvider catalog entries by model id
 */
export function buildProviderModels(
    provider: ProviderId,
    listed: ListedModel[],
    catalogForProvider: Record<string, CatalogEntry>,
    cfg: BuildConfig,
): ModelRecord[] {
    return listed
        .filter((m) => isToolChatModel(catalogForProvider[m.id]) || cfg.MODELS_INCLUDE.includes(`${provider}:${m.id}`))
        .filter((m) => !(provider === 'anthropic' && m.lifecycle === 'retired'))
        .filter((m) => !cfg.MODELS_EXCLUDE.some((pattern) => matchesPattern(m.id, pattern)))
        .map((m) => toModelRecord(provider, m, catalogForProvider[m.id], cfg))
        .sort(compareModels);
}
