import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RouterLink } from '@angular/router';
import { AgentsApi } from '../../../core/api/agents.api';
import type { Agent } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { confirm } from '../../../shared/confirm-dialog/confirm-dialog';
import { Placeholder } from '../../../shared/placeholder/placeholder';
import { hasActiveFiles, statusSummary } from '../agent-files.util';

type ListState = 'loading' | 'ready' | 'error';

/** `/agents`: card grid of every agent with Chat / Edit / Delete. */
@Component({
    selector: 'app-agents-list-page',
    imports: [MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, RouterLink, Placeholder],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './agents-list-page.html',
    styleUrl: './agents-list-page.scss',
    host: { class: 'page' },
})
export class AgentsListPage {
    private readonly api = inject(AgentsApi);
    private readonly dialog = inject(MatDialog);
    private readonly notify = inject(NotifyService);

    protected readonly state = signal<ListState>('loading');
    protected readonly agents = signal<Agent[]>([]);
    protected readonly deleting = signal<string | null>(null);

    protected readonly summary = statusSummary;
    protected readonly busy = hasActiveFiles;

    constructor() {
        this.load();
    }

    protected load(): void {
        this.state.set('loading');
        this.api.list().subscribe({
            next: (agents) => {
                this.agents.set(agents);
                this.state.set('ready');
            },
            error: () => this.state.set('error'),
        });
    }

    protected remove(agent: Agent): void {
        const files = agent.files.length;
        confirm(this.dialog, {
            title: `Delete “${agent.name}”?`,
            message:
                `Its ${files} document${files === 1 ? '' : 's'} and every conversation with this agent ` +
                '(for all users) are deleted too. This cannot be undone.',
            confirmLabel: 'Delete agent',
            destructive: true,
        }).subscribe((ok) => {
            if (!ok) return;
            this.deleting.set(agent._id);
            this.api.delete(agent._id).subscribe({
                next: () => {
                    this.agents.update((list) => list.filter((a) => a._id !== agent._id));
                    this.deleting.set(null);
                    this.notify.info(`Deleted “${agent.name}”`);
                },
                error: () => this.deleting.set(null),
            });
        });
    }
}
