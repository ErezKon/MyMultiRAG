import { config } from '../src/config';
import { fetchCatalog } from '../src/llm/catalog/models-dev';
import { fetchProviderList } from '../src/llm/catalog/provider-lists';
import { getJson, HttpStatusError } from '../src/utils/http-json';
import sample from './fixtures/models-dev.sample.json';

const KEY = 'secret-key-123';
let fetchMock: jest.SpyInstance;

/** Answer the next calls with these JSON bodies, in order. */
function respond(...bodies: unknown[]): void {
    for (const body of bodies) fetchMock.mockResolvedValueOnce(Response.json(body));
}
const urls = (): string[] => fetchMock.mock.calls.map(([url]) => String(url));
const headers = (call = 0) => fetchMock.mock.calls[call][1].headers;
const errorOf = (p: Promise<unknown>): Promise<Error> => p.then(() => { throw new Error('expected a rejection'); }, (e: Error) => e);

beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'));
    config.OPENAI_API_KEY = config.ANTHROPIC_API_KEY = config.GOOGLE_API_KEY = KEY;
});
afterEach(() => {
    config.OPENAI_API_KEY = config.ANTHROPIC_API_KEY = config.GOOGLE_API_KEY = undefined;
    config.OPENAI_BASE_URL = config.ANTHROPIC_BASE_URL = undefined;
});

describe('fetchProviderList', () => {
    it('OpenAI: bearer header; a gateway base URL is honoured', async () => {
        respond({ data: [{ id: 'gpt-test-a', object: 'model' }] }, { data: [] });
        expect(await fetchProviderList('openai')).toEqual([{ id: 'gpt-test-a' }]);
        expect(headers()).toEqual({ Authorization: `Bearer ${KEY}` });
        config.OPENAI_BASE_URL = 'https://gateway.test/v1/';
        await fetchProviderList('openai');
        expect(urls()).toEqual(['https://api.openai.com/v1/models', 'https://gateway.test/v1/models']);
    });

    it('Anthropic: headers, after_id pagination and field mapping', async () => {
        const capabilities = { effort: { supported: true, low: { supported: true } } };
        respond(
            { data: [{ id: 'claude-test-1', display_name: 'One', max_input_tokens: 1000, max_tokens: 100, lifecycle: 'active', capabilities }], has_more: true, last_id: 'claude-test-1' },
            { data: [{ id: 'claude-test-2', max_input_tokens: null }], has_more: false, last_id: 'claude-test-2' },
        );
        const models = await fetchProviderList('anthropic');
        expect(models[0]).toEqual({ id: 'claude-test-1', displayName: 'One', contextWindow: 1000, maxOutputTokens: 100, lifecycle: 'active', capabilities });
        expect(models[1]).toEqual({ id: 'claude-test-2' });
        expect(headers(1)).toEqual({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' });
        expect(urls()).toEqual([
            'https://api.anthropic.com/v1/models?limit=1000',
            'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-test-1',
        ]);
    });

    it('Gemini: key only in a header, pageToken pagination, generateContent models only', async () => {
        respond(
            { models: [{ name: 'models/gemini-test-a', displayName: 'A', inputTokenLimit: 10, outputTokenLimit: 5, supportedGenerationMethods: ['generateContent', 'countTokens'] }], nextPageToken: 'p 2' },
            { models: [{ name: 'models/embed', supportedGenerationMethods: ['embedContent'] }, { name: 'models/none' }, { name: 'models/gemini-test-b', supportedGenerationMethods: ['generateContent'] }] },
        );
        expect(await fetchProviderList('google')).toEqual([
            { id: 'gemini-test-a', displayName: 'A', contextWindow: 10, maxOutputTokens: 5 },
            { id: 'gemini-test-b' },
        ]);
        expect(headers()).toEqual({ 'x-goog-api-key': KEY });
        expect(new URL(urls()[1]).searchParams.get('pageToken')).toBe('p 2');
        expect(urls().join()).not.toContain(KEY);
    });

    it.each(['openai', 'anthropic', 'google'] as const)('%s: an HTTP error is thrown with its status and without the key or query', async (provider) => {
        fetchMock.mockResolvedValue(new Response(`bad key ${KEY}`, { status: 401 }));
        const err = await errorOf(fetchProviderList(provider));
        expect(err).toBeInstanceOf(HttpStatusError);
        expect((err as HttpStatusError).status).toBe(401);
        expect(err.message).toMatch(/HTTP 401$/);
        expect(err.message).not.toMatch(/secret|\?/);
    });

    it('fails on an unexpected body and without a key', async () => {
        respond({ hello: 1 });
        await expect(fetchProviderList('openai')).rejects.toThrow('Unexpected openai model list format');
        config.OPENAI_API_KEY = undefined;
        await expect(fetchProviderList('openai')).rejects.toThrow('No API key for openai');
    });
});

describe('getJson', () => {
    it('reports timeouts, network errors and invalid JSON without details of the request', async () => {
        const get = () => errorOf(getJson('https://api.test/x?key=secret', { timeoutMs: 1000 }));
        fetchMock.mockRejectedValueOnce(new DOMException('t', 'TimeoutError'));
        expect((await get()).message).toBe('GET https://api.test/x: timed out');
        fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }));
        expect((await get()).message).toBe('GET https://api.test/x: ENOTFOUND');
        fetchMock.mockResolvedValueOnce(new Response('<html>'));
        expect((await get()).message).toBe('GET https://api.test/x: response is not valid JSON');
    });
});

describe('fetchCatalog', () => {
    it('keeps only our providers and tolerates new fields', async () => {
        respond(sample);
        const catalog = await fetchCatalog();
        expect(Object.keys(catalog)).toEqual(['openai', 'anthropic', 'google']);
        expect(catalog.openai['gpt-test-a']).toMatchObject({ id: 'gpt-test-a', tool_call: true, cost: { input: 2, output: 10 } });
        expect(urls()).toEqual(['https://models.dev/api.json']);
    });

    it('skips an unreadable entry, but fails when a provider is missing or empty', async () => {
        const entry = { id: 'ok' };
        const good = { openai: { models: { ok: entry, bad: { id: 7 } } }, anthropic: { models: { ok: entry } }, google: { models: { ok: entry } } };
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        respond(good, { ...good, google: { models: {} } }, null);
        expect(Object.keys((await fetchCatalog()).openai)).toEqual(['ok']);
        await expect(fetchCatalog()).rejects.toThrow('no usable "google" models');
        await expect(fetchCatalog()).rejects.toThrow('no usable "openai" models');
    });
});
