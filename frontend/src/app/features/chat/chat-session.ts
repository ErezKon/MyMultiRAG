import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, type OnDestroy, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { ConversationsApi } from '../../core/api/conversations.api';
import { quietErrors } from '../../core/api/http-context';
import { errorMessage } from '../../core/auth/auth.interceptor';
import type { ChatEvent, Conversation, Message, MessageRole, MessageStatus, Source } from '../../core/models';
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
    sources: Source[];
    /** Why the answer failed (inline, next to the retry button). */
    error?: string;
    /** Set on a failed answer of this session: the question to send again on *Retry*. */
    retryText?: string;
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
        sources: message.sources ?? [],
        error: message.status === 'error' ? 'The answer could not be generated.' : undefined,
    };
}

/**
 * State of the open conversation: its messages, the running stream and its tool status line.
 * Provided per chat page. A blank chat creates the conversation (`POST /conversations`) on the
 * first message, then streams; `stop()` aborts the fetch (the server keeps the text as `partial`).
 */
@Injectable()
export class ChatSession implements OnDestroy {
    private readonly api = inject(ConversationsApi);
    private readonly streams = inject(ChatStreamService);

    readonly conversation = signal<Conversation | null>(null);
    readonly messages = signal<ChatMessageView[]>([]);
    readonly state = signal<SessionState>('blank');
    readonly streaming = signal(false);
    /** Latest tool activity ("Searching documents: …") while the answer is being prepared. */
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

    /** Send a question; creates the conversation first in a blank chat. */
    send(text: string, agentId: string, model: string): void {
        const content = text.trim();
        if (!content || this.streaming()) return;
        const answerKey = clientKey();
        this.messages.update((list) => [
            ...list,
            { key: clientKey(), role: 'user', content, status: 'complete', sources: [] },
            { key: answerKey, role: 'assistant', content: '', status: 'streaming', model, sources: [] },
        ]);
        this.state.set('ready');
        this.streaming.set(true);
        this.activeKey = answerKey;

        // One parent subscription for "create (if needed) + stream", so stop() cancels either step.
        const run = new Subscription();
        this.run = run;
        const open = this.conversation();
        if (open) {
            run.add(this.startStream(open._id, content, model, answerKey));
            return;
        }
        run.add(
            this.api.create({ agentId, model }, { context: quietErrors(400, 404, 409) }).subscribe({
                next: (conversation) => {
                    this.conversation.set(conversation);
                    this.hooks.created?.(conversation);
                    run.add(this.startStream(conversation._id, content, model, answerKey));
                },
                error: (err: unknown) => this.fail(answerKey, describe(err), content),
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

    /** Send the question of a failed answer again (the failed pair is removed from the view). */
    retry(key: string, agentId: string, model: string): void {
        const list = this.messages();
        const index = list.findIndex((m) => m.key === key);
        const failed = list[index];
        if (!failed?.retryText || this.streaming()) return;
        const start = index > 0 && list[index - 1].role === 'user' ? index - 1 : index;
        this.messages.set([...list.slice(0, start), ...list.slice(index + 1)]);
        this.send(failed.retryText, agentId, model);
    }

    ngOnDestroy(): void {
        this.run?.unsubscribe();
        this.loading?.unsubscribe();
    }

    private startStream(conversationId: string, content: string, model: string, key: string): Subscription {
        return this.streams.stream(conversationId, { content, model }).subscribe({
            next: (event) => this.apply(event, key, content, conversationId),
            error: (err: unknown) => this.fail(key, describe(err), content),
            complete: () => {
                this.patch(key, (m) =>
                    m.status === 'streaming'
                        ? { ...m, status: 'error', error: 'The connection closed before the answer was complete.', retryText: content }
                        : m,
                );
                this.finish();
            },
        });
    }

    private apply(event: ChatEvent, key: string, content: string, conversationId: string): void {
        switch (event.type) {
            case 'start':
                this.patchUserBefore(key, event.data.userMessageId);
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
                this.patch(key, (m) => ({ ...m, status: 'error', error: event.data.message, retryText: content }));
                break;
        }
    }

    private fail(key: string, message: string, content: string): void {
        this.patch(key, (m) => ({ ...m, status: 'error', error: message, retryText: content }));
        this.finish();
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

    /** Give the user message right before the answer its server id. */
    private patchUserBefore(answerKey: string, id: string): void {
        this.messages.update((list) => {
            const index = list.findIndex((m) => m.key === answerKey);
            const user = list[index - 1];
            if (!user || user.role !== 'user') return list;
            const copy = [...list];
            copy[index - 1] = { ...user, id };
            return copy;
        });
    }
}

function describe(err: unknown): string {
    if (err instanceof ChatStreamError) return err.message;
    if (err instanceof HttpErrorResponse) return errorMessage(err);
    return 'Something went wrong. Please try again.';
}
