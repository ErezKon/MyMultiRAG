/** Chat message JSON (A4 `messages`) and the SSE events of `POST /conversations/:id/messages` (A5). */

export type MessageRole = 'user' | 'assistant';
/** `partial` = the user stopped the stream; `error` = the model call failed. */
export type MessageStatus = 'complete' | 'partial' | 'error';

/** A cited passage. `[n]` in the assistant text refers to `n`. */
export interface Source {
    n: number;
    fileId: string;
    fileName: string;
    label: string;
    snippet: string;
}

export interface Message {
    _id: string;
    conversationId: string;
    role: MessageRole;
    content: string;
    model?: string;
    sources?: Source[];
    status: MessageStatus;
    createdAt: string;
    updatedAt: string;
}

/** `POST /api/conversations/:id/messages` body. */
export interface SendMessageRequest {
    content: string;
    model?: string;
}

/** One parsed SSE event of the chat stream (A5 + Phase 4 notes). */
export type ChatEvent =
    | { type: 'start'; data: { userMessageId: string } }
    | { type: 'token'; data: { text: string } }
    | { type: 'tool'; data: { id: string; name: string; status: 'start' | 'end'; summary: string } }
    | { type: 'sources'; data: { sources: Source[] } }
    | { type: 'title'; data: { title: string } }
    | { type: 'done'; data: { messageId: string } }
    | { type: 'error'; data: { message: string } };
