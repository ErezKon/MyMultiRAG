import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, afterRenderEffect, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ChatMessage } from '../chat-message/chat-message';
import type { ChatMessageView } from '../chat-session';

/** Within this many pixels of the bottom the list counts as "at the bottom" and keeps following. */
export const STICK_THRESHOLD_PX = 48;

/** A scroll event this soon after user input (wheel, touch, keys, scrollbar) counts as the user's. */
const USER_INTENT_MS = 600;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/**
 * Scrollable message list. While the view is at the bottom it follows new text (auto-scroll);
 * scrolling up pauses that until the user returns to the bottom or clicks *Jump to latest*.
 * Only scrolls the user caused pause it: scroll events from reflow (window resize, scroll
 * anchoring) keep the view pinned.
 */
@Component({
    selector: 'app-message-list',
    imports: [ChatMessage, MatButtonModule, MatIconModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './message-list.html',
    styleUrl: './message-list.scss',
    host: {
        '(scroll)': 'onScroll()',
        '(wheel)': 'onWheel($event)',
        '(touchmove)': 'markUserIntent()',
        '(keydown)': 'onKey($event)',
        '(pointerdown)': 'markUserIntent(10000)',
        '(pointerup)': 'markUserIntent()',
    },
})
export class MessageList {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly destroyRef = inject(DestroyRef);

    readonly messages = input<ChatMessageView[]>([]);
    readonly agentId = input<string | null>(null);
    readonly conversationId = input<string | null>(null);
    readonly toolStatus = input<string | null>(null);
    /** Display names by model id, for the answer footers. */
    readonly modelLabels = input<ReadonlyMap<string, string>>(new Map());

    readonly retry = output<string>();

    /** True while auto-scroll follows the newest text. */
    protected readonly stick = signal(true);

    constructor() {
        afterRenderEffect({
            write: () => {
                this.messages();
                this.toolStatus();
                if (this.stick()) this.scrollToBottom();
            },
        });
        // Content that grows without a new message (window resize, wrapping, fonts) keeps the
        // view pinned to the bottom too. Runs before the resulting scroll event is dispatched.
        afterNextRender(() => {
            if (typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(() => {
                if (this.stick()) this.scrollToBottom();
            });
            observer.observe(this.host);
            const list = this.host.querySelector('.messages');
            if (list) observer.observe(list);
            this.destroyRef.onDestroy(() => observer.disconnect());
        });
    }

    private userIntentUntil = 0;

    protected onScroll(): void {
        const el = this.host;
        if (el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD_PX) this.stick.set(true);
        else if (Date.now() < this.userIntentUntil) this.stick.set(false);
        else if (this.stick()) this.scrollToBottom(); // moved by reflow, not by the user: stay pinned
    }

    protected onWheel(event: WheelEvent): void {
        this.markUserIntent();
        // Wheel up pauses at once, so text arriving before the scroll event cannot pull the view back.
        if (event.deltaY < 0) this.stick.set(false);
    }

    protected onKey(event: KeyboardEvent): void {
        if (SCROLL_KEYS.has(event.key)) this.markUserIntent();
    }

    protected markUserIntent(ms = USER_INTENT_MS): void {
        this.userIntentUntil = Date.now() + ms;
    }

    /** Scroll to the newest message and resume auto-scroll (also used when a conversation opens). */
    jumpToLatest(): void {
        this.stick.set(true);
        this.scrollToBottom();
    }

    private scrollToBottom(): void {
        this.host.scrollTop = this.host.scrollHeight;
    }
}
