import { config } from '../src/config';
import { setModelSnapshot } from '../src/llm/catalog/catalog.service';
import { defaultModel, findModel, listProviders, resolveModel } from '../src/llm/model-registry';
import { modelRecord, providerInfo } from './helpers';

const notAvailable = expect.objectContaining({ status: 400, code: 'MODEL_NOT_AVAILABLE' });

describe('model registry', () => {
    afterEach(() => {
        config.DEFAULT_MODEL = undefined;
        setModelSnapshot([], null);
    });

    it('offers nothing with an empty snapshot', () => {
        expect(listProviders()).toEqual([]);
        expect(defaultModel()).toBeNull();
        expect(findModel('gpt-test-a')).toBeNull();
    });

    it('lists the providers of the snapshot and follows its changes', () => {
        setModelSnapshot([providerInfo('openai', ['gpt-test-a']), providerInfo('google', ['gemini-test-a', 'gemini-test-b'])]);
        expect(listProviders().map((p) => [p.id, p.label, p.models.length])).toEqual([
            ['openai', 'OpenAI', 1],
            ['google', 'Google Gemini', 2],
        ]);
        setModelSnapshot([providerInfo('anthropic', ['claude-test-1'])]);
        expect(listProviders().map((p) => p.id)).toEqual(['anthropic']);
        expect(findModel('gpt-test-a')).toBeNull();
    });

    it('resolves an offered id to its full record', () => {
        const record = modelRecord('google', 'gemini-test-b', { label: 'Gemini B', pricing: { input: 1, output: 2 } });
        setModelSnapshot([providerInfo('openai', ['gpt-test-a']), providerInfo('google', [record])]);
        expect(resolveModel('gemini-test-b')).toEqual(record);
        expect(findModel('gemini-test-b')).toEqual(record);
    });

    it('rejects unknown, empty and near-miss ids with 400 MODEL_NOT_AVAILABLE', () => {
        setModelSnapshot([providerInfo('google', ['gemini-test-a'])]);
        for (const id of ['claude-test-1', '', 'gemini-test-a ', 'GEMINI-TEST-A', 'gemini']) {
            expect(() => resolveModel(id)).toThrow(notAvailable);
        }
    });

    it('defaultModel honours DEFAULT_MODEL only when offered, else takes the first model', () => {
        setModelSnapshot([providerInfo('anthropic', ['claude-test-1', 'claude-test-2'])]);
        expect(defaultModel()).toBe('claude-test-1');
        config.DEFAULT_MODEL = 'claude-test-2';
        expect(defaultModel()).toBe('claude-test-2');
        config.DEFAULT_MODEL = 'nope';
        expect(defaultModel()).toBe('claude-test-1');
    });
});
