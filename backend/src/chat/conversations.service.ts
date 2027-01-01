import { Types } from 'mongoose';
import { z } from 'zod';
import { getAgent } from '../agents/agents.service';
import { ConversationModel, type Conversation } from '../db/models/conversation.model';
import { MessageModel, type Message } from '../db/models/message.model';
import { resolveModel } from '../llm/model-registry';
import { escapeRegex } from '../rag/retriever';
import { AppError } from '../utils/errors';
import { assertObjectId, isObjectIdString } from '../utils/object-id';
import { assertOpenChat, removeConversationAttachments } from './attachments.service';

/**
 * Conversations CRUD and search. Every query is filtered by the caller's email: another user's
 * conversation is indistinguishable from a missing one (404).
 */

/** `agentId` value of the list query that selects the open chats. */
const OPEN_CHATS = 'none';

export const ListQuery = z.object({
    agentId: z
        .string()
        .refine((v) => v === OPEN_CHATS || isObjectIdString(v), `must be a valid id or "${OPEN_CHATS}"`)
        .optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** A reasoning level, or `null` for the model's default. A level the model does not offer is ignored when a message is sent. */
export const ReasoningLevel = z.string().trim().max(20).nullable().optional();

export const CreateBody = z
    .object({
        /** Omitted or `null` = open chat. */
        agentId: z.string().refine(isObjectIdString, 'must be a valid id').nullable().optional(),
        model: z.string().trim().min(1).max(200),
        reasoning: ReasoningLevel,
        /** `true` is refused with an agent. */
        webSearch: z.boolean().optional(),
    })
    .strict();

export const UpdateBody = z
    .object({
        title: z.string().trim().min(1).max(200),
        model: z.string().trim().min(1).max(200),
        reasoning: ReasoningLevel,
        webSearch: z.boolean(),
    })
    .partial()
    .strict()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one of title, model, reasoning, webSearch');

export interface ConversationSummary {
    _id: Types.ObjectId;
    agentId: Types.ObjectId | null;
    agentName: string;
    model: string;
    title: string;
    lastMessageAt: Date;
    snippet?: string;
}

const notFound = () => new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
const SUMMARY_FIELDS = { agentId: 1, agentName: 1, model: 1, title: 1, lastMessageAt: 1 } as const;
const SNIPPET_CHARS = 120;

/** ~120 characters of `text` around the first match of `re`, whitespace-collapsed. */
export function snippetAround(text: string, re: RegExp, width = SNIPPET_CHARS): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    const hit = flat.search(re);
    if (hit < 0) return flat.slice(0, width);
    const start = Math.max(0, hit - Math.floor(width / 3));
    const end = Math.min(flat.length, start + width);
    return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

/**
 * The caller's conversations, newest first. With `search`: case-insensitive escaped-regex match on
 * the title and on message content (not Mongo `$text`, which misses Hebrew partial words).
 */
export async function listConversations(email: string, query: z.infer<typeof ListQuery>): Promise<ConversationSummary[]> {
    const base: Record<string, unknown> = { userEmail: email };
    if (query.agentId) base.agentId = query.agentId === OPEN_CHATS ? null : new Types.ObjectId(query.agentId);
    const term = query.search?.trim();
    if (!term) {
        return ConversationModel.find(base, SUMMARY_FIELDS).sort({ lastMessageAt: -1 }).limit(query.limit).lean();
    }

    const re = new RegExp(escapeRegex(term), 'i');
    const ownIds = await ConversationModel.find(base).distinct('_id');
    const hits = await MessageModel.aggregate<{ _id: Types.ObjectId; content: string }>([
        { $match: { conversationId: { $in: ownIds }, content: { $regex: re } } },
        { $sort: { createdAt: 1 } },
        { $group: { _id: '$conversationId', content: { $first: '$content' } } },
    ]);
    const snippetBy = new Map(hits.map((h) => [h._id.toHexString(), snippetAround(h.content, re)]));
    const found = await ConversationModel.find(
        { ...base, $or: [{ title: { $regex: re } }, { _id: { $in: hits.map((h) => h._id) } }] },
        SUMMARY_FIELDS,
    )
        .sort({ lastMessageAt: -1 })
        .limit(query.limit)
        .lean();
    return found.map((c) => {
        const snippet = snippetBy.get(c._id.toHexString());
        return snippet ? { ...c, snippet } : c;
    });
}

/** Load one of the caller's conversations. @throws 400 `INVALID_ID`, 404 `CONVERSATION_NOT_FOUND` */
export async function getOwnConversation(email: string, id: string) {
    const conversation = await ConversationModel.findOne({ _id: assertObjectId(id, 'conversation id'), userEmail: email });
    if (!conversation) throw notFound();
    return conversation;
}

/** Create a conversation with an available model and one of the caller's agents, or without an agent (open chat). */
export async function createConversation(email: string, input: z.infer<typeof CreateBody>) {
    if (input.webSearch) assertOpenChat(input, 'Web search is');
    const model = resolveModel(input.model);
    const agent = input.agentId ? await getAgent(email, input.agentId) : null;
    return ConversationModel.create({
        userEmail: email,
        agentId: agent?._id ?? null,
        agentName: agent?.name ?? '',
        model: model.id,
        reasoning: input.reasoning ?? null,
        webSearch: input.webSearch ?? false,
        title: 'New chat',
        lastMessageAt: new Date(),
    });
}

/** A conversation with its messages (oldest first). */
export async function getConversationWithMessages(email: string, id: string): Promise<{ conversation: Conversation; messages: Message[] }> {
    const conversation = await getOwnConversation(email, id);
    const messages = await MessageModel.find({ conversationId: conversation._id }, { __v: 0 }).sort({ createdAt: 1, _id: 1 }).lean();
    return { conversation: conversation.toJSON() as Conversation, messages };
}

/** Rename, switch model (it must be available), set the reasoning level and/or turn web search on or off. */
export async function updateConversation(email: string, id: string, input: z.infer<typeof UpdateBody>) {
    const conversation = await getOwnConversation(email, id);
    if (input.webSearch) assertOpenChat(conversation, 'Web search is');
    if (input.model !== undefined) conversation.set('model', resolveModel(input.model).id);
    if (input.reasoning !== undefined) conversation.reasoning = input.reasoning;
    if (input.webSearch !== undefined) conversation.webSearch = input.webSearch;
    if (input.title !== undefined) conversation.title = input.title;
    return conversation.save();
}

/** Delete a conversation with its messages and attachments. */
export async function deleteConversation(email: string, id: string): Promise<void> {
    const conversation = await getOwnConversation(email, id);
    await removeConversationAttachments(conversation._id);
    await MessageModel.deleteMany({ conversationId: conversation._id });
    await ConversationModel.deleteOne({ _id: conversation._id });
}
