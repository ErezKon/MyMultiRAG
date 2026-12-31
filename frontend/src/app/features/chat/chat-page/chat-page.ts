import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AgentsApi } from '../../../core/api/agents.api';
import { ConversationsApi } from '../../../core/api/conversations.api';
import { ModelsApi } from '../../../core/api/models.api';
import type { Agent, ProviderModels } from '../../../core/models';
import { NARROW_QUERY } from '../../../layout/breakpoints';
import { Placeholder } from '../../../shared/placeholder/placeholder';
import { ChatComposer } from '../chat-composer/chat-composer';
import { ChatHeader } from '../chat-header/chat-header';
import { ChatHistory } from '../chat-history/chat-history';
import { ChatHistoryStore } from '../chat-history.store';
import { ChatPreferences } from '../chat-preferences';
import { ChatSession } from '../chat-session';
import { MessageList } from '../message-list/message-list';

/**
 * `/chat` (blank chat) and `/chat/:conversationId`. Left: history; main: header (agent + model),
 * messages and composer. Both URLs use one route (see `chatMatcher`), so after the first message
 * the URL becomes `/chat/:id` without re-creating this component or interrupting the stream.
 */
@Component({
    selector: 'app-chat-page',
    imports: [
        ChatComposer,
        ChatHeader,
        ChatHistory,
        MessageList,
        Placeholder,
        MatButtonModule,
        MatIconModule,
        MatProgressBarModule,
        RouterLink,
    ],
    providers: [ChatSession, ChatHistoryStore],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './chat-page.html',
    styleUrl: './chat-page.scss',
    host: { class: 'page' },
})
export class ChatPage {
    private readonly router = inject(Router);
    private readonly agentsApi = inject(AgentsApi);
    private readonly modelsApi = inject(ModelsApi);
    private readonly conversationsApi = inject(ConversationsApi);
    private readonly prefs = inject(ChatPreferences);
    protected readonly session = inject(ChatSession);
    protected readonly history = inject(ChatHistoryStore);

    /** Route parameter (`/chat/:conversationId`). */
    readonly conversationId = input<string>();
    /** Query parameter (`/chat?agentId=…`, from the agents page): preselects the agent. */
    readonly agentId = input<string>();

    protected readonly agents = signal<Agent[] | null>(null);
    protected readonly models = signal<ProviderModels | null>(null);
    protected readonly loadFailed = signal(false);
    private readonly chosenAgent = signal<string | null>(null);
    private readonly chosenModel = signal<string | null>(null);

    protected readonly narrow = toSignal(
        inject(BreakpointObserver).observe(NARROW_QUERY).pipe(map((s) => s.matches)),
        { initialValue: false },
    );
    protected readonly historyOpen = signal(false);
    private readonly composer = viewChild(ChatComposer);

    /** Every model id that can be used now. */
    private readonly availableModels = computed(
        () => new Set(this.models()?.providers.flatMap((p) => p.models.map((m) => m.id)) ?? []),
    );

    /** Selected agent: explicit choice → remembered → first agent. */
    protected readonly selectedAgentId = computed(() => {
        const list = this.agents();
        if (!list) return this.chosenAgent();
        const exists = (id: string | null) => !!id && list.some((a) => a._id === id);
        for (const id of [this.chosenAgent(), this.prefs.agentId]) if (exists(id)) return id;
        return list[0]?._id ?? null;
    });
    protected readonly selectedAgent = computed(() => this.agents()?.find((a) => a._id === this.selectedAgentId()) ?? null);

    /** Selected model: explicit/conversation choice → remembered → server default → first. */
    protected readonly selectedModel = computed(() => {
        const available = this.availableModels();
        const candidates = [this.chosenModel(), this.prefs.model, this.models()?.defaultModel ?? null];
        for (const id of candidates) if (id && available.has(id)) return id;
        return this.models()?.providers[0]?.models[0]?.id ?? null;
    });

    protected readonly disabledReason = computed(() => {
        if (!this.agents() || !this.models()) return null;
        if (!this.agents()!.length) return 'Create an agent first (Agents page) to start chatting.';
        if (!this.selectedModel()) return 'No model is available: configure a provider API key in backend/.env.';
        return null;
    });
    protected readonly noReadyFiles = computed(() => {
        const agent = this.selectedAgent();
        if (!agent || agent.files.some((f) => f.status === 'ready')) return null;
        return `“${agent.name}” has no ready documents yet — it can only answer from its instructions.`;
    });
    protected readonly placeholder = computed(() => {
        const name = this.selectedAgent()?.name;
        return name ? `Ask ${name}…` : 'Ask a question…';
    });

    constructor() {
        this.agentsApi.list().subscribe({ next: (a) => this.agents.set(a), error: () => this.loadFailed.set(true) });
        this.modelsApi.list().subscribe({ next: (m) => this.models.set(m), error: () => this.loadFailed.set(true) });

        this.session.hooks = {
            created: (c) => {
                this.history.upsert(c);
                void this.router.navigate(['/chat', c._id]);
            },
            title: (id, title) => this.history.setTitle(id, title),
            finished: (id) => this.history.touch(id),
        };
        this.history.refresh();

        // Route changes: open the conversation, or start a blank chat (optionally for ?agentId=).
        effect(() => {
            const id = this.conversationId();
            const agentFromQuery = this.agentId();
            untracked(() => {
                if (id) {
                    this.session.load(id);
                } else {
                    this.session.reset();
                    if (agentFromQuery) this.chosenAgent.set(agentFromQuery);
                }
                this.historyOpen.set(false);
            });
        });

        // An opened conversation dictates its agent and model.
        effect(() => {
            const conversation = this.session.conversation();
            if (!conversation) return;
            untracked(() => {
                this.chosenAgent.set(conversation.agentId);
                this.chosenModel.set(conversation.model);
            });
        });

        effect(() => {
            const agentId = this.selectedAgentId();
            untracked(() => this.history.setAgent(agentId));
        });
    }

    protected onAgentChange(agentId: string): void {
        this.prefs.agentId = agentId;
        this.chosenAgent.set(agentId);
        // A conversation belongs to one agent: switching agents starts a new chat.
        if (this.session.conversation() || this.session.messages().length) this.newChat();
    }

    protected onModelChange(model: string): void {
        this.prefs.model = model;
        this.chosenModel.set(model);
        const conversation = this.session.conversation();
        if (conversation && conversation.model !== model) {
            this.conversationsApi.update(conversation._id, { model }).subscribe({
                next: (updated) => this.session.conversation.set(updated),
                error: () => undefined,
            });
        }
    }

    protected newChat(): void {
        this.session.reset();
        void this.router.navigate(['/chat']);
        this.composer()?.focus();
    }

    protected send(text: string): void {
        const agentId = this.selectedAgentId();
        const model = this.selectedModel();
        if (!agentId || !model) return;
        this.session.send(text, agentId, model);
    }

    protected retry(key: string): void {
        const agentId = this.selectedAgentId();
        const model = this.selectedModel();
        if (agentId && model) this.session.retry(key, agentId, model);
    }

    protected onDeleted(id: string): void {
        if (this.session.conversation()?._id === id) this.newChat();
    }
}
