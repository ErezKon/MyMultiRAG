import type { Request, Response } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { currentUser } from '../auth/auth.middleware';
import { config } from '../config';
import { AgentModel } from '../db/models/agent.model';
import { MessageModel } from '../db/models/message.model';
import { createChatModel } from '../llm/llm-provider';
import { PROVIDER_LABELS, resolveModel, type ProviderId } from '../llm/model-registry';
import { createRagAgent, streamAnswer, type AgentEvent, type HistoryMessage } from '../rag/rag-agent';
import { selectSources, SourceCollector } from '../rag/sources';
import { buildSystemPrompt } from '../rag/system-prompt';
import { buildTools, describeToolCall, describeToolResult } from '../rag/tools';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { parseInput } from '../utils/validate';
import { getOwnConversation } from './conversations.service';
import { openSse, type SseStream } from './sse';

/**
 * `POST /conversations/:id/messages`: validate → save the user message → `start` → run the agent
 * (`token`/`tool` events) → `sources` → save the assistant message → `title` (first exchange) →
 * `done`. Client disconnect aborts the run and saves what was generated as `partial`; a failure
 * saves `error` and sends a safe `error` event.
 */
const log = getLogger('[chat]');

export const MessageBody = z
    .object({
        content: z.string().trim().min(1, 'is required').max(20_000),
        model: z.string().trim().min(1).max(200).optional(),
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
    const docs = await MessageModel.find({ conversationId, status: { $ne: 'error' }, content: { $nin: ['', null] } }, { role: 1, content: 1 })
        .sort({ createdAt: -1, _id: -1 })
        .limit(max)
        .lean();
    const merged: HistoryMessage[] = [];
    for (const d of docs.reverse()) {
        const prev = merged[merged.length - 1];
        if (prev && prev.role === d.role) prev.content += `\n\n${d.content}`;
        else merged.push({ role: d.role, content: d.content });
    }
    while (merged[0]?.role === 'assistant') merged.shift();
    return merged;
}

/** A message safe to show the user (never raw provider output, keys or stacks). */
export function safeErrorMessage(err: unknown, provider: ProviderId): string {
    const e = (err ?? {}) as { status?: number; name?: string; message?: string; lc_error_code?: string };
    const label = PROVIDER_LABELS[provider];
    const msg = String(e.message ?? '');
    if (e.lc_error_code === 'MODEL_AUTHENTICATION' || e.status === 401 || e.status === 403 || /api[_ ]?key/i.test(msg) && /invalid|not valid|incorrect|rejected/i.test(msg)) {
        return `The ${label} API key was rejected`;
    }
    if (e.status === 429 || e.lc_error_code === 'MODEL_RATE_LIMIT') return `The ${label} rate limit was reached; please try again shortly`;
    if (e.name === 'GraphRecursionError') return 'The agent needed too many steps and stopped; try a more specific question';
    if (/timeout|timed out/i.test(`${e.name} ${msg}`)) return `The ${label} request timed out; please try again`;
    return `The ${label} request failed; please try again`;
}

function toolEvent(e: Extract<AgentEvent, { type: 'tool' }>, fileNames: Map<string, string>) {
    const summary = e.status === 'start' ? describeToolCall(e.name, e.args, fileNames) : describeToolResult(e.result);
    return { id: e.id, name: e.name, status: e.status, summary };
}

/** Express handler for `POST /conversations/:id/messages`. */
export async function postMessage(req: Request, res: Response): Promise<void> {
    const user = currentUser(req);
    const body = parseInput(MessageBody, req.body);
    const conversation = await getOwnConversation(user.email, String(req.params.id));
    const resolved = resolveModel(body.model ?? conversation.model);
    const agent = await AgentModel.findById(conversation.agentId).lean();
    if (!agent) throw new AppError(404, 'AGENT_NOT_FOUND', 'The agent of this conversation no longer exists');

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
        const userMessage = await MessageModel.create({ conversationId, role: 'user', content: body.content, status: 'complete' });
        conversation.set('model', resolved.id);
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

        const collector = new SourceCollector();
        const fileNames = new Map(agent.files.map((f) => [f._id.toHexString(), f.originalName]));
        const stream = sse;
        try {
            const systemPrompt = await buildSystemPrompt(agent, collector);
            const ragAgent = createRagAgent({ model: createChatModel(resolved), tools: buildTools(agent._id.toHexString(), collector), systemPrompt });
            const text = await streamAnswer({
                agent: ragAgent,
                history,
                userText: body.content,
                signal: controller.signal,
                emit: (e) => {
                    if (e.type === 'token') {
                        partial += e.text;
                        stream.send('token', { text: e.text });
                    } else {
                        stream.send('tool', toolEvent(e, fileNames));
                    }
                },
            });
            partial = text;
            if (controller.signal.aborted) throw controller.signal.reason ?? new Error('aborted');
        } catch (err) {
            const aborted = controller.signal.aborted;
            await MessageModel.create({
                conversationId,
                role: 'assistant',
                content: partial,
                model: resolved.id,
                sources: selectSources(partial, collector.all()),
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

        const sources = selectSources(partial, collector.all());
        sse.send('sources', { sources });
        const assistant = await MessageModel.create({ conversationId, role: 'assistant', content: partial, model: resolved.id, sources, status: 'complete' });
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
