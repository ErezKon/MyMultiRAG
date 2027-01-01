import { buildProviderModels, matchesPattern, reasoningSpec, toModelRecord, type BuildConfig } from '../src/llm/catalog/build';
import type { CatalogEntry } from '../src/llm/catalog/models-dev';
import type { AnthropicCapabilities, ListedModel } from '../src/llm/catalog/provider-lists';
import type { ProviderId } from '../src/llm/model-registry';
import sample from './fixtures/models-dev.sample.json';

const cfg: BuildConfig = { OPENAI_BASE_URL: undefined, OPENAI_USE_RESPONSES_API: 'auto', MODELS_EXCLUDE: [], MODELS_INCLUDE: [] };
const catalog = (p: ProviderId) => sample[p].models as unknown as Record<string, CatalogEntry>;
const listAll = (p: ProviderId): ListedModel[] => Object.keys(catalog(p)).map((id) => ({ id }));
const build = (p: ProviderId, listed = listAll(p), over: Partial<BuildConfig> = {}) => buildProviderModels(p, listed, catalog(p), { ...cfg, ...over });
const ids = (models: Array<{ id: string }>) => models.map((m) => m.id);
const on = { supported: true };
const off = { supported: false };

describe('matchesPattern', () => {
    it.each([
        ['gpt-a', 'gpt-a', true],
        ['gpt-a-mini', 'gpt-a', false],
        ['x-healthcare', '*-healthcare', true],
        ['x-healthcare-2', '*-healthcare', false],
        ['gpt-4o-mini', 'gpt-4o*', true],
        ['gpt-4o', 'gpt-4o*', true],
        ['a-mid-b', 'a*b', true],
        ['anything', '*', true],
        ['gpt-5x1', 'gpt-5.1', false], // a dot is literal
        ['', '', true],
    ])('%s ~ %s → %s', (id, pattern, expected) => expect(matchesPattern(id, pattern)).toBe(expected));
});

describe('eligibility and order', () => {
    it('keeps only tool-calling text chat models: newest first, then by id, deprecated last', () => {
        expect(ids(build('openai'))).toEqual(['gpt-test-b', 'gpt-test-a', 'gpt-test-a-healthcare', 'gpt-test-old']);
        expect(ids(build('google'))).toEqual(['gemini-test-beta', 'gemini-test-effort', 'gemini-test-budget']);
    });

    it('needs the model in both the provider list and the catalog', () => {
        expect(ids(build('openai', [{ id: 'gpt-test-a' }, { id: 'gpt-only-listed' }]))).toEqual(['gpt-test-a']);
        expect(build('openai', [])).toEqual([]);
    });

    it('drops retired Anthropic models; a deprecated lifecycle moves a model to the end', () => {
        const listed: ListedModel[] = [
            { id: 'claude-test-adaptive', lifecycle: 'deprecated' },
            { id: 'claude-test-plain', lifecycle: 'active' },
            { id: 'claude-test-retired', lifecycle: 'retired' },
        ];
        const models = build('anthropic', listed, { MODELS_INCLUDE: ['anthropic:claude-test-retired'] });
        expect(models.map((m) => [m.id, m.status])).toEqual([
            ['claude-test-plain', 'active'],
            ['claude-test-adaptive', 'deprecated'],
        ]);
    });

    it('MODELS_EXCLUDE hides patterns, also for included ids', () => {
        expect(ids(build('openai', undefined, { MODELS_EXCLUDE: ['*-healthcare', 'gpt-test-old'] }))).toEqual(['gpt-test-b', 'gpt-test-a']);
        expect(build('openai', [{ id: 'mine' }], { MODELS_INCLUDE: ['openai:mine'], MODELS_EXCLUDE: ['mi*'] })).toEqual([]);
    });

    it('MODELS_INCLUDE offers a listed id the catalog does not know, for that provider only', () => {
        const listed: ListedModel[] = [{ id: 'ft:mine', displayName: 'Mine', contextWindow: 10, maxOutputTokens: 5 }];
        expect(build('openai', listed, { MODELS_INCLUDE: ['openai:ft:mine'] })).toEqual([
            {
                id: 'ft:mine', provider: 'openai', label: 'Mine', description: '', status: 'active', releaseDate: null,
                contextWindow: 10, maxOutputTokens: 5, pricing: null, reasoning: null, input: { image: false, pdf: false }, webSearch: true,
            },
        ]);
        expect(build('openai', listed, { MODELS_INCLUDE: ['google:ft:mine'] })).toEqual([]);
        expect(build('openai', [], { MODELS_INCLUDE: ['openai:ft:mine'] })).toEqual([]); // the provider must have it
        expect(ids(build('openai', [{ id: 'gpt-test-notools' }], { MODELS_INCLUDE: ['openai:gpt-test-notools'] }))).toEqual(['gpt-test-notools']);
    });
});

