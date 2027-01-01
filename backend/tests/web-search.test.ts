import { AIMessage, type AIMessageChunk } from '@langchain/core/messages';
import { config } from '../src/config';
import { extractWebSources, toMessageSources, webSearchTool } from '../src/llm/web-search';
import anthropicAnswer from './fixtures/web-anthropic.json';
import googleAnswer from './fixtures/web-google.json';
import openaiAnswer from './fixtures/web-openai.json';

/** The fixtures are trimmed copies of real merged answers. */
const extract = (message: unknown) => extractWebSources(message as AIMessageChunk);
const urls = (message: unknown) => extract(message).map((s) => s.url);
const text = (...citations: object[]) => ({ type: 'text', text: 'x', citations });
const results = (...pages: string[]) => ({ type: 'web_search_tool_result', content: pages.map((url) => ({ type: 'web_search_result', url, title: url })) });

describe('webSearchTool', () => {
    it('is the built-in tool of each provider', () => {
        expect(webSearchTool('openai')).toMatchObject({ type: 'web_search' });
        expect(webSearchTool('anthropic')).toMatchObject({ type: 'web_search_20250305', name: 'web_search', max_uses: config.WEB_SEARCH_MAX_USES });
        expect(webSearchTool('google')).toEqual({ googleSearch: {} });
    });
});

describe('extractWebSources', () => {
    it('OpenAI: reads the annotations of the text', () => {
        expect(extract(openaiAnswer)).toEqual([{ url: 'https://nodejs.org/en/download?utm_source=openai', title: 'Node.js — Download Node.js®', snippet: '' }]);
        const raw = { content: [{ type: 'text', text: 'x', annotations: [{ type: 'url_citation', url: 'https://a.test/', title: 'A' }] }] };
        expect(urls(raw)).toEqual(['https://a.test/']);
    });

    it('Anthropic: cited pages first (with the quote), then the other results, at most 10', () => {
        const sources = extract(anthropicAnswer);
        expect(sources).toHaveLength(10);
        expect(sources.slice(0, 4).map((s) => s.url)).toEqual([
            'https://thestacksentinel.com/nodejs/releases/',
            'https://en.wikipedia.org/wiki/Node.js',
            'https://www.what-version.com/latest-version/nodejs/',
            'https://tecadmin.net/software/nodejs/',
        ]);
        expect(sources[0]).toMatchObject({ title: 'Latest Node.js Version: 26.15.1 LTS and All Release Dates', snippet: expect.stringContaining('26.15.1') });
        expect(sources[3].snippet).toBe('');
        expect(new Set(sources.map((s) => s.url)).size).toBe(10);
    });

    it('Gemini: reads the grounding chunks', () => {
        const sources = extract(googleAnswer);
        expect(sources.map((s) => s.title)).toEqual(['github.com', 'wikipedia.org', 'nodejs.org', 'versioncat.com']);
        expect(sources.every((s) => s.url.startsWith('https://vertexaisearch.cloud.google.com/'))).toBe(true);
    });

    it('keeps each URL once and a page cited after more than 10 results', () => {
        const many = Array.from({ length: 12 }, (_, i) => `https://r${i}.test/`);
        const cited = { url: 'https://cited.test/', title: 'C', cited_text: 'quote' };
        const got = urls({ content: [results(...many), results(many[0]), text(cited, cited), text({ url: many[1], title: 'again' })] });
        expect(got).toEqual(['https://cited.test/', many[1], many[0], ...many.slice(2, 9)]);
    });

    it('skips failed searches and anything that is not a web link', () => {
        const failed = { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } };
        expect(urls({ content: [failed, text({ title: 'no url' }, { url: 'javascript:alert(1)' }, { url: 'https://' })] })).toEqual([]);
    });

    it('is empty without citations', () => {
        expect(extract(new AIMessage('Plain.'))).toEqual([]);
        expect(extract(new AIMessage({ content: [{ type: 'text', text: 'Plain.' }] }))).toEqual([]);
        expect(extract(null)).toEqual([]);
    });
});

describe('toMessageSources', () => {
    it('numbers the pages and falls back to the host name without a title', () => {
        expect(toMessageSources([{ url: 'https://a.test/x', title: 'A page', snippet: ' some\n\nquote ' }, { url: 'https://b.test/', title: ' ', snippet: '' }])).toEqual([
            { n: 1, kind: 'web', url: 'https://a.test/x', fileName: 'A page', label: 'a.test', snippet: 'some quote' },
            { n: 2, kind: 'web', url: 'https://b.test/', fileName: 'b.test', label: 'b.test', snippet: '' },
        ]);
    });

    it('labels Gemini’s redirect links with the real site', () => {
        expect(toMessageSources(extract(googleAnswer))[2]).toMatchObject({ n: 3, fileName: 'nodejs.org', label: 'nodejs.org' });
    });
});
