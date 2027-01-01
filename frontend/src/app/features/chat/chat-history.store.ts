import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, type Observable, catchError, debounceTime, distinctUntilChanged, map, of, switchMap, tap } from 'rxjs';
import { ConversationsApi } from '../../core/api/conversations.api';
import type { Conversation, ConversationSummary } from '../../core/models';

/** How many conversations the history panel loads. */
export const HISTORY_LIMIT = 100;
/** Search box debounce (plan: 300 ms). */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * The history panel's list: search (debounced → `?search=`), the "only this agent" filter, and
 * local updates when a conversation is created, titled, answered, renamed or deleted.
 * Provided per chat page.
 */
@Injectable()
export class ChatHistoryStore {
    private readonly api = inject(ConversationsApi);

    readonly items = signal<ConversationSummary[]>([]);
    readonly loading = signal(false);
    readonly failed = signal(false);
    /** The search term the current list was loaded for. */
    readonly search = signal('');
    readonly onlyAgent = signal(false);
    /** Selected in the chat header, for the "only this agent" filter: an agent, `null` = open chat, `undefined` = not known yet. */
    readonly agentId = signal<string | null | undefined>(undefined);
    readonly searching = computed(() => this.search().length > 0);

    private readonly typed$ = new Subject<string>();
    private readonly reload$ = new Subject<void>();

    constructor() {
        this.typed$
            .pipe(debounceTime(SEARCH_DEBOUNCE_MS), map((t) => t.trim()), distinctUntilChanged(), takeUntilDestroyed())
            .subscribe((term) => {
                this.search.set(term);
                this.refresh();
            });
        this.reload$
            .pipe(
                tap(() => this.loading.set(true)),
                switchMap(() => this.fetch()),
                takeUntilDestroyed(),
            )
            .subscribe((items) => {
                this.loading.set(false);
                this.failed.set(items === null);
                if (items) this.items.set(items);
            });
    }

    /** Reload the list with the current search and filter. */
    refresh(): void {
        this.reload$.next();
    }

    /** Search box input (debounced). */
    typeSearch(term: string): void {
        this.typed$.next(term);
    }

    setOnlyAgent(only: boolean): void {
        if (only === this.onlyAgent()) return;
        this.onlyAgent.set(only);
        this.refresh();
    }

    setAgent(agentId: string | null | undefined): void {
        if (agentId === this.agentId()) return;
        this.agentId.set(agentId);
        if (this.onlyAgent()) this.refresh();
    }

    /** A new conversation: shown at the top (unless filtered out). */
    upsert(conversation: Conversation | ConversationSummary): void {
        if (this.searching() || (this.onlyAgent() && conversation.agentId !== this.agentId())) return;
        const { _id, agentId, agentName, model, title, lastMessageAt } = conversation;
        const row: ConversationSummary = { _id, agentId, agentName, model, title, lastMessageAt };
        this.items.update((list) => [row, ...list.filter((c) => c._id !== _id)]);
    }

    setTitle(id: string, title: string): void {
        this.items.update((list) => list.map((c) => (c._id === id ? { ...c, title } : c)));
    }

    /** An answer finished: the conversation moves to the top as the most recent. */
    touch(id: string): void {
        const lastMessageAt = new Date().toISOString();
        this.items.update((list) => {
            const row = list.find((c) => c._id === id);
            return row ? [{ ...row, lastMessageAt }, ...list.filter((c) => c._id !== id)] : list;
        });
    }

    rename(id: string, title: string): Observable<Conversation> {
        return this.api.update(id, { title }).pipe(tap((c) => this.setTitle(id, c.title)));
    }

    remove(id: string): Observable<void> {
        return this.api.delete(id).pipe(tap(() => this.items.update((list) => list.filter((c) => c._id !== id))));
    }

    private fetch(): Observable<ConversationSummary[] | null> {
        const selected = this.onlyAgent() ? this.agentId() : undefined;
        const agentId = selected === null ? 'none' : selected;
        return this.api
            .list({ search: this.search() || undefined, agentId, limit: HISTORY_LIMIT })
            .pipe(catchError(() => of(null)));
    }
}
