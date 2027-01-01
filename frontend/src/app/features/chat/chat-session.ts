import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, type OnDestroy, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { ConversationsApi } from '../../core/api/conversations.api';
import { quietErrors } from '../../core/api/http-context';
import { errorMessage } from '../../core/auth/auth.interceptor';
import type { Attachment, ChatEvent, Conversation, Message, MessageRole, MessageStatus, Source } from '../../core/models';
import { ChatStreamError, ChatStreamService } from './chat-stream.service';

/** A message as shown in the conversation view; `streaming` exists only on the client. */
export interface ChatMessageView {
    /** Stable key for `@for` (the server id once known, else a client id). */
    key: string;
    id?: string;
    role: MessageRole;
    content: string;
    status: MessageStatus | 'streaming';
    model?: string;
    /** Reasoning level of the answer, when one was chosen. */
    reasoning?: string;
    sources: Source[];
    /** Files of a question that the server has stored with it. */
    attachments?: Attachment[];
    /** Files of a question that did not reach the server yet. */
    files?: File[];
    /** Why the answer failed (inline, next to the retry button). */
    error?: string;
    /** Set on a failed answer of this session: the question to send again on *Retry*. */
    retryText?: string;
    /** Files to send again on *Retry*; unset once the server has the question, because they are in its history then. */
    retryFiles?: UnsentFiles;
}

/** Files of a question the server did not accept yet: still to upload, or uploaded and waiting for their message. */
interface UnsentFiles {
    files: File[];
    uploaded: Attachment[];
}

/** How a question is answered, besides the model. */
export interface SendOptions {
    /** `null` = the model's default. */
    reasoning: string | null;
    /** Open chat only; ignored in an agent chat. */
    webSearch: boolean;
    /** Open chat only: uploaded before the question is sent. */
    files: File[];
}

/** One question on its way to the server. */
interface Turn {
    answerKey: string;
    content: string;
    agentId: string | null;
    model: string;
    reasoning: string | null;
    webSearch: boolean;
    unsent: UnsentFiles;
    /** The server has saved the question (`start` event). */
    started: boolean;
}

export type SessionState = 'blank' | 'loading' | 'ready' | 'not-found' | 'error';

/** Callbacks the page uses to keep the URL and the history panel in sync. */
export interface SessionHooks {
    /** A blank chat's first message created this conversation. */
    created?: (conversation: Conversation) => void;
    /** The server titled the conversation (first exchange). */
    title?: (conversationId: string, title: string) => void;
    /** An answer finished (complete, error or stopped). */
    finished?: (conversationId: string) => void;
}

let nextKey = 0;
const clientKey = (): string => `local-${++nextKey}`;

/** Converts a stored message for the view; failed answers without text get a generic reason. */
export function toView(message: Message): ChatMessageView {
    return {
        key: message._id,
        id: message._id,
        role: message.role,
        content: message.content,
        status: message.status,
        model: message.model,
        reasoning: message.reasoning,
        sources: message.sources ?? [],
        attachments: message.attachments,
        error: message.status === 'error' ? 'The answer could not be generated.' : undefined,
    };
}

/**
 * State of the open conversation: its messages, the running stream and its tool status line.
 * Provided per chat page. A blank chat creates the conversation (`POST /conversations`) on the
 * first message, uploads the files of the question, then streams; `stop()` aborts the fetch (the server keeps the text as `partial`).
 */
@Injectable()
export class ChatSession implements OnDestroy {
    private readonly api = inject(ConversationsApi);
    private readonly streams = inject(ChatStreamService);

    readonly conversation = signal<Conversation | null>(null);
    readonly messages = signal<ChatMessageView[]>([]);
    readonly state = signal<SessionState>('blank');
    readonly streaming = signal(false);
    /** Latest tool activity ("Searching documents: …", "Uploading…") while the answer is being prepared. */
    readonly toolStatus = signal<string | null>(null);

    hooks: SessionHooks = {};

    private run: Subscription | null = null;
    private loading: Subscription | null = null;
    private activeKey: string | null = null;

    /** Back to an empty, unsaved chat (stops a running answer). */
    reset(): void {
        this.stop();
        this.loading?.unsubscribe();
        this.conversation.set(null);
        this.messages.set([]);
        this.state.set('blank');
    }

