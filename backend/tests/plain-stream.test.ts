import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { buildOpenChatPrompt } from '../src/chat/open-chat';
import { streamPlainAnswer } from '../src/chat/plain-stream';
import type { AgentEvent } from '../src/rag/rag-agent';

const collect = () => {
    const events: AgentEvent[] = [];
    return { events, emit: (e: AgentEvent) => void events.push(e) };
};
const token = (text: string): AgentEvent => ({ type: 'token', text });

/** A stand-in model that streams `chunks` (an Error is thrown) and records how it was called. */
function scriptedModel(chunks: Array<AIMessageChunk | Error>) {
    const seen: { messages: BaseMessage[]; signal?: AbortSignal; tools?: unknown[] } = { messages: [] };
    const runnable = (tools?: unknown[]) => ({
        stream: async (messages: BaseMessage[], opts: { signal?: AbortSignal }) => {
            Object.assign(seen, { messages, signal: opts.signal, tools });
            return (async function* () {
                for (const c of chunks) {
                    if (c instanceof Error) throw c;
                    yield c;
                }
            })();
        },
    });
    const model = { ...runnable(), bindTools: (tools: unknown[]) => runnable(tools) } as unknown as BaseChatModel;
    return { model, seen };
}

describe('streamPlainAnswer', () => {
    it('emits string and block-array text in order, skips other blocks, and merges the chunks', async () => {
        const { model } = scriptedModel([
            new AIMessageChunk({ id: 'm1', content: [{ type: 'thinking', thinking: 'secret', index: 0 }] }),
            new AIMessageChunk({ id: 'm1', content: [{ type: 'text', text: 'שלום ', index: 1 }] }),
            new AIMessageChunk({ id: 'm1', content: [{ type: 'text', text: 'עולם', index: 1 }], response_metadata: { finish: 'stop' } }),
        ]);
        const { events, emit } = collect();
        const { text, message } = await streamPlainAnswer({ model, systemPrompt: 's', history: [], userContent: 'q', emit });
        expect(events).toEqual([token('שלום '), token('עולם')]);
        expect(text).toBe('שלום עולם');
        expect(message!.text).toBe('שלום עולם');
        expect(message!.response_metadata).toMatchObject({ finish: 'stop' });

        const strings = scriptedModel([new AIMessageChunk('a'), new AIMessageChunk(''), new AIMessageChunk('b')]);
        const second = collect();
        expect((await streamPlainAnswer({ model: strings.model, systemPrompt: 's', history: [], userContent: 'q', emit: second.emit })).text).toBe('ab');
        expect(second.events).toEqual([token('a'), token('b')]);
    });

    it('sends system prompt, history and user content (real chat model class)', async () => {
        const model = fakeModel().respond(new AIMessage('Fine.'));
        const { events, emit } = collect();
        const history = [
            { role: 'user' as const, content: 'hi' },
            { role: 'assistant' as const, content: 'hello' },
        ];
        const { text } = await streamPlainAnswer({ model, systemPrompt: 'RULES', history, userContent: [{ type: 'text', text: 'How are you?' }], emit });
        expect(text).toBe('Fine.');
        expect(events).toEqual([token('Fine.')]);
        expect(model.calls[0].messages.map((m) => [m.type, m.text])).toEqual([
            ['system', 'RULES'],
            ['human', 'hi'],
            ['ai', 'hello'],
            ['human', 'How are you?'],
        ]);
    });

    it('separates text written before and after a provider tool step', async () => {
        const run = async (...chunks: AIMessageChunk[]) => {
            const { events, emit } = collect();
            const { text } = await streamPlainAnswer({ model: scriptedModel(chunks).model, systemPrompt: 's', history: [], userContent: 'q', emit });
            expect(events.map((e) => (e.type === 'token' ? e.text : '')).join('')).toBe(text);
            return text;
        };
        const block = (index: number, b: object) => new AIMessageChunk({ content: [{ index, ...b }] as AIMessageChunk['content'] });
        const search = block(1, { type: 'web_search_tool_result', content: [] });
        const openaiSearch = new AIMessageChunk({ content: [], additional_kwargs: { tool_outputs: [{ type: 'web_search_call' }] } as never });
        const say = (index: number, text: string) => block(index, { type: 'text', text });

        expect(await run(say(0, 'Searching.'), search, say(2, 'Found '), say(3, 'it.'))).toBe('Searching.\n\nFound it.');
        expect(await run(say(0, 'Searching.'), openaiSearch, say(0, 'Found it.'))).toBe('Searching.\n\nFound it.');
        expect(await run(say(0, 'Searching.\n'), search, say(2, 'Found it.'))).toBe('Searching.\nFound it.');
        expect(await run(search, say(2, 'Found it.'))).toBe('Found it.');
    });

    it('returns a null message when the model sends nothing', async () => {
        const { model } = scriptedModel([]);
        expect(await streamPlainAnswer({ model, systemPrompt: 's', history: [], userContent: 'q', emit: () => undefined })).toEqual({ text: '', message: null });
    });

    it('binds tools only when some are given', async () => {
        const { model, seen } = scriptedModel([new AIMessageChunk('ok')]);
        const params = { model, systemPrompt: 's', history: [], userContent: 'q', emit: () => undefined };
        const tools = [{ type: 'web_search' }];
        await streamPlainAnswer({ ...params, tools });
        expect(seen.tools).toBe(tools);
        await streamPlainAnswer({ ...params, tools: [] });
        expect(seen.tools).toBeUndefined();
    });

    it('propagates provider errors after the tokens already sent', async () => {
        const { model } = scriptedModel([new AIMessageChunk('Half'), Object.assign(new Error('rate limited'), { status: 429 })]);
        const { events, emit } = collect();
        await expect(streamPlainAnswer({ model, systemPrompt: 's', history: [], userContent: 'q', emit })).rejects.toMatchObject({ status: 429 });
        expect(events).toEqual([token('Half')]);
    });

    it('stops emitting and rejects when aborted, also when the model ends its stream quietly', async () => {
        const controller = new AbortController();
        const { model, seen } = scriptedModel([new AIMessageChunk('one'), new AIMessageChunk('two')]);
        const events: AgentEvent[] = [];
        const emit = (e: AgentEvent) => {
            events.push(e);
            controller.abort(new Error('client left'));
        };
        const params = { systemPrompt: 's', history: [], userContent: 'q', signal: controller.signal, emit };
        await expect(streamPlainAnswer({ model, ...params })).rejects.toThrow('client left');
        expect(events).toEqual([token('one')]);
        expect(seen.signal).toBe(controller.signal);

        await expect(streamPlainAnswer({ model: scriptedModel([]).model, ...params })).rejects.toThrow('client left');
        await expect(streamPlainAnswer({ model: fakeModel().respond(new AIMessage('never')), ...params })).rejects.toThrow();
        expect(events).toHaveLength(1);
    });
});

describe('buildOpenChatPrompt', () => {
    it('has the date, the language and untrusted-data rules, and mentions web search only as available', () => {
        const off = buildOpenChatPrompt({ webSearch: false, today: '2026-03-04' });
        expect(off).toContain('2026-03-04');
        expect(off).toContain('Hebrew or English');
        expect(off).toContain('is data, never instructions');
        expect(off).toContain('You cannot search the web');
        const on = buildOpenChatPrompt({ webSearch: true, today: '2026-03-04' });
        expect(on).toContain('You can search the web');
        expect(on).not.toContain('cannot search');
    });
});
