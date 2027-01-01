import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { createAgent } from 'langchain';
import { config } from '../config';
import type { MessageAttachment } from '../db/models/message.model';
import { contentToText } from '../llm/message-content';

/**
 * The agentic RAG loop: LangChain `createAgent` (model ⇄ tools) with the plain call only (no
 * middleware), streamed with `streamMode: ['messages', 'updates']`.
 *
 * Verified against `@langchain/langgraph` 1.8 `StreamOutputMap` (multi-mode, no subgraphs) and a
 * live probe: items are `['messages', [message, metadata]]` and `['updates', {<node>: update}]`,
 * nodes being `model_request` and `tools`. `messages` yields `AIMessageChunk`s while a model
 * streams; a model that does not stream yields the whole `AIMessage` once; tool results are
 * yielded there as `ToolMessage`s too.
 */

export type RagAgent = ReturnType<typeof createRagAgent>;

/** Build the agent for one chat turn. */
export function createRagAgent(params: { model: BaseChatModel; tools: StructuredToolInterface[]; systemPrompt: string }) {
    return createAgent({ model: params.model, tools: params.tools, systemPrompt: params.systemPrompt });
}

/** A prior chat message given to the model. */
export interface HistoryMessage {
    role: 'user' | 'assistant';
    content: string;
    /** Files sent with a user message (open chat only; the RAG agent ignores them). */
    attachments?: MessageAttachment[];
}

export type AgentEvent =
    | { type: 'token'; text: string }
    | { type: 'tool'; status: 'start'; id: string; name: string; args: Record<string, unknown> }
    | { type: 'tool'; status: 'end'; id: string; name: string; result: string };

export interface StreamAnswerParams {
    agent: Pick<RagAgent, 'stream'>;
    history: HistoryMessage[];
    userText: string;
    signal?: AbortSignal;
    emit: (event: AgentEvent) => void;
    /** LangGraph `recursionLimit`; default `2 * AGENT_MAX_STEPS + 1`. */
    recursionLimit?: number;
}

/** Separator inserted between text written before a tool call and text written after it. */
export const STEP_BREAK = '\n\n';

/**
 * Run the agent and forward its progress: text deltas as `token`, tool calls as `tool` start/end.
 * @returns the full answer text (exactly the concatenation of the emitted tokens)
 * @throws provider/graph errors, and an abort error when `signal` fires
 */
export async function streamAnswer(params: StreamAnswerParams): Promise<string> {
    const { agent, history, userText, signal, emit } = params;
    const messages: BaseMessage[] = [
        ...history.map((m) => (m.role === 'user' ? new HumanMessage(m.content) : new AIMessage(m.content))),
        new HumanMessage(userText),
    ];

    let answer = '';
    let toolRanSinceText = false;
    const streamedIds = new Set<string>();
    const startedTools = new Set<string>();
    const endedTools = new Set<string>();

    const pushText = (text: string) => {
        if (!text) return;
        if (toolRanSinceText && answer.trim()) {
            answer += STEP_BREAK;
            emit({ type: 'token', text: STEP_BREAK });
        }
        toolRanSinceText = false;
        answer += text;
        emit({ type: 'token', text });
    };

    const onMessage = (msg: unknown) => {
        if (AIMessageChunk.isInstance(msg)) {
            if (msg.id) streamedIds.add(msg.id);
            pushText(contentToText(msg.content));
        } else if (AIMessage.isInstance(msg)) {
            // Non-streaming model: the whole final message arrives once. Text that accompanies tool
            // calls is the model thinking aloud, not part of the answer.
            if (msg.id && streamedIds.has(msg.id)) return;
            if (!msg.tool_calls?.length) pushText(contentToText(msg.content));
        }
    };

    const onUpdate = (update: unknown) => {
        if (!update || typeof update !== 'object') return;
        for (const nodeUpdate of Object.values(update as Record<string, unknown>)) {
            const list = (nodeUpdate as { messages?: unknown } | null)?.messages;
            if (!Array.isArray(list)) continue;
            for (const m of list) {
                if (ToolMessage.isInstance(m)) {
                    if (endedTools.has(m.tool_call_id)) continue;
                    endedTools.add(m.tool_call_id);
                    emit({ type: 'tool', status: 'end', id: m.tool_call_id, name: m.name ?? '', result: contentToText(m.content) });
                } else if (AIMessage.isInstance(m)) {
                    for (const call of m.tool_calls ?? []) {
                        const id = call.id ?? `${call.name}-${startedTools.size}`;
                        if (startedTools.has(id)) continue;
                        startedTools.add(id);
                        toolRanSinceText = true;
                        emit({ type: 'tool', status: 'start', id, name: call.name, args: (call.args ?? {}) as Record<string, unknown> });
                    }
                }
            }
        }
    };

    const stream = await agent.stream(
        { messages },
        { streamMode: ['messages', 'updates'], recursionLimit: params.recursionLimit ?? 2 * config.AGENT_MAX_STEPS + 1, signal },
    );
    for await (const item of stream as AsyncIterable<unknown>) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [mode, payload] = item as [string, unknown];
        if (mode === 'messages' && Array.isArray(payload)) onMessage(payload[0]);
        else if (mode === 'updates') onUpdate(payload);
    }
    return answer;
}
