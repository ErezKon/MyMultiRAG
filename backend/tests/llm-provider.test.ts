import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogle } from '@langchain/google';
import { ChatOpenAI } from '@langchain/openai';
import { config } from '../src/config';
import { createChatModel } from '../src/llm/llm-provider';
import { bareRecord } from '../src/llm/model-registry';
import { modelRecord } from './helpers';

/** Constructs the real LangChain classes (no network) and checks what reached them. */
const saved = { ...config };
beforeEach(() => {
    config.OPENAI_API_KEY = config.ANTHROPIC_API_KEY = config.GOOGLE_API_KEY = 'k';
});
afterEach(() => {
    Object.assign(config, saved);
});

const gpt = modelRecord('openai', 'gpt-test-a', { reasoning: { kind: 'effort', levels: ['none', 'low', 'high'] } });
const claude = modelRecord('anthropic', 'claude-test-a', { reasoning: { kind: 'effort', levels: ['low', 'max'], adaptive: true } });
const claudeBudget = modelRecord('anthropic', 'claude-test-b', { reasoning: { kind: 'budget', levels: ['low'], budgets: { low: 2048 } } });
const gemini = modelRecord('google', 'gemini-test-a', { reasoning: { kind: 'effort', levels: ['minimal', 'xhigh'] } });
const geminiBudget = modelRecord('google', 'gemini-test-b', { reasoning: { kind: 'budget', levels: ['off', 'low'], budgets: { off: 0, low: 2048 } } });

/** The generation settings ChatGoogle would send. */
const googleConfig = (model: unknown) => (model as ChatGoogle).invocationParams({} as never).generationConfig;

describe('createChatModel', () => {
    it('OpenAI: Responses API and effort', () => {
        const model = createChatModel(gpt, { reasoning: 'high' }) as ChatOpenAI;
        expect(model).toBeInstanceOf(ChatOpenAI);
        expect(model).toMatchObject({ model: 'gpt-test-a', useResponsesApi: true, reasoning: { effort: 'high' }, maxTokens: 32_000 });
    });

    it.each([
        ['auto', undefined, true],
        ['auto', 'https://gateway.test/v1', false],
        ['true', 'https://gateway.test/v1', true],
        ['false', undefined, false],
    ] as const)('OPENAI_USE_RESPONSES_API=%s, OPENAI_BASE_URL=%s → useResponsesApi %s', (mode, baseUrl, expected) => {
        config.OPENAI_USE_RESPONSES_API = mode;
        config.OPENAI_BASE_URL = baseUrl;
        expect((createChatModel(gpt) as ChatOpenAI).useResponsesApi).toBe(expected);
    });

    it('Anthropic: adaptive thinking with effort, or a token budget', () => {
        const adaptive = createChatModel(claude, { reasoning: 'max' });
        expect(adaptive).toBeInstanceOf(ChatAnthropic);
        expect(adaptive).toMatchObject({ outputConfig: { effort: 'max' }, thinking: { type: 'adaptive' }, maxTokens: 32_000 });
        const budget = createChatModel(claudeBudget, { reasoning: 'low' }) as ChatAnthropic;
        expect(budget.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
        expect(budget.outputConfig).toBeUndefined();
    });

    it('Google: thinking level or budget', () => {
        const level = createChatModel(gemini, { reasoning: 'xhigh' }) as ChatGoogle;
        expect(level).toBeInstanceOf(ChatGoogle);
        expect(level).toMatchObject({ model: 'gemini-test-a', apiKey: 'k' });
        expect(googleConfig(level)).toMatchObject({ thinkingConfig: { thinkingLevel: 'XHIGH' }, maxOutputTokens: 32_000 });
        // The library sends budgets only to `gemini-2.5*` ids and turns them into levels for others.
        const budget = { ...geminiBudget, id: 'gemini-2.5-test' };
        expect(googleConfig(createChatModel(budget, { reasoning: 'low' }))).toMatchObject({ thinkingConfig: { thinkingBudget: 2048 } });
        expect(googleConfig(createChatModel(budget, { reasoning: 'off' }))).toMatchObject({ thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 8192 });
    });

    it.each([null, undefined, 'stale'])('level %s sends no reasoning parameters and keeps the normal cap', (reasoning) => {
        const openai = createChatModel(gpt, { reasoning }) as ChatOpenAI;
        expect(openai.reasoning).toBeUndefined();
        expect(openai.maxTokens).toBe(8192);
        const anthropic = createChatModel(claude, { reasoning }) as ChatAnthropic;
        expect(anthropic.outputConfig).toBeUndefined();
        expect(anthropic.invocationParams({}).thinking).toBeUndefined();
        expect(googleConfig(createChatModel(gemini, { reasoning }))).toMatchObject({ thinkingConfig: undefined, maxOutputTokens: 8192 });
    });

    it('accepts a bare record, and an explicit maxTokens wins', () => {
        expect(createChatModel(bareRecord('openai', 'some-vlm'), { reasoning: 'low' })).toMatchObject({ model: 'some-vlm', maxTokens: 8192 });
        expect(createChatModel(gpt, { reasoning: 'low', maxTokens: 100 })).toMatchObject({ maxTokens: 100 });
    });
});