    /** Open a stored conversation; a no-op when it is already the open one. */
    load(id: string): void {
        if (this.conversation()?._id === id) return;
        this.reset();
        this.state.set('loading');
        this.loading = this.api.get(id, { context: quietErrors(400, 404) }).subscribe({
            next: ({ conversation, messages }) => {
                this.conversation.set(conversation);
                this.messages.set(messages.map(toView));
                this.state.set('ready');
            },
            error: (err: unknown) => {
                const missing = err instanceof HttpErrorResponse && (err.status === 404 || err.status === 400);
                this.state.set(missing ? 'not-found' : 'error');
            },
        });
    }

    /** Send a question; creates the conversation first in a blank chat (`agentId: null` = open chat). */
    send(text: string, agentId: string | null, model: string, { files, ...options }: SendOptions): void {
        this.ask(text, agentId, model, options, { files, uploaded: [] });
    }

    private ask(text: string, agentId: string | null, model: string, options: Omit<SendOptions, 'files'>, unsent: UnsentFiles): void {
        const content = text.trim();
        if (!content || this.streaming()) return;
        const open = this.conversation();
        const turn: Turn = { ...options, answerKey: clientKey(), content, agentId: open ? open.agentId : agentId, model, unsent, started: false };
        const { files } = unsent;
        this.messages.update((list) => [
            ...list,
            { key: clientKey(), role: 'user', content, status: 'complete', sources: [], ...(files.length ? { files } : {}) },
            {
                key: turn.answerKey,
                role: 'assistant',
                content: '',
                status: 'streaming',
                model,
                reasoning: options.reasoning ?? undefined,
                sources: [],
            },
        ]);
        this.state.set('ready');
        this.streaming.set(true);
        this.activeKey = turn.answerKey;

        // One parent subscription for "create, upload (if needed) + stream", so stop() cancels any step.
        const run = new Subscription();
        this.run = run;
        if (open) {
            this.uploadAndStream(open._id, turn, run);
            return;
        }
        const body = { agentId, model, reasoning: options.reasoning, ...webSearchField(turn) };
        run.add(
            this.api.create(body, { context: quietErrors(400, 404, 409) }).subscribe({
                next: (conversation) => {
                    this.conversation.set(conversation);
                    this.hooks.created?.(conversation);
                    this.uploadAndStream(conversation._id, turn, run);
                },
                error: (err: unknown) => this.fail(turn, err),
            }),
        );
    }

    /** Stop the running answer; the text so far stays, marked as partial. */
    stop(): void {
        if (!this.run) return;
        this.run.unsubscribe();
        this.run = null;
        const key = this.activeKey;
        if (key) this.patch(key, (m) => (m.status === 'streaming' ? { ...m, status: 'partial' } : m));
        this.finish();
    }

    /**
     * Send the question of a failed answer again. The failed pair is removed from the view, unless the
     * server has the question with attachments: those stay visible, and are in the history it answers from.
     */
    retry(key: string, agentId: string | null, model: string, options: Omit<SendOptions, 'files'>): void {
        const list = this.messages();
        const index = list.findIndex((m) => m.key === key);
        const failed = list[index];
        if (!failed?.retryText || this.streaming()) return;
        const question = list[index - 1]?.role === 'user' ? list[index - 1] : null;
        if (question?.attachments?.length) {
            this.patch(key, (m) => ({ ...m, retryText: undefined }));
        } else {
            this.messages.set([...list.slice(0, question ? index - 1 : index), ...list.slice(index + 1)]);
        }
        this.ask(failed.retryText, agentId, model, options, failed.retryFiles ?? { files: [], uploaded: [] });
    }

    ngOnDestroy(): void {
        this.run?.unsubscribe();
        this.loading?.unsubscribe();
    }

    /** Upload the files that are not on the server yet, then stream the answer. */
    private uploadAndStream(conversationId: string, turn: Turn, run: Subscription): void {
        const { files, uploaded } = turn.unsent;
        if (!files.length || uploaded.length) {
            run.add(this.startStream(conversationId, turn));
            return;
        }
        this.toolStatus.set(files.length === 1 ? 'Uploading the file…' : `Uploading ${files.length} files…`);
        run.add(
            this.api.uploadAttachments(conversationId, files, { context: quietErrors(0, 400, 404, 413, 415, 502, 503, 504) }).subscribe({
                next: (attachments) => {
                    this.toolStatus.set(null);
                    turn.unsent = { files, uploaded: attachments };
                    run.add(this.startStream(conversationId, turn));
                },
                error: (err: unknown) => this.fail(turn, err),
            }),
        );
    }

