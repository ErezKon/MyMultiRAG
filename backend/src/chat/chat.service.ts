import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { MessageContent } from '@langchain/core/messages';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { currentUser } from '../auth/auth.middleware';
import { config } from '../config';
import { AgentModel } from '../db/models/agent.model';
import { MessageModel, type MessageAttachment, type MessageSource } from '../db/models/message.model';
import { createChatModel } from '../llm/llm-provider';
import { PROVIDER_LABELS, resolveModel, type ModelRecord, type ProviderId } from '../llm/model-registry';
import { effectiveLevel } from '../llm/reasoning';
import { extractWebSources, toMessageSources, webSearchTool } from '../llm/web-search';
import { createRagAgent, streamAnswer, type AgentEvent, type HistoryMessage } from '../rag/rag-agent';
import { selectSources, SourceCollector } from '../rag/sources';
import { buildSystemPrompt, type PromptAgent } from '../rag/system-prompt';
import { buildTools, describeToolCall, describeToolResult } from '../rag/tools';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { parseInput } from '../utils/validate';
import { isObjectIdString } from '../utils/object-id';
import { assertOpenChat, claimAttachments, historyBudget, toContentBlocks, type ByteBudget } from './attachments.service';
import { getOwnConversation, ReasoningLevel } from './conversations.service';
import { buildOpenChatPrompt } from './open-chat';
import { streamPlainAnswer, type PlainMessage } from './plain-stream';
import { openSse, type SseStream } from './sse';

/**
 * `POST /conversations/:id/messages`: validate → save the user message → `start` → run the RAG
 * agent, or the model alone in an open chat (`token`/`tool` events) → `sources` → save the assistant message → `title` (first exchange) →
 * `done`. Client disconnect aborts the run and saves what was generated as `partial`; a failure
 * saves `error` and sends a safe `error` event.
 */
const log = getLogger('[chat]');

export const MessageBody = z
    .object({
        content: z.string().trim().min(1, 'is required').max(20_000),
        model: z.string().trim().min(1).max(200).optional(),
        /** Omitted = the conversation's level; `null` = the model's default. */
        reasoning: ReasoningLevel,
        /** Omitted = the conversation's setting. `true` is refused in an agent chat; a model without web search ignores it. */
        webSearch: z.boolean().optional(),
        /** Uploaded, not yet sent attachments (open chat only). */
        attachmentIds: z.array(z.string().refine(isObjectIdString, 'must be a valid id')).max(config.CHAT_ATTACHMENTS_MAX_FILES).default([]),
    })
    .strict();

const TITLE_CHARS = 60;

/** Title from the first user message: whitespace-collapsed, first 60 characters. */
export function makeTitle(text: string): string {
    return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, TITLE_CHARS).join('').trim() || 'New chat';
}

/** Conversations with a run in progress (one run per conversation at a time). */
const running = new Set<string>();

/**
 * The last `CHAT_HISTORY_MAX_MESSAGES` usable messages (non-empty, not `error`), oldest first,
 * starting with a user message and with consecutive same-role messages merged.
 */
export async function loadHistory(conversationId: Types.ObjectId, max = config.CHAT_HISTORY_MAX_MESSAGES): Promise<HistoryMessage[]> {
    if (max <= 0) return [];
    const docs = await MessageModel.find({ conversationId, status: { $ne: 'error' }, content: { $nin: ['', null] } }, { role: 1, content: 1, attachments: 1 })
        .sort({ createdAt: -1, _id: -1 })
        .limit(max)
        .lean();
    const merged: HistoryMessage[] = [];
    for (const d of docs.reverse()) {
        const prev = merged[merged.length - 1];
        const files = d.attachments ?? [];
        if (prev && prev.role === d.role) {
            prev.content += `\n\n${d.content}`;
            if (files.length) prev.attachments = [...(prev.attachments ?? []), ...files];
        } else {
            merged.push({ role: d.role, content: d.content, ...(files.length ? { attachments: files } : {}) });
        }
    }
    while (merged[0]?.role === 'assistant') merged.shift();
    return merged;
}

