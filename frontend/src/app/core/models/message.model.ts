/** Chat message JSON (A4 `messages`) and the SSE events of `POST /conversations/:id/messages` (A5). */

export type MessageRole = 'user' | 'assistant';
/** `partial` = the user stopped the stream; `error` = the model call failed. */
export type MessageStatus = 'complete' | 'partial' | 'error';

/**
 * A cited passage (`file`) or web page (`web`). `[n]` in the assistant text refers to `n`.
 * Messages from before web search have no `kind`: they are files.
 */
export interface Source {
    n: number;
    kind?: 'file' | 'web';
    /** Files only. */
    fileId?: string;
    /** Web pages only. */
    url?: string;
    /** File name or page title. */
    fileName: string;
    /** Place in the file, or the site of the page. */
    label: string;
    snippet: string;
}

/** A file sent with a question in an open chat. */
export interface Attachment {
    _id: string;
    name: string;
    mimeType: string;
    size: number;
}

export interface Message {
    _id: string;
    conversationId: string;
    role: MessageRole;
    content: string;
    model?: string;
    /** Reasoning level the answer was made with (assistant messages). */
    reasoning?: string;
    sources?: Source[];
    /** User messages of open chats. */
    attachments?: Attachment[];
    status: MessageStatus;
    createdAt: string;
    updatedAt: string;
}

/** `POST /api/conversations/:id/messages` body. */
export interface SendMessageRequest {
    content: string;
    model?: string;
    /** `null` = the model's default; a level the model does not offer is ignored by the server. */
    reasoning?: string | null;
    /** Open chat only. */
    webSearch?: boolean;
    /** Uploaded attachments that were not sent yet (open chat only). */
    attachmentIds?: string[];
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
