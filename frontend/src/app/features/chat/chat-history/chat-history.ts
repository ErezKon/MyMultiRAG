import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import type { ConversationSummary } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { confirm } from '../../../shared/confirm-dialog/confirm-dialog';
import { ChatHistoryStore } from '../chat-history.store';
import { groupConversations, relativeTime } from '../history-grouping';
import { renameConversation } from '../rename-dialog/rename-dialog';

/** Relative times ("5 min ago") are refreshed this often. */
const CLOCK_MS = 60_000;

/**
 * History panel: search box (debounced → `?search=`), optional "only this agent" filter, and the
 * conversations grouped Today / Yesterday / Previous 7 days / Older. Each row shows the title,
 * agent (or "Open chat") and relative time (plus the match snippet when searching) and has Rename / Delete.
 */
@Component({
    selector: 'app-chat-history',
    imports: [
        RouterLink,
        MatButtonModule,
        MatCheckboxModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        MatMenuModule,
        MatProgressBarModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './chat-history.html',
    styleUrl: './chat-history.scss',
})
export class ChatHistory {
    protected readonly store = inject(ChatHistoryStore);
    private readonly dialog = inject(MatDialog);
    private readonly notify = inject(NotifyService);

    /** The open conversation (highlighted). */
    readonly activeId = input<string | null>(null);

    /** A row was opened (the page closes the narrow-screen drawer). */
    readonly opened = output<void>();
    /** A conversation was deleted. */
    readonly deleted = output<string>();

    protected readonly term = signal('');
    private readonly now = signal(new Date());
    protected readonly groups = computed(() => groupConversations(this.store.items(), this.now()));

    constructor() {
        const timer = setInterval(() => this.now.set(new Date()), CLOCK_MS);
        inject(DestroyRef).onDestroy(() => clearInterval(timer));
    }

    protected when(item: ConversationSummary): string {
        return relativeTime(item.lastMessageAt, this.now());
    }

    protected onSearch(value: string): void {
        this.term.set(value);
        this.store.typeSearch(value);
    }

    protected clearSearch(): void {
        this.onSearch('');
    }

    protected rename(item: ConversationSummary): void {
        renameConversation(this.dialog, item.title).subscribe((title) => {
            this.store.rename(item._id, title).subscribe({ error: () => undefined });
        });
    }

    protected remove(item: ConversationSummary): void {
        confirm(this.dialog, {
            title: 'Delete this conversation?',
            message: `“${item.title}” and all its messages are deleted. This cannot be undone.`,
            confirmLabel: 'Delete',
            destructive: true,
        }).subscribe((ok) => {
            if (!ok) return;
            this.store.remove(item._id).subscribe({
                next: () => {
                    this.notify.info('Conversation deleted');
                    this.deleted.emit(item._id);
                },
                error: () => undefined,
            });
        });
    }
}
