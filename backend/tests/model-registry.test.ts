import { defaultModel, findModel, listProviders, resolveModel } from '../src/llm/model-registry';

const base = {
    OPENAI_API_KEY: undefined as string | undefined,
    OPENAI_MODELS: [] as string[],
    ANTHROPIC_API_KEY: undefined as string | undefined,
    ANTHROPIC_MODELS: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
    GOOGLE_API_KEY: undefined as string | undefined,
    GEMINI_MODELS: [] as string[],
    DEFAULT_MODEL: undefined as string | undefined,
};

describe('model registry', () => {
    it('lists nothing without API keys (even with model lists)', () => {
        expect(listProviders(base)).toEqual([]);
        expect(defaultModel(base)).toBeNull();
    });

    it('needs both a key and a non-empty list', () => {
        const cfg = { ...base, OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', GOOGLE_API_KEY: 'k', GEMINI_MODELS: ['gemini-x'] };
        expect(listProviders(cfg).map((p) => p.id)).toEqual(['anthropic', 'google']);
        expect(listProviders(cfg)[0].models).toEqual([
            { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' },
            { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5' },
        ]);
    });

    it('resolves only listed ids, else 400 MODEL_NOT_AVAILABLE', () => {
        const cfg = { ...base, ANTHROPIC_API_KEY: 'k' };
        expect(resolveModel('claude-haiku-5-5', cfg)).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
        expect(findModel('gpt-whatever', cfg)).toBeNull();
        expect(() => resolveModel('gpt-whatever', cfg)).toThrow(expect.objectContaining({ status: 400, code: 'MODEL_NOT_AVAILABLE' }));
    });

    it('defaultModel honours DEFAULT_MODEL only when available', () => {
        const cfg = { ...base, ANTHROPIC_API_KEY: 'k' };
        expect(defaultModel({ ...cfg, DEFAULT_MODEL: 'claude-haiku-5-5' })).toBe('claude-haiku-5-5');
        expect(defaultModel({ ...cfg, DEFAULT_MODEL: 'nope' })).toBe('claude-sonnet-5-5');
    });

    it('lists all three providers in UI order when every key and list is set', () => {
        const cfg = { ...base, OPENAI_API_KEY: 'k', OPENAI_MODELS: ['gpt-a'], ANTHROPIC_API_KEY: 'k', GOOGLE_API_KEY: 'k', GEMINI_MODELS: ['gemini-a', 'gemini-b'] };
        expect(listProviders(cfg).map((p) => [p.id, p.label, p.models.length])).toEqual([
            ['openai', 'OpenAI', 1],
            ['anthropic', 'Anthropic', 2],
            ['google', 'Google Gemini', 2],
        ]);
        expect(defaultModel(cfg)).toBe('gpt-a');
        expect(resolveModel('gemini-b', cfg)).toEqual({ provider: 'google', id: 'gemini-b' });
    });

    it('a key with an empty list hides the provider; a list without a key too', () => {
        expect(listProviders({ ...base, OPENAI_API_KEY: 'k' })).toEqual([]);
        expect(listProviders({ ...base, GEMINI_MODELS: ['gemini-a'] })).toEqual([]);
        expect(listProviders({ ...base, GOOGLE_API_KEY: 'k', GEMINI_MODELS: ['gemini-a'] }).map((p) => p.id)).toEqual(['google']);
    });

    it('rejects ids of providers without a key, empty ids and near-miss ids', () => {
        const cfg = { ...base, GOOGLE_API_KEY: 'k', GEMINI_MODELS: ['gemini-a'] };
        for (const id of ['claude-sonnet-5-5', '', 'gemini-a ', 'GEMINI-A', 'gemini']) {
            expect(() => resolveModel(id, cfg)).toThrow(expect.objectContaining({ status: 400, code: 'MODEL_NOT_AVAILABLE' }));
        }
        expect(defaultModel({ ...cfg, DEFAULT_MODEL: 'claude-sonnet-5-5' })).toBe('gemini-a');
    });
});
