import { Clipboard } from '@angular/cdk/clipboard';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AgentsApi } from '../../../core/api/agents.api';
import type { Source } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { MarkdownComponent } from '../../../shared/markdown/markdown';
import type { ChatMessageView } from '../chat-session';

/** How long a source chip stays highlighted after its citation is clicked. */
const FLASH_MS = 1600;

/**
 * One message. User: right-aligned bubble. Assistant: full-width markdown with `[n]` citation
 * links, a tool status line while it works, source chips (download in a new tab, snippet as
 * tooltip), partial / error markers with *Retry*, and a copy button.
 */
@Component({
    selector: 'app-chat-message',
    imports: [MarkdownComponent, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './chat-message.html',
    styleUrl: './chat-message.scss',
    host: { '[class]': 'message().role' },
})
export class ChatMessage {
    private readonly clipboard = inject(Clipboard);
    private readonly notify = inject(NotifyService);
    private readonly agentsApi = inject(AgentsApi);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

    readonly message = input.required<ChatMessageView>();
    /** The conversation's agent (for source download links). */
    readonly agentId = input<string | null>(null);
    /** Tool activity shown while this answer streams. */
    readonly toolStatus = input<string | null>(null);

    readonly retry = output<string>();

    protected readonly citations = computed(() => this.message().sources.map((s) => s.n));
    protected readonly streaming = computed(() => this.message().status === 'streaming');

    protected sourceUrl(source: Source): string | null {
        const agentId = this.agentId();
        return agentId ? this.agentsApi.downloadUrl(agentId, source.fileId) : null;
    }

    protected copy(): void {
        const ok = this.clipboard.copy(this.message().content);
        if (ok) this.notify.info('Copied to clipboard');
        else this.notify.error('Could not copy the message.');
    }

    /** A click on a `[n]` citation scrolls to (and highlights) the matching source chip. */
    protected onContentClick(event: MouseEvent): void {
        const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('a[data-cite]');
        if (!link) return;
        event.preventDefault();
        const chip = this.host.nativeElement.querySelector<HTMLElement>(`[data-source="${link.dataset['cite']}"]`);
        if (!chip) return;
        chip.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        chip.classList.add('flash');
        chip.focus({ preventScroll: true });
        setTimeout(() => chip.classList.remove('flash'), FLASH_MS);
    }
}
