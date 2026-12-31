import { TextFieldModule } from '@angular/cdk/text-field';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router, RouterLink } from '@angular/router';
import { type Subscription, map, startWith } from 'rxjs';
import { AgentsApi } from '../../../core/api/agents.api';
import { ConfigApi } from '../../../core/api/config.api';
import { quietErrors } from '../../../core/api/http-context';
import type { Agent, CreateAgentRequest, PublicConfig } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { AgentFiles } from '../agent-files/agent-files';
import { AgentPoller } from '../agent-poller';

export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 2000;
export const SYSTEM_PROMPT_MAX = 20_000;

type PageState = 'loading' | 'ready' | 'not-found' | 'error';

/** Rejects values that are empty after trimming (the server trims the name). */
export function notBlank(control: AbstractControl<string>): ValidationErrors | null {
    return control.value && control.value.trim().length === 0 ? { blank: true } : null;
}

/**
 * `/agents/new` and `/agents/:id`: one form for name, description and system prompt, plus the
 * files section once the agent exists ("new" saves first, then navigates to the edit URL).
 * While any file is pending/processing the agent is re-fetched every 3 s.
 */
@Component({
    selector: 'app-agent-edit-page',
    imports: [
        ReactiveFormsModule,
        TextFieldModule,
        MatButtonModule,
        MatCardModule,
        MatFormFieldModule,
        MatIconModule,
        MatInputModule,
        MatProgressSpinnerModule,
        RouterLink,
        AgentFiles,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './agent-edit-page.html',
    styleUrl: './agent-edit-page.scss',
    host: { class: 'page' },
})
export class AgentEditPage {
    private readonly api = inject(AgentsApi);
    private readonly configApi = inject(ConfigApi);
    private readonly router = inject(Router);
    private readonly notify = inject(NotifyService);

    /** Route parameter `:id`; undefined on `/agents/new`. */
    readonly id = input<string>();

    protected readonly limits = { name: NAME_MAX, description: DESCRIPTION_MAX, systemPrompt: SYSTEM_PROMPT_MAX };
    protected readonly form = inject(NonNullableFormBuilder).group({
        name: ['', [Validators.required, notBlank, Validators.maxLength(NAME_MAX)]],
        description: ['', [Validators.maxLength(DESCRIPTION_MAX)]],
        systemPrompt: ['', [Validators.maxLength(SYSTEM_PROMPT_MAX)]],
    });
    protected readonly promptLength = toSignal(
        this.form.controls.systemPrompt.valueChanges.pipe(
            startWith(''),
            map(() => this.form.controls.systemPrompt.value.length),
        ),
        { initialValue: 0 },
    );

    protected readonly state = signal<PageState>('ready');
    protected readonly agent = signal<Agent | null>(null);
    protected readonly config = signal<PublicConfig | null>(null);
    protected readonly configFailed = signal(false);
    protected readonly saving = signal(false);

    private loadSub?: Subscription;
    private readonly poller = new AgentPoller(
        () => this.api.get(this.agent()?._id ?? '', { context: quietErrors(0, 404, 500, 502, 503, 504) }),
        (agent) => this.agent.set(agent),
        (err) => {
            if (err instanceof HttpErrorResponse && err.status === 404) {
                this.notify.error('This agent was deleted.');
                void this.router.navigate(['/agents']);
                return false;
            }
            return true; // transient: keep polling
        },
    );

    constructor() {
        effect(() => {
            const id = this.id();
            untracked(() => this.load(id));
        });
        // Poll only while files are pending/processing; every new agent state re-evaluates.
        effect(() => {
            const agent = this.agent();
            untracked(() => this.poller.update(agent));
        });
        inject(DestroyRef).onDestroy(() => {
            this.poller.stop();
            this.loadSub?.unsubscribe();
        });
        this.configApi.getPublic().subscribe({
            next: (config) => this.config.set(config),
            error: () => this.configFailed.set(true),
        });
    }

    protected save(): void {
        if (this.saving()) return;
        if (this.form.invalid) {
            this.form.markAllAsTouched();
            return;
        }
        const value = this.form.getRawValue();
        const body: Required<CreateAgentRequest> = {
            name: value.name.trim(),
            description: value.description.trim(),
            systemPrompt: value.systemPrompt,
        };
        const existing = this.agent();
        const request = existing
            ? this.api.update(existing._id, body, { context: quietErrors(409) })
            : this.api.create(body, { context: quietErrors(409) });
        this.saving.set(true);
        request.subscribe({
            next: (agent) => {
                this.saving.set(false);
                if (existing) {
                    this.agent.set(agent);
                    this.resetForm(agent);
                    this.notify.info('Saved');
                } else {
                    this.form.markAsPristine();
                    this.notify.info('Agent created. Now add its documents.');
                    void this.router.navigate(['/agents', agent._id], { replaceUrl: true });
                }
            },
            error: (err: unknown) => {
                this.saving.set(false);
                if (err instanceof HttpErrorResponse && err.status === 409) {
                    const name = this.form.controls.name;
                    name.setErrors({ ...name.errors, duplicate: true });
                    name.markAsTouched();
                }
            },
        });
    }

    private load(id: string | undefined): void {
        this.loadSub?.unsubscribe();
        this.agent.set(null);
        if (!id) {
            this.form.reset();
            this.state.set('ready');
            return;
        }
        this.state.set('loading');
        this.loadSub = this.api.get(id, { context: quietErrors(400, 404) }).subscribe({
            next: (agent) => {
                this.agent.set(agent);
                this.resetForm(agent);
                this.state.set('ready');
            },
            error: (err: unknown) => {
                const missing = err instanceof HttpErrorResponse && (err.status === 404 || err.status === 400);
                this.state.set(missing ? 'not-found' : 'error');
            },
        });
    }

    private resetForm(agent: Agent): void {
        this.form.reset({ name: agent.name, description: agent.description, systemPrompt: agent.systemPrompt });
    }
}
