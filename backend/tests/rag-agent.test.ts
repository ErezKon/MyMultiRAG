import { AIMessage, AIMessageChunk, ToolMessage } from '@langchain/core/messages';
import { fakeModel } from '@langchain/core/testing';
import { tool } from 'langchain';
import { z } from 'zod';
import { createRagAgent, streamAnswer, type AgentEvent } from '../src/rag/rag-agent';

const searchTool = tool(async ({ query }) => `Found 1 passage(s) for "${query}":\n\n[1] a.txt — Document\nThe boiler was serviced in March.`, {
    name: 'search_documents',
    description: 'search',
    schema: z.object({ query: z.string() }),
});

const collect = () => {
    const events: AgentEvent[] = [];
    return { events, emit: (e: AgentEvent) => events.push(e) };
};

describe('streamAnswer with a real createAgent graph (non-streaming fake model)', () => {
    it('emits tool start/end, then the answer tokens; passes system prompt, history and user text', async () => {
        const model = fakeModel()
            .respondWithTools([{ name: 'search_documents', args: { query: 'boiler' }, id: 'call-1' }])
            .respond(new AIMessage('It was serviced in March [1].'));
        const agent = createRagAgent({ model, tools: [searchTool], systemPrompt: 'SYSTEM RULES' });
        const { events, emit } = collect();

        const text = await streamAnswer({
            agent,
            history: [
                { role: 'user', content: 'hi' },
                { role: 'assistant', content: 'hello' },
            ],
            userText: 'When was the boiler serviced?',
            emit,
        });

        expect(text).toBe('It was serviced in March [1].');
        expect(events).toEqual([
            { type: 'tool', status: 'start', id: 'call-1', name: 'search_documents', args: { query: 'boiler' } },
            expect.objectContaining({ type: 'tool', status: 'end', id: 'call-1', name: 'search_documents', result: expect.stringContaining('[1] a.txt — Document') }),
            { type: 'token', text: 'It was serviced in March [1].' },
        ]);
        const first = model.calls[0].messages.map((m) => [m.type, m.text]);
        expect(first).toEqual([
            ['system', 'SYSTEM RULES'],
            ['human', 'hi'],
            ['ai', 'hello'],
            ['human', 'When was the boiler serviced?'],
        ]);
        expect(model.callCount).toBe(2);
    });

    it('propagates model errors', async () => {
        const model = fakeModel().alwaysThrow(Object.assign(new Error('401 invalid x-api-key'), { status: 401 }));
        const agent = createRagAgent({ model, tools: [searchTool], systemPrompt: 's' });
        await expect(streamAnswer({ agent, history: [], userText: 'q', emit: () => undefined })).rejects.toMatchObject({ status: 401 });
    });

    it('stops when the signal is aborted', async () => {
        const model = fakeModel().respond(new AIMessage('never'));
        const agent = createRagAgent({ model, tools: [searchTool], systemPrompt: 's' });
        const controller = new AbortController();
        controller.abort();
        await expect(streamAnswer({ agent, history: [], userText: 'q', signal: controller.signal, emit: () => undefined })).rejects.toThrow();
    });
});

/** A stand-in agent whose stream yields the given multi-mode tuples. */
function scriptedAgent(items: unknown[]) {
    return {
        stream: (async (_input: unknown, opts: { streamMode: string[]; recursionLimit: number }) => {
            expect(opts.streamMode).toEqual(['messages', 'updates']);
            expect(opts.recursionLimit).toBe(25); // 2 * AGENT_MAX_STEPS(12) + 1
            return (async function* () {
                yield* items;
            })();
        }) as never,
    };
}

describe('streamAnswer with streamed chunks (content-block arrays, as Anthropic/Gemini send them)', () => {
    it('forwards text deltas from string and block-array chunks, separates pre-/post-tool text, ignores duplicates', async () => {
        const meta = { langgraph_node: 'model_request' };
        const toolCall = { name: 'search_documents', args: { query: 'פוליסה' }, id: 'tc1', type: 'tool_call' as const };
        const agent = scriptedAgent([
            ['messages', [new AIMessageChunk({ id: 'm1', content: [{ type: 'text', text: 'Let me check.' }] }), meta]],
            ['messages', [new AIMessageChunk({ id: 'm1', content: [{ type: 'tool_use', id: 'tc1', name: 'search_documents', input: '' }] }), meta]],
            ['updates', { model_request: { messages: [new AIMessage({ id: 'm1', content: 'Let me check.', tool_calls: [toolCall] })] } }],
            ['messages', [new ToolMessage({ content: '[1] x', tool_call_id: 'tc1', name: 'search_documents' }), { langgraph_node: 'tools' }]],
            ['updates', { tools: { messages: [new ToolMessage({ content: 'Found 1 passage(s) for "פוליסה":', tool_call_id: 'tc1', name: 'search_documents' })] } }],
            ['messages', [new AIMessageChunk({ id: 'm2', content: 'הפוליסה ' }), meta]],
            ['messages', [new AIMessageChunk({ id: 'm2', content: [{ type: 'text', text: 'בתוקף [1]' }] }), meta]],
            // The whole message is echoed by the graph after streaming: must not be emitted twice.
            ['messages', [new AIMessage({ id: 'm2', content: 'הפוליסה בתוקף [1]' }), meta]],
            ['updates', { model_request: { messages: [new AIMessage({ id: 'm2', content: 'הפוליסה בתוקף [1]' })] } }],
            ['unknown-mode', {}],
        ]);
        const { events, emit } = collect();

        const text = await streamAnswer({ agent, history: [], userText: 'q', emit });

        expect(text).toBe('Let me check.\n\nהפוליסה בתוקף [1]');
        expect(events).toEqual([
            { type: 'token', text: 'Let me check.' },
            { type: 'tool', status: 'start', id: 'tc1', name: 'search_documents', args: { query: 'פוליסה' } },
            { type: 'tool', status: 'end', id: 'tc1', name: 'search_documents', result: 'Found 1 passage(s) for "פוליסה":' },
            { type: 'token', text: '\n\n' },
            { type: 'token', text: 'הפוליסה ' },
            { type: 'token', text: 'בתוקף [1]' },
        ]);
        expect(events.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join('')).toBe(text);
    });
});