/** A message safe to show the user (never raw provider output, keys or stacks). */
export function safeErrorMessage(err: unknown, provider: ProviderId): string {
    const e = (err ?? {}) as { status?: number; statusCode?: number; name?: string; message?: string; lc_error_code?: string };
    const status = e.status ?? e.statusCode; // ChatGoogle errors have `statusCode`
    const label = PROVIDER_LABELS[provider];
    const msg = String(e.message ?? '');
    if (e.lc_error_code === 'MODEL_AUTHENTICATION' || status === 401 || status === 403 || /api[_ ]?key/i.test(msg) && /invalid|not valid|incorrect|rejected/i.test(msg)) {
        return `The ${label} API key was rejected`;
    }
    if (status === 429 || e.lc_error_code === 'MODEL_RATE_LIMIT') return `The ${label} rate limit was reached; please try again shortly`;
    if (status === 400 && /web[ _-]?search|google[ _]?search|search (as )?(a )?tool|search grounding/i.test(msg)) return 'This model cannot use web search; turn it off or pick another model';
    if (status === 400) return `The ${label} request was rejected; try another model or reasoning level`;
    if (e.name === 'GraphRecursionError') return 'The agent needed too many steps and stopped; try a more specific question';
    if (/timeout|timed out/i.test(`${e.name} ${msg}`)) return `The ${label} request timed out; please try again`;
    return `The ${label} request failed; please try again`;
}

function toolEvent(e: Extract<AgentEvent, { type: 'tool' }>, fileNames: Map<string, string>) {
    const summary = e.status === 'start' ? describeToolCall(e.name, e.args, fileNames) : describeToolResult(e.result);
    return { id: e.id, name: e.name, status: e.status, summary };
}

/** What both kinds of turn need to run the model. */
interface Turn {
    model: BaseChatModel;
    history: HistoryMessage[];
    userText: string;
    signal: AbortSignal;
    emit: (event: AgentEvent) => void;
}

/** Agent chat: the RAG agent with its retrieval tools. @returns the answer text */
async function runAgentTurn({ model, ...turn }: Turn, agent: PromptAgent, collector: SourceCollector): Promise<string> {
    const systemPrompt = await buildSystemPrompt(agent, collector);
    const ragAgent = createRagAgent({ model, tools: buildTools(agent._id.toHexString(), collector), systemPrompt });
    return streamAnswer({ agent: ragAgent, ...turn });
}

/** What an open turn needs on top: attachments and web search. */
interface OpenTurnOptions {
    conversationId: Types.ObjectId;
    record: ModelRecord;
    /** Attachments of the new message. */
    attachments: MessageAttachment[];
    webSearch: boolean;
}

/** Open chat: the model alone, with the attachments of the new and the earlier messages, and the provider's web search if on. */
async function runOpenTurn({ userText, history, ...turn }: Turn, { conversationId, record, attachments, webSearch }: OpenTurnOptions): Promise<{ text: string; sources: MessageSource[] }> {
    const withFiles = async (text: string, files: MessageAttachment[] | undefined, budget: ByteBudget): Promise<MessageContent> =>
        files?.length ? [{ type: 'text', text }, ...(await toContentBlocks(conversationId, files, record, budget))] : text;

    // Newest first, so that the budget goes to the latest files.
    const budget = historyBudget();
    const earlier: PlainMessage[] = [];
    for (const m of [...history].reverse()) earlier.unshift({ role: m.role, content: await withFiles(m.content, m.attachments, budget) });
    const userContent = await withFiles(userText, attachments, { remaining: Infinity });

    const systemPrompt = buildOpenChatPrompt({ webSearch, today: new Date().toISOString().slice(0, 10) });
    const tools = webSearch ? [webSearchTool(record.provider)] : undefined;
    const { text, message } = await streamPlainAnswer({ ...turn, systemPrompt, history: earlier, userContent, tools });
    return { text, sources: webSearch ? toMessageSources(extractWebSources(message)) : [] };
}

