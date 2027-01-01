import type { BaseChatModel, BindToolsInput } from '@langchain/core/language_models/chat_models';
import { AIMessage, HumanMessage, SystemMessage, type AIMessageChunk, type BaseMessage, type MessageContent } from '@langchain/core/messages';
import { contentToText } from '../llm/message-content';
import { STEP_BREAK, type AgentEvent } from '../rag/rag-agent';

/** An earlier message: text, or content blocks when it has attachments. */
export interface PlainMessage {
    role: 'user' | 'assistant';
    content: MessageContent;
}

export interface PlainAnswerParams {
    model: BaseChatModel;
    systemPrompt: string;
    history: PlainMessage[];
    /** The user's message: text, or content blocks. */
    userContent: MessageContent;
    /** Tools the provider runs itself (e.g. web search); nothing here executes tool calls. */
    tools?: BindToolsInput[];
    signal?: AbortSignal;
    emit: (event: AgentEvent) => void;
}

/**
 * Whether a chunk reports a tool step run by the provider (e.g. a web search): content blocks from
 * Anthropic, `tool_outputs` from OpenAI. Gemini reports none.
 */
function hasProviderToolStep({ content, additional_kwargs }: AIMessageChunk): boolean {
    const outputs = additional_kwargs.tool_outputs;
    return (Array.isArray(outputs) && outputs.length > 0) || (Array.isArray(content) && content.some((b) => b.type === 'server_tool_use' || b.type === 'web_search_tool_result'));
}

/**
 * Stream one direct model answer (open chat): no agent loop, only `token` events. Text written before
 * and after a tool step of the provider is separated by a blank line.
 * @returns the full text (exactly the concatenation of the emitted tokens) and the merged final
 * message, `null` when the model sent nothing
 * @throws provider errors, and an abort error when `signal` fires
 */
export async function streamPlainAnswer(params: PlainAnswerParams): Promise<{ text: string; message: AIMessageChunk | null }> {
    const { model, systemPrompt, history, userContent, tools, signal, emit } = params;
    if (tools?.length && !model.bindTools) throw new Error('This model does not support tools');
    const runnable = tools?.length ? model.bindTools!(tools) : model;
    const messages: BaseMessage[] = [
        new SystemMessage(systemPrompt),
        ...history.map((m) => (m.role === 'user' ? new HumanMessage({ content: m.content }) : new AIMessage({ content: m.content }))),
        new HumanMessage({ content: userContent }),
    ];

    let answer = '';
    let message: AIMessageChunk | null = null;
    let toolRanSinceText = false;
    for await (const chunk of await runnable.stream(messages, { signal })) {
        signal?.throwIfAborted();
        message = message ? message.concat(chunk) : chunk;
        if (hasProviderToolStep(chunk)) toolRanSinceText = true;
        let text = contentToText(chunk.content);
        if (!text) continue;
        if (toolRanSinceText && answer.trim() && !answer.endsWith('\n')) text = STEP_BREAK + text;
        toolRanSinceText = false;
        answer += text;
        emit({ type: 'token', text });
    }
    signal?.throwIfAborted(); // some models end the stream quietly on abort
    return { text: answer, message };
}
