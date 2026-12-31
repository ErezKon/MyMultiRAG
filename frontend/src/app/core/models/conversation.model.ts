/** Conversation JSON (A4 `conversations`), private to the signed-in user. */
import type { Message } from './message.model';

export interface Conversation {
    _id: string;
    userEmail: string;
    agentId: string;
    /** Snapshot of the agent name when the conversation was created. */
    agentName: string;
    model: string;
    title: string;
    lastMessageAt: string;
    createdAt: string;
    updatedAt: string;
}

/** One row of `GET /api/conversations` (newest first). `snippet` is set only when searching. */
export interface ConversationSummary {
    _id: string;
    agentId: string;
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
    agentId?: string;
    search?: string;
    /** Server default 50, max 200. */
    limit?: number;
}

export interface CreateConversationRequest {
    agentId: string;
    model: string;
}

export interface UpdateConversationRequest {
    title?: string;
    model?: string;
}
