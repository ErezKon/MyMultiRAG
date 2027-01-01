import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AgentsApi } from '../../../core/api/agents.api';
import { ConfigApi } from '../../../core/api/config.api';
import { ConversationsApi } from '../../../core/api/conversations.api';
import { ModelsApi } from '../../../core/api/models.api';
import type { Agent, ProviderModels, PublicConfig, UpdateConversationRequest } from '../../../core/models';
import { NARROW_QUERY } from '../../../layout/breakpoints';
import { Placeholder } from '../../../shared/placeholder/placeholder';
import { ChatComposer, type ComposerMessage } from '../chat-composer/chat-composer';
import { ChatHeader } from '../chat-header/chat-header';
import { ChatHistory } from '../chat-history/chat-history';
import { ChatHistoryStore } from '../chat-history.store';
import { ChatPreferences } from '../chat-preferences';
import { ChatSession, type SendOptions } from '../chat-session';
import { MessageList } from '../message-list/message-list';

/**
 * `/chat` (blank chat) and `/chat/:conversationId`. Left: history; main: header (agent or open chat,
 * model, reasoning level), messages and composer. Both URLs use one route (see `chatMatcher`), so after the first message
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
    private readonly configApi = inject(ConfigApi);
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
    /** Attachment limits; `null` until loaded (no attachments then). */
    protected readonly config = signal<PublicConfig | null>(null);
    protected readonly loadFailed = signal(false);
    /** `null` = open chat; `undefined` = nothing chosen. */
    private readonly chosenAgent = signal<string | null | undefined>(undefined);
    private readonly chosenModel = signal<string | null>(null);
    /** Level of the open conversation or picked by the user; `undefined` = use the remembered one. */
    private readonly chosenReasoning = signal<string | null | undefined>(undefined);

    /** Web search of the open conversation or set by the user; `undefined` = use the remembered setting. */
    private readonly chosenWebSearch = signal<boolean | undefined>(undefined);

    protected readonly narrow = toSignal(
        inject(BreakpointObserver).observe(NARROW_QUERY).pipe(map((s) => s.matches)),
        { initialValue: false },
    );
    protected readonly historyOpen = signal(false);
    private readonly composer = viewChild(ChatComposer);

    /** Every model that can be used now, by id. */
    private readonly availableModels = computed(
        () => new Map(this.models()?.providers.flatMap((p) => p.models.map((m) => [m.id, m] as const)) ?? []),
    );
    protected readonly modelLabels = computed(
        () => new Map([...this.availableModels().values()].map((m) => [m.id, m.label] as const)),
    );

    /**
     * Selected agent, `null` = open chat: explicit choice → remembered → first agent → open chat.
     * `undefined` until the agents are loaded, unless something was chosen.
     */
    protected readonly selectedAgentId = computed<string | null | undefined>(() => {
        const list = this.agents();
        if (!list) return this.chosenAgent();
        const usable = (id: string | null | undefined) => id === null || list.some((a) => a._id === id);
        for (const id of [this.chosenAgent(), this.prefs.agentId]) if (usable(id)) return id;
        return list[0]?._id ?? null;
    });
    /** Open chat or agent chat; a stored conversation decides for itself (its agent may be deleted). */
    protected readonly openChat = computed(() => {
        const conversation = this.session.conversation();
        return (conversation ? conversation.agentId : this.selectedAgentId()) === null;
    });
    protected readonly selectedAgent = computed(() => this.agents()?.find((a) => a._id === this.selectedAgentId()) ?? null);

    /** Selected model: explicit/conversation choice → remembered → server default → first. */
    protected readonly selectedModel = computed(() => {
        const available = this.availableModels();
        const candidates = [this.chosenModel(), this.prefs.model, this.models()?.defaultModel ?? null];
        for (const id of candidates) if (id && available.has(id)) return id;
        return this.models()?.providers[0]?.models[0]?.id ?? null;
    });

    protected readonly selectedModelInfo = computed(() => this.availableModels().get(this.selectedModel() ?? '') ?? null);

    /** Selected level: explicit/conversation choice → remembered for this model; `null` when the model lacks it. */
    protected readonly selectedReasoning = computed(() => {
        const model = this.selectedModelInfo();
        if (!model) return null;
        const chosen = this.chosenReasoning();
        const level = chosen === undefined ? this.prefs.reasoningFor(model.id) : chosen;
        return level && model.reasoning?.levels.includes(level) ? level : null;
    });

    protected readonly attachmentsAllowed = computed(() => (this.openChat() ? (this.selectedModelInfo()?.input ?? null) : null));
    protected readonly webSearchAvailable = computed(() => this.openChat() && !!this.selectedModelInfo()?.webSearch);
    /** Selected web search: explicit/conversation choice → remembered; off where it is not available. */
    protected readonly selectedWebSearch = computed(
        () => this.webSearchAvailable() && (this.chosenWebSearch() ?? this.prefs.webSearch),
    );

    protected readonly disabledReason = computed(() => {
        if (!this.agents() || !this.models()) return null;
        if (!this.selectedModel()) return 'No model is available: configure a provider API key in backend/.env.';
        return null;
    });
    protected readonly noReadyFiles = computed(() => {
        const agent = this.selectedAgent();
        if (!agent || agent.files.some((f) => f.status === 'ready')) return null;
        return `“${agent.name}” has no ready documents yet — it can only answer from its instructions.`;
    });
    protected readonly placeholder = computed(() => {
        const model = this.selectedModelInfo();
        if (this.openChat() && model) return `Message ${model.label}…`;
        const name = this.selectedAgent()?.name;
        return name ? `Ask ${name}…` : 'Ask a question…';
    });

    constructor() {
        this.agentsApi.list().subscribe({ next: (a) => this.agents.set(a), error: () => this.loadFailed.set(true) });
        this.modelsApi.list().subscribe({ next: (m) => this.models.set(m), error: () => this.loadFailed.set(true) });

        this.configApi.getPublic().subscribe({ next: (c) => this.config.set(c), error: () => undefined });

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
                    this.chosenReasoning.set(undefined);
                    this.chosenWebSearch.set(undefined);
                    if (agentFromQuery) this.chosenAgent.set(agentFromQuery);
                }
                this.historyOpen.set(false);
            });
        });

        // An opened conversation dictates its agent, model, reasoning level and web search.
        effect(() => {
            const conversation = this.session.conversation();
            if (!conversation) return;
            untracked(() => {
                this.chosenAgent.set(conversation.agentId);
                this.chosenModel.set(conversation.model);
                this.chosenReasoning.set(conversation.reasoning ?? null);
                this.chosenWebSearch.set(conversation.webSearch ?? false);
            });
        });

        effect(() => {
            const agentId = this.selectedAgentId();
            untracked(() => this.history.setAgent(agentId));
        });
    }

    protected onAgentChange(agentId: string | null): void {
        this.prefs.agentId = agentId;
        this.chosenAgent.set(agentId);
        // A conversation belongs to one agent, or is an open chat: switching starts a new chat.
        if (this.session.conversation() || this.session.messages().length) this.newChat();
    }

    protected onModelChange(model: string): void {
        this.prefs.model = model;
        this.chosenModel.set(model);
        // Levels are remembered per model: the new model starts with its own.
        this.chosenReasoning.set(undefined);
        if (this.session.conversation()?.model !== model) {
            this.updateConversation({ model, reasoning: this.selectedReasoning() });
        }
    }

    protected onReasoningChange(level: string | null): void {
        const model = this.selectedModel();
        if (!model) return;
        this.prefs.setReasoning(model, level);
        this.chosenReasoning.set(level);
        this.updateConversation({ reasoning: level });
    }

    protected onWebSearchChange(on: boolean): void {
        this.prefs.webSearch = on;
        this.chosenWebSearch.set(on);
        this.updateConversation({ webSearch: on });
    }

    /** PATCH the open conversation; does nothing in a blank chat. */
    private updateConversation(body: UpdateConversationRequest): void {
        const conversation = this.session.conversation();
        if (!conversation) return;
        this.conversationsApi.update(conversation._id, body).subscribe({
            next: (updated) => this.session.conversation.set(updated),
            error: () => undefined,
        });
    }

    protected newChat(): void {
        this.session.reset();
        void this.router.navigate(['/chat']);
        this.composer()?.focus();
    }

    protected send({ text, files }: ComposerMessage): void {
        const agentId = this.selectedAgentId();
        const model = this.selectedModel();
        if (agentId !== undefined && model) this.session.send(text, agentId, model, { ...this.answerOptions(), files });
    }

    protected retry(key: string): void {
        const agentId = this.selectedAgentId();
        const model = this.selectedModel();
        if (agentId !== undefined && model) this.session.retry(key, agentId, model, this.answerOptions());
    }

    private answerOptions(): Omit<SendOptions, 'files'> {
        return { reasoning: this.selectedReasoning(), webSearch: this.selectedWebSearch() };
    }

    protected onDeleted(id: string): void {
        if (this.session.conversation()?._id === id) this.newChat();
    }
}