describe('toModelRecord', () => {
    const record = (p: ProviderId, id: string, listed: Partial<ListedModel> = {}, over: Partial<BuildConfig> = {}) =>
        toModelRecord(p, { id, ...listed }, catalog(p)[id], { ...cfg, ...over });

    it('maps the catalog fields', () => {
        expect(record('openai', 'gpt-test-a', { displayName: 'ignored' })).toEqual({
            id: 'gpt-test-a', provider: 'openai', label: 'GPT Test A', description: 'GPT Test A description', status: 'active',
            releaseDate: '2026-03-01', contextWindow: 200_000, maxOutputTokens: 64_000, pricing: { input: 2, output: 10, cacheRead: 0.2 },
            reasoning: { kind: 'effort', levels: ['none', 'low', 'medium', 'high', 'xhigh'] }, input: { image: true, pdf: false }, webSearch: true,
        });
        expect(record('anthropic', 'claude-test-adaptive').pricing).toEqual({ input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 });
        expect(record('anthropic', 'claude-test-nocost').pricing).toBeNull();
        expect(record('google', 'gemini-test-effort').input).toEqual({ image: true, pdf: true });
        expect(record('openai', 'gpt-test-old').input).toEqual({ image: false, pdf: false });
    });

    it('maps the status', () => {
        expect(record('openai', 'gpt-test-old').status).toBe('deprecated');
        expect(record('google', 'gemini-test-beta').status).toBe('beta');
        const alpha = { ...catalog('google')['gemini-test-beta'], status: 'alpha' };
        expect(toModelRecord('google', { id: 'x' }, alpha, cfg).status).toBe('beta');
        expect(record('anthropic', 'claude-test-plain', { lifecycle: 'deprecated' }).status).toBe('deprecated');
    });

    it("prefers Anthropic's own limits, and the catalog's for the others", () => {
        const own = { contextWindow: 1_000_000, maxOutputTokens: 128_000 };
        expect(record('anthropic', 'claude-test-plain', own)).toMatchObject(own);
        expect(record('anthropic', 'claude-test-plain')).toMatchObject({ contextWindow: 200_000, maxOutputTokens: 64_000 });
        expect(record('google', 'gemini-test-effort', own)).toMatchObject({ contextWindow: 200_000, maxOutputTokens: 64_000 });
    });

    it('web search: Anthropic by capability, OpenAI with the Responses API, Google for gemini-* ids', () => {
        expect(record('anthropic', 'claude-test-plain', { capabilities: { server_tools: { web_search: on } } }).webSearch).toBe(true);
        expect(record('anthropic', 'claude-test-plain', { capabilities: { server_tools: { web_search: off } } }).webSearch).toBe(false);
        expect(record('anthropic', 'claude-test-plain').webSearch).toBe(false);
        expect(record('openai', 'gpt-test-a', {}, { OPENAI_BASE_URL: 'https://gateway.test/v1' }).webSearch).toBe(false);
        expect(record('openai', 'gpt-test-a', {}, { OPENAI_USE_RESPONSES_API: 'false' }).webSearch).toBe(false);
        expect(record('google', 'gemini-test-effort').webSearch).toBe(true);
        expect(toModelRecord('google', { id: 'gemma-test' }, undefined, cfg).webSearch).toBe(false);
    });
});

