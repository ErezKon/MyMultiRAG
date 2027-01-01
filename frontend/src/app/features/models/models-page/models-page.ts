import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { ModelsApi } from '../../../core/api/models.api';
import type { ModelOption, ProviderModels } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { Placeholder } from '../../../shared/placeholder/placeholder';
import { relativeTime } from '../../../shared/relative-time';
import { filterProviders, formatTokens, formatUsd, levelLabel } from '../../chat/model-format';

/** How often "Last refreshed … ago" is recomputed. */
const TICK_MS = 30_000;

/** `/models`: every offered model with prices, limits and capabilities, and *Refresh now*. */
@Component({
    selector: 'app-models-page',
    imports: [
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        MatProgressSpinnerModule,
        MatTableModule,
        Placeholder,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './models-page.html',
    styleUrl: './models-page.scss',
    host: { class: 'page' },
})
export class ModelsPage {
    private readonly api = inject(ModelsApi);
    private readonly notify = inject(NotifyService);

    protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
    protected readonly models = signal<ProviderModels | null>(null);
    protected readonly refreshing = signal(false);
    protected readonly query = signal('');
    private readonly now = signal(Date.now());

    protected readonly providers = computed(() => filterProviders(this.models()?.providers ?? [], this.query()));
    protected readonly refreshedAt = computed(() => this.models()?.refreshedAt ?? null);
    protected readonly refreshedAgo = computed(() => {
        const at = this.refreshedAt();
        return at ? relativeTime(at, this.now()) : 'never';
    });

    protected readonly refreshedExact = computed(() => {
        const at = this.refreshedAt();
        return at ? new Date(at).toLocaleString() : '';
    });

    protected readonly columns = ['model', 'input', 'output', 'cached', 'context', 'maxOutput', 'reasoning', 'accepts', 'status'];
    protected readonly usd = formatUsd;
    protected readonly tokens = formatTokens;

    constructor() {
        this.load();
        const timer = setInterval(() => this.now.set(Date.now()), TICK_MS);
        inject(DestroyRef).onDestroy(() => clearInterval(timer));
    }

    protected load(): void {
        this.state.set('loading');
        this.api.list().subscribe({
            next: (models) => {
                this.show(models);
                this.state.set('ready');
            },
            error: () => this.state.set('error'),
        });
    }

    protected refresh(): void {
        const before = this.refreshedAt();
        this.refreshing.set(true);
        this.api.refresh().subscribe({
            next: (models) => {
                this.show(models);
                this.refreshing.set(false);
                // The server answers 200 with the old list when the providers could not be reached.
                if (models.refreshedAt === before) {
                    this.notify.error('The model list could not be refreshed. The previous list is still shown.');
                }
            },
            error: () => this.refreshing.set(false), // the interceptor showed the message (e.g. 429)
        });
    }

    protected levels(model: ModelOption): string {
        return model.reasoning?.levels.map(levelLabel).join(', ') || '—';
    }

    protected accepts(model: ModelOption): string {
        const kinds = [model.input.image && 'Image', model.input.pdf && 'PDF', model.webSearch && 'Web'];
        return kinds.filter(Boolean).join(', ') || '—';
    }

    private show(models: ProviderModels): void {
        this.now.set(Date.now());
        this.models.set(models);
    }
}
