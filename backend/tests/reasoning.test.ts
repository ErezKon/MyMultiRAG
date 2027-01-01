import type { ModelRecord, ProviderId, ReasoningSpec } from '../src/llm/catalog/types';
import { effectiveLevel, outputCap, reasoningFields, usesResponsesApi } from '../src/llm/reasoning';
import { modelRecord } from './helpers';

const effort = (levels: string[], adaptive?: boolean): ReasoningSpec => ({ kind: 'effort', levels, ...(adaptive === undefined ? {} : { adaptive }) });
const budgets = { low: 2048, medium: 8192, high: 16_384 };
const budget: ReasoningSpec = { kind: 'budget', levels: Object.keys(budgets), budgets };
const budgetWithOff: ReasoningSpec = { kind: 'budget', levels: ['off', ...Object.keys(budgets)], budgets: { off: 0, ...budgets } };
const record = (provider: ProviderId, reasoning: ReasoningSpec | null, over: Partial<ModelRecord> = {}) => modelRecord(provider, 'm', { reasoning, ...over });

describe('effectiveLevel', () => {
    const model = record('openai', effort(['none', 'low']));

    it.each([
        ['low', 'low'],
        ['none', 'none'],
        ['high', null], // stale: chosen for another model
        ['LOW', null],
        ['', null],
        [null, null],
        [undefined, null],
    ])('%s → %s', (requested, expected) => expect(effectiveLevel(model, requested)).toBe(expected));

    it('is null for a model without reasoning levels', () => {
        expect(effectiveLevel(record('openai', null), 'low')).toBeNull();
    });
});

describe('reasoningFields', () => {
    const cases: Array<[string, ProviderId, ReasoningSpec | null, string | null, object]> = [
        ['openai effort', 'openai', effort(['none', 'low', 'xhigh']), 'xhigh', { reasoning: { effort: 'xhigh' } }],
        ['openai effort none', 'openai', effort(['none', 'low']), 'none', { reasoning: { effort: 'none' } }],
        ['anthropic effort', 'anthropic', effort(['low', 'max'], false), 'max', { outputConfig: { effort: 'max' } }],
        ['anthropic adaptive effort', 'anthropic', effort(['low'], true), 'low', { outputConfig: { effort: 'low' }, thinking: { type: 'adaptive' } }],
        ['anthropic budget', 'anthropic', budget, 'medium', { thinking: { type: 'enabled', budget_tokens: 8192 } }],
        ['google effort', 'google', effort(['minimal', 'xhigh']), 'xhigh', { reasoningEffort: 'xhigh' }],
        ['google budget', 'google', budgetWithOff, 'low', { thinkingBudget: 2048 }],
        ['google budget off', 'google', budgetWithOff, 'off', { thinkingBudget: 0 }],
        ['openai stale level', 'openai', effort(['low']), 'max', {}],
        ['anthropic stale level', 'anthropic', budget, 'xhigh', {}],
        ['google stale level', 'google', effort(['low']), 'off', {}],
        ['no level', 'anthropic', effort(['low'], true), null, {}],
        ['a model without levels', 'openai', null, 'low', {}],
    ];
    it.each(cases)('%s', (_name, provider, spec, level, expected) => {
        expect(reasoningFields(record(provider, spec), level)).toEqual(expected);
    });
});

describe('outputCap', () => {
    const cfg = { LLM_MAX_OUTPUT_TOKENS: 8192, LLM_MAX_OUTPUT_TOKENS_REASONING: 32_000 };
    const cases: Array<[string, ModelRecord, string | null, number]> = [
        ['no level', record('openai', effort(['low'])), null, 8192],
        ['a stale level', record('openai', effort(['low'])), 'max', 8192],
        ['level none', record('openai', effort(['none', 'low'])), 'none', 8192],
        ['level off', record('google', budgetWithOff), 'off', 8192],
        ['a level, unknown model limit', record('openai', effort(['low'])), 'low', 32_000],
        ['a level, larger model limit', record('openai', effort(['low']), { maxOutputTokens: 128_000 }), 'low', 32_000],
        ['a level, smaller model limit', record('openai', effort(['low']), { maxOutputTokens: 10_000 }), 'low', 10_000],
        ['an Anthropic budget that fits', record('anthropic', budget), 'high', 32_000],
        ['a Google budget (no minimum)', record('google', budget, { maxOutputTokens: 9000 }), 'high', 9000],
    ];
    it.each(cases)('%s', (_name, model, level, expected) => expect(outputCap(model, level, cfg)).toBe(expected));

    it('always leaves room for the answer above an Anthropic budget', () => {
        expect(outputCap(record('anthropic', budget), 'high', { ...cfg, LLM_MAX_OUTPUT_TOKENS_REASONING: 5000 })).toBe(16_384 + 4096);
    });
});

describe('usesResponsesApi', () => {
    const gateway = 'https://gateway.test/v1';
    it.each([
        ['auto', undefined, true],
        ['auto', gateway, false],
        ['true', gateway, true],
        ['false', undefined, false],
    ] as const)('%s with base URL %s → %s', (OPENAI_USE_RESPONSES_API, OPENAI_BASE_URL, expected) => {
        expect(usesResponsesApi({ OPENAI_USE_RESPONSES_API, OPENAI_BASE_URL })).toBe(expected);
    });
});