describe('reasoningSpec', () => {
    const spec = (p: ProviderId, options: CatalogEntry['reasoning_options'], capabilities?: AnthropicCapabilities) =>
        reasoningSpec(p, { id: 'x', reasoning_options: options }, { id: 'x', capabilities });

    it('Anthropic capabilities: supported effort levels, with or without adaptive thinking', () => {
        const effort = { supported: true, low: on, medium: on, high: on, xhigh: off, max: on };
        expect(spec('anthropic', undefined, { effort, thinking: { types: { adaptive: on } } })).toEqual({
            kind: 'effort', levels: ['low', 'medium', 'high', 'max'], adaptive: true,
        });
        expect(spec('anthropic', undefined, { effort, thinking: { types: { adaptive: off } } })).toMatchObject({ adaptive: false });
        expect(spec('anthropic', undefined, { effort: { supported: true, low: off } })).toBeNull();
    });

    it('Anthropic capabilities: thinking budget when effort is not supported', () => {
        const capabilities = { effort: { supported: false }, thinking: { types: { enabled: on } } };
        expect(spec('anthropic', [{ type: 'toggle' }, { type: 'budget_tokens', min: 1024 }], capabilities)).toEqual({
            kind: 'budget', levels: ['low', 'medium', 'high'], budgets: { low: 2048, medium: 8192, high: 16_384 },
        });
    });

    it('Anthropic capabilities beat the catalog when they report no reasoning', () => {
        expect(spec('anthropic', [{ type: 'effort', values: ['low'] }], { effort: off, thinking: { types: { enabled: off } } })).toBeNull();
    });

    it('catalog effort values: only what the provider can be sent, in catalog order', () => {
        const all = [{ type: 'effort', values: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'other'] }];
        expect(spec('openai', all)).toEqual({ kind: 'effort', levels: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] });
        expect(spec('anthropic', all)).toEqual({ kind: 'effort', levels: ['low', 'medium', 'high', 'xhigh', 'max'] });
        expect(spec('google', all)).toEqual({ kind: 'effort', levels: ['minimal', 'low', 'medium', 'high', 'xhigh'] });
        expect(spec('google', [{ type: 'effort', values: ['none', 'max'] }])).toBeNull();
        expect(spec('openai', [{ type: 'effort', values: ['high', 'low'] }])!.levels).toEqual(['high', 'low']);
    });

    it('budgets are clamped to the model range', () => {
        expect(spec('google', [{ type: 'budget_tokens', min: 4000, max: 10_000 }])).toEqual({
            kind: 'budget', levels: ['low', 'medium', 'high'], budgets: { low: 4000, medium: 8192, high: 10_000 },
        });
    });

    it('Google gets an "off" level when thinking can be disabled; others do not', () => {
        const withOff = { kind: 'budget', levels: ['off', 'low', 'medium', 'high'], budgets: { off: 0, low: 2048, medium: 8192, high: 16_384 } };
        expect(spec('google', [{ type: 'budget_tokens', min: 0, max: 24_576 }])).toEqual(withOff);
        expect(spec('google', [{ type: 'toggle' }, { type: 'budget_tokens', min: 512, max: 24_576 }])).toEqual(withOff);
        expect(spec('google', [{ type: 'budget_tokens', min: 128, max: 32_768 }])!.levels).not.toContain('off');
        expect(spec('anthropic', [{ type: 'toggle' }, { type: 'budget_tokens', min: 1024 }])!.levels).not.toContain('off');
    });

    it('is null without usable options', () => {
        expect(spec('openai', undefined)).toBeNull();
        expect(spec('google', [{ type: 'toggle' }])).toBeNull();
        expect(reasoningSpec('openai', undefined, { id: 'x' })).toBeNull();
    });
});
