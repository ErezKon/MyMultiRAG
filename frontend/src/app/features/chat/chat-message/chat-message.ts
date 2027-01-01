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
import { AttachmentChips } from '../attachment-chips/attachment-chips';
import type { ChatMessageView } from '../chat-session';
import { levelLabel } from '../model-format';

/** How long a source chip stays highlighted after its citation is clicked. */
const FLASH_MS = 1600;

/**
 * One message. User: right-aligned bubble with its attachments. Assistant: full-width markdown with `[n]` citation
 * links, a tool status line while it works, source chips (file or web page in a new tab, snippet as
 * tooltip), partial / error markers with *Retry*, a copy button, and the model and reasoning level.
 */
@Component({
    selector: 'app-chat-message',
    imports: [AttachmentChips, MarkdownComponent, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule],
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
    /** The conversation (for attachment links). */
    readonly conversationId = input<string | null>(null);
    /** Tool activity shown while this answer streams. */
    readonly toolStatus = input<string | null>(null);
    /** Display names by model id; a model that is no longer offered shows its id. */
    readonly modelLabels = input<ReadonlyMap<string, string>>(new Map());

    readonly retry = output<string>();

    protected readonly citations = computed(() => this.message().sources.map((s) => s.n));
    protected readonly streaming = computed(() => this.message().status === 'streaming');

    /** "Claude Sonnet 5.6 · High": the model and, when one was chosen, the reasoning level. */
    protected readonly answeredBy = computed(() => {
        const { model, reasoning } = this.message();
        if (!model) return null;
        const label = this.modelLabels().get(model) ?? model;
        return reasoning ? `${label} · ${levelLabel(reasoning)}` : label;
    });

    protected sourceUrl(source: Source): string | null {
        if (source.kind === 'web') return source.url ?? null;
        const agentId = this.agentId();
        return agentId && source.fileId ? this.agentsApi.downloadUrl(agentId, source.fileId) : null;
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
