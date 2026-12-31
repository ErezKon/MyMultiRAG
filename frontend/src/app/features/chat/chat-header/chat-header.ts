import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { Agent, Provider } from '../../../core/models';

/**
 * Chat header: agent select (every agent, with its file count), model select (grouped by provider;
 * disabled with an explanation when no provider is configured), *New chat*, and on narrow screens
 * the history toggle. Pure inputs/outputs: the page owns the state.
 */
@Component({
    selector: 'app-chat-header',
    imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './chat-header.html',
    styleUrl: './chat-header.scss',
})
export class ChatHeader {
    /** `null` while loading. */
    readonly agents = input<Agent[] | null>(null);
    /** `null` while loading. */
    readonly providers = input<Provider[] | null>(null);
    readonly agentId = input<string | null>(null);
    readonly model = input<string | null>(null);
    /** Narrow layout: show the history toggle and an icon-only *New chat*. */
    readonly showHistoryToggle = input(false);

    readonly agentChange = output<string>();
    readonly modelChange = output<string>();
    readonly newChat = output<void>();
    readonly toggleHistory = output<void>();

    protected readonly noProviders = computed(() => this.providers()?.length === 0);
    protected readonly noAgents = computed(() => this.agents()?.length === 0);
    protected readonly selectedAgent = computed(() => this.agents()?.find((a) => a._id === this.agentId()) ?? null);

    protected fileCount(agent: Agent): string {
        const n = agent.files.length;
        return n === 1 ? '1 file' : `${n} files`;
    }
}
