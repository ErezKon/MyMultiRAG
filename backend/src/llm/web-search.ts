import { tools as anthropicTools } from '@langchain/anthropic';
import type { BindToolsInput } from '@langchain/core/language_models/chat_models';
import type { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { tools as openaiTools } from '@langchain/openai';
import { config } from '../config';
import type { MessageSource } from '../db/models/message.model';
import { makeSnippet } from '../rag/sources';
import type { ProviderId } from './model-registry';

/**
 * The providers' built-in web search (open chat only): the tool to bind, and the pages found in the
 * answer. The provider runs the searches itself; no tool call ever reaches this backend.
 */

/** A web page behind an answer. */
export interface WebSource {
    url: string;
    title: string;
    snippet: string;
}

const MAX_WEB_SOURCES = 10;

/** Gemini links to pages only through redirects on this host; the title is then the site's domain. */
const GOOGLE_REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

/** The web-search tool to bind for a provider. */
export function webSearchTool(provider: ProviderId): BindToolsInput {
    switch (provider) {
        case 'openai':
            return openaiTools.webSearch();
        case 'anthropic':
            return anthropicTools.webSearch_20250305({ maxUses: config.WEB_SEARCH_MAX_USES });
        case 'google':
            return { googleSearch: {} };
    }
}

type Dict = Record<string, unknown>;

const dicts = (value: unknown): Dict[] => (Array.isArray(value) ? value.filter((v): v is Dict => !!v && typeof v === 'object') : []);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Only web links: the URL becomes a link in the UI. */
const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url) && URL.canParse(url);

/**
 * The web pages of a final (merged) answer, unique by URL, at most 10: the cited ones in order of
 * appearance, then pages that were found but not cited (only Anthropic reports those). Reads
 * OpenAI text `annotations`, Anthropic text `citations` and `web_search_tool_result` blocks, and
 * Gemini `groundingMetadata`.
 */
export function extractWebSources(message: Pick<AIMessage | AIMessageChunk, 'content' | 'response_metadata'> | null): WebSource[] {
    if (!message) return [];
    const cited: WebSource[] = [];
    const found: WebSource[] = [];
    for (const block of dicts(message.content)) {
        if (block.type === 'text') {
            for (const a of [...dicts(block.annotations), ...dicts(block.citations)]) {
                cited.push({ url: str(a.url), title: str(a.title), snippet: str(a.cited_text) });
            }
        } else if (block.type === 'web_search_tool_result') {
            // `content` is an error object instead of a list when the search failed.
            for (const r of dicts(block.content)) found.push({ url: str(r.url), title: str(r.title), snippet: '' });
        }
    }
    const grounding = (message.response_metadata as Dict | undefined)?.groundingMetadata as Dict | undefined;
    for (const { web } of dicts(grounding?.groundingChunks)) {
        const page = (web ?? {}) as Dict;
        cited.push({ url: str(page.uri), title: str(page.title), snippet: '' });
    }

    const byUrl = new Map<string, WebSource>();
    for (const source of [...cited, ...found]) {
        if (isWebUrl(source.url) && !byUrl.has(source.url)) byUrl.set(source.url, source);
    }
    return [...byUrl.values()].slice(0, MAX_WEB_SOURCES);
}

/** The stored and sent shape of web sources, numbered from 1. */
export function toMessageSources(sources: WebSource[]): MessageSource[] {
    return sources.map(({ url, title, snippet }, i) => {
        const { hostname } = new URL(url);
        const name = title.trim() || hostname;
        return { n: i + 1, kind: 'web', url, fileName: name, label: hostname === GOOGLE_REDIRECT_HOST ? name : hostname, snippet: makeSnippet(snippet) };
    });
}
