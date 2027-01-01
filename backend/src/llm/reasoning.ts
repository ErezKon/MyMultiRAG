import type { AnthropicInput } from '@langchain/anthropic';
import type { ChatGoogleParams } from '@langchain/google';
import type { ChatOpenAIFields } from '@langchain/openai';
import type { AppConfig } from '../config';
import type { ModelRecord } from './catalog/types';

/**
 * Provider parameter mapping (A7): how a chosen reasoning level becomes constructor fields of the
 * LangChain chat classes. Pure: no I/O, no global config.
 */

/** The constructor fields that carry a reasoning level; each provider uses its own subset. */
export interface ReasoningFields {
    /** ChatOpenAI */
    reasoning?: ChatOpenAIFields['reasoning'];
    /** ChatAnthropic */
    outputConfig?: AnthropicInput['outputConfig'];
    /** ChatAnthropic */
    thinking?: AnthropicInput['thinking'];
    /** ChatGoogle */
    reasoningEffort?: ChatGoogleParams['reasoningEffort'];
    /** ChatGoogle */
    thinkingBudget?: ChatGoogleParams['thinkingBudget'];
}

export type OutputCapConfig = Pick<AppConfig, 'LLM_MAX_OUTPUT_TOKENS' | 'LLM_MAX_OUTPUT_TOKENS_REASONING'>;
export type OpenAiApiConfig = Pick<AppConfig, 'OPENAI_BASE_URL' | 'OPENAI_USE_RESPONSES_API'>;

/** Levels that switch reasoning off. */
const OFF_LEVELS: readonly string[] = ['none', 'off'];

/** Room for the visible answer on top of an Anthropic thinking budget (which counts as output). */
const ANSWER_TOKENS = 4096;

/** The requested level when `record` offers it, else `null` (the model's default). Never throws. */
export function effectiveLevel(record: ModelRecord, requested: string | null | undefined): string | null {
    return requested && record.reasoning?.levels.includes(requested) ? requested : null;
}

/** Extra constructor fields for `level`; `{}` when the model does not offer it. */
export function reasoningFields(record: ModelRecord, level: string | null | undefined): ReasoningFields {
    const active = effectiveLevel(record, level);
    const spec = record.reasoning;
    if (!active || !spec) return {};

    // The catalog only offers levels the provider accepts (`SENDABLE_EFFORTS` in catalog/build.ts),
    // which is what makes the casts below safe.
    if (spec.kind === 'effort') {
        switch (record.provider) {
            case 'openai':
                return { reasoning: { effort: active } as ReasoningFields['reasoning'] };
            case 'anthropic':
                return {
                    outputConfig: { effort: active } as ReasoningFields['outputConfig'],
                    ...(spec.adaptive ? { thinking: { type: 'adaptive' } } : {}),
                };
            case 'google':
                return { reasoningEffort: active as ReasoningFields['reasoningEffort'] };
        }
    }

    const budget = spec.budgets?.[active];
    if (budget === undefined) return {};
    switch (record.provider) {
        case 'anthropic':
            return { thinking: { type: 'enabled', budget_tokens: budget } };
        case 'google':
            return { thinkingBudget: budget };
        case 'openai':
            return {}; // OpenAI has no token budgets
    }
}

/** Output token cap: reasoning tokens count as output, so an active level gets a higher cap. */
export function outputCap(record: ModelRecord, level: string | null | undefined, cfg: OutputCapConfig): number {
    const active = effectiveLevel(record, level);
    if (!active || OFF_LEVELS.includes(active)) return cfg.LLM_MAX_OUTPUT_TOKENS;
    const cap = Math.min(record.maxOutputTokens ?? Infinity, cfg.LLM_MAX_OUTPUT_TOKENS_REASONING);
    const budget = record.provider === 'anthropic' && record.reasoning?.kind === 'budget' ? record.reasoning.budgets?.[active] : undefined;
    return budget === undefined ? cap : Math.max(cap, budget + ANSWER_TOKENS);
}

/** Does OpenAI traffic use the Responses API? `auto` = yes, unless a custom base URL (gateway) is set. */
export function usesResponsesApi(cfg: OpenAiApiConfig): boolean {
    return cfg.OPENAI_USE_RESPONSES_API === 'auto' ? !cfg.OPENAI_BASE_URL : cfg.OPENAI_USE_RESPONSES_API === 'true';
}