/** Express handler for `POST /conversations/:id/messages`. */
export async function postMessage(req: Request, res: Response): Promise<void> {
    const user = currentUser(req);
    const body = parseInput(MessageBody, req.body);
    const conversation = await getOwnConversation(user.email, String(req.params.id));
    if (body.attachmentIds.length) assertOpenChat(conversation);
    if (body.webSearch) assertOpenChat(conversation, 'Web search is');
    const resolved = resolveModel(body.model ?? conversation.model);
    const level = effectiveLevel(resolved, body.reasoning === undefined ? conversation.reasoning : body.reasoning);
    const webSearch = !conversation.agentId && (body.webSearch ?? conversation.webSearch) && resolved.webSearch;
    const agent = conversation.agentId && (await AgentModel.findOne({ _id: conversation.agentId, ownerEmail: user.email }).lean());
    if (conversation.agentId && !agent) throw new AppError(404, 'AGENT_NOT_FOUND', 'The agent of this conversation no longer exists');

    const conversationId = conversation._id;
    const key = conversationId.toHexString();
    if (running.has(key)) throw new AppError(409, 'CONVERSATION_BUSY', 'An answer is still being generated in this conversation');
    running.add(key);

    let sse: SseStream | null = null;
    let partial = '';
    const controller = new AbortController();
    let finished = false;
    try {
        const isFirst = !(await MessageModel.exists({ conversationId }));
        const history = await loadHistory(conversationId);
        const messageId = new Types.ObjectId();
        const attachments = await claimAttachments(user.email, conversationId, body.attachmentIds, messageId, resolved);
        const userMessage = await MessageModel.create({
            _id: messageId,
            conversationId,
            role: 'user',
            content: body.content,
            ...(attachments.length ? { attachments } : {}),
            status: 'complete',
        });
        conversation.set('model', resolved.id);
        conversation.reasoning = level;
        conversation.webSearch = webSearch;
        conversation.lastMessageAt = new Date();
        if (isFirst) conversation.title = makeTitle(body.content);
        await conversation.save();

        // Node ≥16 fires `req` 'close' as soon as the body is read; the response's 'close' before
        // it finished is the reliable "client went away" signal.
        res.on('close', () => {
            if (!finished) controller.abort();
        });
        sse = openSse(res);
        sse.send('start', { userMessageId: userMessage._id });
        // The provider searches on its own and reports no steps, so there is no matching `end`.
        if (webSearch) sse.send('tool', { id: 'web', name: 'web_search', status: 'start', summary: 'Searching the web…' });

        const collector = agent ? new SourceCollector() : null; // an open chat has no documents to cite
        let webSources: MessageSource[] = [];
        const citedSources = (): MessageSource[] => (collector ? selectSources(partial, collector.all()) : webSources);
        const answeredBy = { model: resolved.id, ...(level ? { reasoning: level } : {}) };
        const fileNames = new Map(agent?.files.map((f) => [f._id.toHexString(), f.originalName]));
        const stream = sse;
        const emit = (e: AgentEvent) => {
            if (e.type === 'token') {
                partial += e.text;
                stream.send('token', { text: e.text });
            } else {
                stream.send('tool', toolEvent(e, fileNames));
            }
        };
        try {
            const turn: Turn = { model: createChatModel(resolved, { reasoning: level }), history, userText: body.content, signal: controller.signal, emit };
            if (agent && collector) {
                partial = await runAgentTurn(turn, agent, collector);
            } else {
                const answer = await runOpenTurn(turn, { conversationId, record: resolved, attachments, webSearch });
                partial = answer.text;
                webSources = answer.sources;
            }
            if (controller.signal.aborted) throw controller.signal.reason ?? new Error('aborted');
        } catch (err) {
            const aborted = controller.signal.aborted;
            await MessageModel.create({
                conversationId,
                role: 'assistant',
                content: partial,
                ...answeredBy,
                sources: citedSources(),
                status: aborted ? 'partial' : 'error',
            });
            await conversation.updateOne({ lastMessageAt: new Date() });
            if (aborted) {
                log.info(`conversation ${key}: client disconnected, saved ${partial.length} chars as partial`);
            } else {
                log.error(`conversation ${key}: ${resolved.provider}/${resolved.id} failed`, err);
                if (isFirst) stream.send('title', { title: conversation.title });
                stream.send('error', { message: safeErrorMessage(err, resolved.provider) });
            }
            return;
        }

        const sources = citedSources();
        sse.send('sources', { sources });
        const assistant = await MessageModel.create({ conversationId, role: 'assistant', content: partial, ...answeredBy, sources, status: 'complete' });
        await conversation.updateOne({ lastMessageAt: new Date() });
        if (isFirst) sse.send('title', { title: conversation.title });
        sse.send('done', { messageId: assistant._id });
    } catch (err) {
        // Failure outside the model run (e.g. a DB error). Before the stream opened → JSON error.
        if (!sse) throw err;
        log.error(`conversation ${key}: chat failed`, err);
        sse.send('error', { message: 'Something went wrong while answering; please try again' });
    } finally {
        finished = true;
        running.delete(key);
        sse?.close();
    }
}