    private startStream(conversationId: string, turn: Turn): Subscription {
        const { content, model, reasoning, unsent } = turn;
        const attachmentIds = unsent.uploaded.map((a) => a._id);
        const body = { content, model, reasoning, ...webSearchField(turn), ...(attachmentIds.length ? { attachmentIds } : {}) };
        return this.streams.stream(conversationId, body).subscribe({
            next: (event) => this.apply(event, turn, conversationId),
            error: (err: unknown) => {
                // An earlier try did reach the server, although its reply was lost: the files are in the history.
                if (err instanceof ChatStreamError && err.code === 'INVALID_ATTACHMENT') turn.unsent = { files: [], uploaded: [] };
                this.fail(turn, err);
            },
            complete: () => {
                const unfinished = this.messages().some((m) => m.key === turn.answerKey && m.status === 'streaming');
                if (unfinished) this.markFailed(turn, 'The connection closed before the answer was complete.');
                this.finish();
            },
        });
    }

    private apply(event: ChatEvent, turn: Turn, conversationId: string): void {
        const key = turn.answerKey;
        switch (event.type) {
            case 'start':
                turn.started = true;
                this.patchUserBefore(key, event.data.userMessageId, turn.unsent.uploaded);
                break;
            case 'token':
                this.toolStatus.set(null);
                this.patch(key, (m) => ({ ...m, content: m.content + event.data.text }));
                break;
            case 'tool':
                this.toolStatus.set(event.data.summary || (event.data.status === 'start' ? 'Working…' : null));
                break;
            case 'sources':
                this.patch(key, (m) => ({ ...m, sources: event.data.sources }));
                break;
            case 'title':
                this.conversation.update((c) => (c && c._id === conversationId ? { ...c, title: event.data.title } : c));
                this.hooks.title?.(conversationId, event.data.title);
                break;
            case 'done':
                this.patch(key, (m) => ({ ...m, id: event.data.messageId, status: 'complete' }));
                break;
            case 'error':
                this.markFailed(turn, event.data.message);
                break;
        }
    }

    private fail(turn: Turn, err: unknown): void {
        this.markFailed(turn, describe(err));
        this.finish();
    }

    private markFailed({ answerKey, content, unsent, started }: Turn, error: string): void {
        const retryFiles = !started && unsent.files.length ? unsent : undefined;
        this.patch(answerKey, (m) => ({ ...m, status: 'error', error, retryText: content, retryFiles }));
    }

    private finish(): void {
        const id = this.conversation()?._id;
        const wasStreaming = this.streaming();
        this.run = null;
        this.activeKey = null;
        this.streaming.set(false);
        this.toolStatus.set(null);
        if (id && wasStreaming) this.hooks.finished?.(id);
    }

    private patch(key: string, change: (m: ChatMessageView) => ChatMessageView): void {
        this.messages.update((list) => list.map((m) => (m.key === key ? change(m) : m)));
    }

    /** The server saved the user message right before the answer: give it its id and stored attachments. */
    private patchUserBefore(answerKey: string, id: string, attachments: Attachment[]): void {
        this.messages.update((list) => {
            const index = list.findIndex((m) => m.key === answerKey);
            const user = list[index - 1];
            if (!user || user.role !== 'user') return list;
            const copy = [...list];
            copy[index - 1] = { ...user, id, files: undefined, attachments: attachments.length ? attachments : undefined };
            return copy;
        });
    }
}

/** The web-search setting for a request body: the server refuses it in an agent chat. */
function webSearchField({ agentId, webSearch }: Turn): { webSearch?: boolean } {
    return agentId === null ? { webSearch } : {};
}

function describe(err: unknown): string {
    if (err instanceof ChatStreamError) return err.message;
    if (err instanceof HttpErrorResponse) return errorMessage(err);
    return 'Something went wrong. Please try again.';
}
