/** Conversation JSON (A4 `conversations`), private to the signed-in user. */
import type { Message } from './message.model';

export interface Conversation {
    _id: string;
    userEmail: string;
    /** `null` = open chat (no agent, no documents). */
    agentId: string | null;
    /** Snapshot of the agent name when the conversation was created; empty for an open chat. */
    agentName: string;
    model: string;
    /** Chosen reasoning level; `null` = the model's default. */
    reasoning: string | null;
    /** The provider's web search (open chat only). */
    webSearch: boolean;
    title: string;
    lastMessageAt: string;
    createdAt: string;
    updatedAt: string;
}

/** One row of `GET /api/conversations` (newest first). `snippet` is set only when searching. */
export interface ConversationSummary {
    _id: string;
    agentId: string | null;
    agentName: string;
    model: string;
    title: string;
    lastMessageAt: string;
    snippet?: string;
}

/** `GET /api/conversations/:id`: messages are oldest first. */
export interface ConversationDetail {
    conversation: Conversation;
    messages: Message[];
}

export interface ConversationListQuery {
    /** An agent's id, or `none` for the open chats. */
    agentId?: string;
    search?: string;
    /** Server default 50, max 200. */
    limit?: number;
}

export interface CreateConversationRequest {
    /** `null` = open chat. */
    agentId: string | null;
    model: string;
    reasoning?: string | null;
    /** Open chat only. */
    webSearch?: boolean;
}

export interface UpdateConversationRequest {
    title?: string;
    model?: string;
    reasoning?: string | null;
    webSearch?: boolean;
}
