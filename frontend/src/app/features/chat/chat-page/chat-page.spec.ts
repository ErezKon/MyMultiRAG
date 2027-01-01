import { BreakpointObserver } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSelectHarness } from '@angular/material/select/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, Observable, Subject, of } from 'rxjs';
import { chatMatcher } from '../../../app.routes';
import { ConfigApi } from '../../../core/api/config.api';
import type { Agent, ChatEvent, Conversation, FileStatus, ProviderModels } from '../../../core/models';
import { modelOption } from '../../../core/models/model-option.fixture';
import { NotifyService } from '../../../core/notify/notify.service';
import { HISTORY_LIMIT } from '../chat-history.store';
import { ChatStreamService } from '../chat-stream.service';
import { ChatPage } from './chat-page';

const agent = (id: string, name: string, ...statuses: FileStatus[]): Agent =>
    ({
        _id: id, name, description: `About ${name}`, systemPrompt: '', createdAt: '', updatedAt: '',
        files: statuses.map((status, i) => ({ _id: `${id}f${i}`, status })),
    }) as Agent;

const AGENTS = [agent('a1', 'בית', 'ready'), agent('a2', 'Car')];
const MODELS: ProviderModels = {
    providers: [
        { id: 'anthropic', label: 'Anthropic', models: [modelOption('claude-sonnet-5-5', { reasoning: { kind: 'effort', levels: ['low', 'high'] } }), modelOption('claude-haiku-5-5', { label: 'Claude Haiku', reasoning: { kind: 'effort', levels: ['low'] } })] },
        { id: 'openai', label: 'OpenAI', models: [modelOption('gpt-x')] },
    ],
    defaultModel: 'claude-sonnet-5-5',
    refreshedAt: null,
};
const CONFIG = { chatAttachmentMaxMb: 10, chatAttachmentsMaxFiles: 5, chatAttachmentExtensions: ['.png', '.pdf'] };
/** `vision` takes files and can search the web; `plain` can do neither. */
const OPEN_MODELS: ProviderModels = {
    providers: [{ id: 'openai', label: 'OpenAI', models: [
        modelOption('vision', { label: 'Vision', input: { image: true, pdf: true }, webSearch: true }),
        modelOption('plain', { label: 'Plain' }),
    ] }],
    defaultModel: 'vision',
    refreshedAt: null,
};
const conversation = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
    _id: id, userEmail: 'me@x', agentId: 'a1', agentName: 'בית', model: 'claude-sonnet-5-5', reasoning: null, webSearch: false, title: 'New chat',
    lastMessageAt: new Date().toISOString(), createdAt: '', updatedAt: '', ...extra,
});

describe('ChatPage', () => {
    let http: HttpTestingController;
    let harness: RouterTestingHarness;
    let events: Subject<ChatEvent>;
    const stream = { stream: vi.fn() };
    const narrow = new BehaviorSubject({ matches: false, breakpoints: {} });

    beforeEach(async () => {
        localStorage.clear();
        vi.clearAllMocks();
        narrow.next({ matches: false, breakpoints: {} });
        stream.stream.mockImplementation(() => {
            events = new Subject<ChatEvent>();
            return new Observable<ChatEvent>((s) => events.subscribe(s));
        });
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([{ matcher: chatMatcher, component: ChatPage }], withComponentInputBinding()),
                { provide: ChatStreamService, useValue: stream },
                { provide: ConfigApi, useValue: { getPublic: () => of(CONFIG) } },
                { provide: NotifyService, useValue: { info: vi.fn(), error: vi.fn() } },
                { provide: MatDialog, useValue: { open: vi.fn() } },
                { provide: BreakpointObserver, useValue: { observe: () => narrow } },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        harness = await RouterTestingHarness.create();
    });

    afterEach(() => http.verify());

    /** Navigate and answer the page's startup requests. */
    async function open(url: string, models: ProviderModels = MODELS, agents: Agent[] = AGENTS): Promise<ChatPage> {
        const page = await harness.navigateByUrl(url, ChatPage);
        http.expectOne('/api/agents').flush(agents);
        http.expectOne('/api/models').flush(models);
        http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET').flush([]);
        harness.detectChanges();
        return page;
    }

    const el = () => harness.routeNativeElement as HTMLElement;
    const composerBox = () => el().querySelector('app-chat-composer textarea') as HTMLTextAreaElement;
    function typeAndSend(text: string): void {
        composerBox().value = text;
        composerBox().dispatchEvent(new Event('input'));
        harness.detectChanges();
        composerBox().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
        harness.detectChanges();
    }
    const selects = async () => TestbedHarnessEnvironment.loader(harness.fixture).getAllHarnesses(MatSelectHarness);
    const modelPicker = async () => TestbedHarnessEnvironment.loader(harness.fixture).getHarness(MatAutocompleteHarness);
    async function chooseModel(text: string | RegExp): Promise<void> {
        const picker = await modelPicker();
        await picker.blur(); // still focused after an earlier choice
        await picker.focus();
        await picker.selectOption({ text });
    }
    /** The reasoning select, or `undefined` while it is hidden. */
    const reasoningSelect = async (): Promise<MatSelectHarness | undefined> => (await selects())[1];

    it('blank chat: history panel + header + composer; first agent and the default model are preselected', async () => {
        await open('/chat');
        expect(el().classList).toContain('page');
        expect(el().querySelector('app-chat-history')).not.toBeNull();
        const [agentSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('בית · 1 file');
        expect(await (await modelPicker()).getValue()).toBe('claude-sonnet-5-5');
        expect(el().querySelector('.welcome h2')?.textContent).toBe('בית');
        expect(composerBox().placeholder).toBe('Ask בית…');
        expect(el().querySelector('.hint.warning')).toBeNull();
    });

    it('?agentId= preselects the agent; an agent without ready files shows a warning but can still be used', async () => {
        await open('/chat?agentId=a2');
        const [agentSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(el().querySelector('.hint.warning')?.textContent).toContain('has no ready documents');
        expect(composerBox().disabled).toBe(false);
    });

    it('remembers the last agent and model in localStorage', async () => {
        localStorage.setItem('rag.chat.agentId', 'a2');
        localStorage.setItem('rag.chat.model', 'gpt-x');
        await open('/chat');
        const [agentSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(await (await modelPicker()).getValue()).toBe('gpt-x');

        await chooseModel(/claude-haiku-5-5/);
        expect(localStorage.getItem('rag.chat.model')).toBe('claude-haiku-5-5');
        await agentSelect.clickOptions({ text: /בית/ });
        expect(localStorage.getItem('rag.chat.agentId')).toBe('a1');
    });

    it('no provider configured: model picker disabled with a message, composer disabled', async () => {
        await open('/chat', { providers: [], defaultModel: null, refreshedAt: null });
        expect(el().querySelector('.no-provider')?.textContent).toContain('No model is available');
        expect(composerBox().disabled).toBe(true);
        expect(el().querySelector('app-chat-composer')?.textContent).toContain('No model is available');
    });

    it('first message creates the conversation, the URL becomes /chat/:id on the same page, and the answer streams', async () => {
        const page = await open('/chat');
        typeAndSend('מתי עבר הדוד טיפול?');
        const create = http.expectOne({ method: 'POST', url: '/api/conversations' });
        expect(create.request.body).toEqual({ agentId: 'a1', model: 'claude-sonnet-5-5', reasoning: null });
        create.flush(conversation('c1'));
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(TestBed.inject(Router).url).toBe('/chat/c1');
        expect(harness.routeDebugElement?.componentInstance).toBe(page); // not re-created
        http.expectNone('/api/conversations/c1'); // no reload of the conversation just created
        expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'מתי עבר הדוד טיפול?', model: 'claude-sonnet-5-5', reasoning: null });

        events.next({ type: 'start', data: { userMessageId: 'u1' } });
        events.next({ type: 'tool', data: { id: 't', name: 'search_documents', status: 'start', summary: 'Searching documents: דוד' } });
        harness.detectChanges();
        expect(el().querySelector('.working')?.textContent).toContain('Searching documents: דוד');
        expect(el().querySelector('button.stop')).not.toBeNull();

        events.next({ type: 'token', data: { text: 'הדוד עבר טיפול ב-14.03.2026 [1].' } });
        events.next({ type: 'sources', data: { sources: [{ n: 1, fileId: 'f1', fileName: 'sample.pdf', label: 'Page 2', snippet: 's' }] } });
        events.next({ type: 'title', data: { title: 'טיפול בדוד' } });
        events.next({ type: 'done', data: { messageId: 'm1' } });
        events.complete();
        harness.detectChanges();

        expect(el().querySelector('.bubble')?.textContent).toBe('מתי עבר הדוד טיפול?');
        expect(el().querySelector('a[data-cite="1"]')).not.toBeNull();
        expect(el().querySelector('a.source')?.getAttribute('href')).toBe('/api/agents/a1/files/f1/download');
        expect(el().querySelector('h1.title')?.textContent).toBe('טיפול בדוד');
        expect(el().querySelector('app-chat-history .row .title')?.textContent).toBe('טיפול בדוד');
        expect(el().querySelector('button.stop')).toBeNull();
    });

    it('Stop aborts the stream and marks the answer as stopped', async () => {
        await open('/chat');
        typeAndSend('q');
        http.expectOne({ method: 'POST', url: '/api/conversations' }).flush(conversation('c1'));
        await harness.fixture.whenStable();
        events.next({ type: 'token', data: { text: 'partial text' } });
        harness.detectChanges();
        (el().querySelector('button.stop') as HTMLButtonElement).click();
        harness.detectChanges();
        expect(events.observed).toBe(false);
        expect(el().querySelector('.marker.partial')?.textContent).toContain('Stopped');
    });

    it('opening /chat/:id loads it, selects its agent and model; changing the model PATCHes it', async () => {
        await harness.navigateByUrl('/chat/c9', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET').flush([]);
        http.expectOne('/api/conversations/c9').flush({
            conversation: conversation('c9', { agentId: 'a2', model: 'gpt-x', title: 'Car insurance' }),
            messages: [
                { _id: 'u', conversationId: 'c9', role: 'user', content: 'q', status: 'complete', createdAt: '', updatedAt: '' },
                { _id: 'p', conversationId: 'c9', role: 'assistant', content: 'half', status: 'partial', createdAt: '', updatedAt: '' },
            ],
        });
        harness.detectChanges();
        const [agentSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(await (await modelPicker()).getValue()).toBe('gpt-x');
        expect(el().querySelector('.marker.partial')).not.toBeNull();

        await chooseModel(/claude-haiku-5-5/);
        const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c9' });
        expect(patch.request.body).toEqual({ model: 'claude-haiku-5-5', reasoning: null });
        patch.flush(conversation('c9', { agentId: 'a2', model: 'claude-haiku-5-5' }));
    });

    it('reasoning level: remembered per model, sent with the question, shown in the footer', async () => {
        localStorage.setItem('rag.chat.reasoning', JSON.stringify({ 'claude-haiku-5-5': 'low', 'claude-sonnet-5-5': 'gone' }));
        await open('/chat');
        // A remembered level the model no longer offers counts as Default.
        expect(await (await reasoningSelect())!.getValueText()).toBe('Default');
        await (await reasoningSelect())!.clickOptions({ text: 'High' });
        expect(JSON.parse(localStorage.getItem('rag.chat.reasoning')!)).toEqual({ 'claude-haiku-5-5': 'low', 'claude-sonnet-5-5': 'high' });

        await chooseModel(/gpt-x/);
        expect(await reasoningSelect()).toBeUndefined();
        await chooseModel(/claude-haiku-5-5/);
        expect(await (await reasoningSelect())!.getValueText()).toBe('Low');

        typeAndSend('q');
        const create = http.expectOne({ method: 'POST', url: '/api/conversations' });
        expect(create.request.body).toEqual({ agentId: 'a1', model: 'claude-haiku-5-5', reasoning: 'low' });
        create.flush(conversation('c1', { model: 'claude-haiku-5-5', reasoning: 'low' }));
        expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'q', model: 'claude-haiku-5-5', reasoning: 'low' });
        await harness.fixture.whenStable();
        events.next({ type: 'token', data: { text: 'answer' } });
        events.next({ type: 'done', data: { messageId: 'm1' } });
        events.complete();
        harness.detectChanges();
        expect(el().querySelector('app-chat-message .model')?.textContent).toBe('Claude Haiku · Low');
    });

    it('open conversation: its level wins over the remembered one; changes are PATCHed; a model without the level resets it', async () => {
        localStorage.setItem('rag.chat.reasoning', JSON.stringify({ 'claude-sonnet-5-5': 'high' }));
        await harness.navigateByUrl('/chat/c9', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET').flush([]);
        http.expectOne('/api/conversations/c9').flush({ conversation: conversation('c9', { reasoning: null }), messages: [] });
        harness.detectChanges();
        const patched = (body: unknown, extra: Partial<Conversation>) => {
            const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c9' });
            expect(patch.request.body).toEqual(body);
            patch.flush(conversation('c9', extra));
        };
        expect(await (await reasoningSelect())!.getValueText()).toBe('Default');

        await (await reasoningSelect())!.clickOptions({ text: 'High' });
        patched({ reasoning: 'high' }, { reasoning: 'high' });
        await chooseModel(/claude-haiku-5-5/);
        patched({ model: 'claude-haiku-5-5', reasoning: null }, { model: 'claude-haiku-5-5', reasoning: null });
        expect(await (await reasoningSelect())!.getValueText()).toBe('Default');

        // Back to the first model: its remembered level returns.
        await chooseModel(/claude-sonnet-5-5/);
        patched({ model: 'claude-sonnet-5-5', reasoning: 'high' }, { reasoning: 'high' });
        expect(await (await reasoningSelect())!.getValueText()).toBe('High');
    });

    it('changing the agent in an open conversation starts a new chat', async () => {
        await harness.navigateByUrl('/chat/c9', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET').flush([]);
        http.expectOne('/api/conversations/c9').flush({ conversation: conversation('c9'), messages: [] });
        harness.detectChanges();
        const [agentSelect] = await selects();
        await agentSelect.clickOptions({ text: /Car/ });
        await harness.fixture.whenStable();
        harness.detectChanges();
        expect(TestBed.inject(Router).url).toBe('/chat');
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(el().querySelector('h1.title')).toBeNull();
    });

    it('unknown conversation → "Conversation not found"', async () => {
        await harness.navigateByUrl('/chat/missing', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET').flush([]);
        http.expectOne('/api/conversations/missing').flush({ error: { code: 'CONVERSATION_NOT_FOUND', message: 'x' } }, { status: 404, statusText: 'NF' });
        harness.detectChanges();
        expect(el().textContent).toContain('Conversation not found');
    });

    it('narrow screens: history becomes an overlay opened from the header', async () => {
        narrow.next({ matches: true, breakpoints: {} });
        await open('/chat');
        const history = el().querySelector('app-chat-history') as HTMLElement;
        expect(history.classList).not.toContain('open');
        (el().querySelector('button[aria-label="Show history"]') as HTMLButtonElement).click();
        harness.detectChanges();
        expect(history.classList).toContain('open');
        (el().querySelector('.scrim') as HTMLElement).click();
        harness.detectChanges();
        expect(history.classList).not.toContain('open');
    });

    describe('open chat', () => {
        const openConversation = (id: string, extra: Partial<Conversation> = {}) =>
            conversation(id, { agentId: null, agentName: '', model: 'vision', ...extra });
        const attach = () => el().querySelector('button.attach');
        const webSearch = () => el().querySelector('button.web-search') as HTMLButtonElement | null;

        /** Open the stored conversation c9. */
        async function openStored(c: Conversation, agents: Agent[] = AGENTS): Promise<void> {
            await open('/chat/c9', OPEN_MODELS, agents);
            http.expectOne('/api/conversations/c9').flush({ conversation: c, messages: [] });
            harness.detectChanges();
        }

        it('choosing it: remembered, welcome text, placeholder, controls; an agent has no controls', async () => {
            await open('/chat', OPEN_MODELS);
            expect(attach()).toBeNull();
            expect(webSearch()).toBeNull();
            const [agentSelect] = await selects();
            await agentSelect.clickOptions({ text: /Open chat/ });
            expect(await agentSelect.getValueText()).toBe('Open chat');
            expect(localStorage.getItem('rag.chat.agentId')).toBe('open');
            expect(el().querySelector('.welcome h2')?.textContent).toBe('Vision');
            expect(el().querySelector('.welcome')?.textContent).toContain('Chat with the model directly.');
            expect(composerBox().placeholder).toBe('Message Vision…');
            expect(attach()).not.toBeNull();
            expect(webSearch()).not.toBeNull();
            await chooseModel(/Plain/);
            expect(attach()).toBeNull();
            expect(webSearch()).toBeNull();
        });

        it('is remembered', async () => {
            localStorage.setItem('rag.chat.agentId', 'open');
            await open('/chat', OPEN_MODELS);
            expect(await (await selects())[0].getValueText()).toBe('Open chat');
        });

        it('no agents → open chat, ready to use', async () => {
            await open('/chat', OPEN_MODELS, []);
            expect(await (await selects())[0].getValueText()).toBe('Open chat');
            expect(composerBox().disabled).toBe(false);
        });

        it('sends agentId null with the remembered web search; "Only open chats" filters with agentId=none', async () => {
            localStorage.setItem('rag.chat.agentId', 'open');
            localStorage.setItem('rag.chat.webSearch', 'true');
            await open('/chat', OPEN_MODELS);
            expect(webSearch()?.getAttribute('aria-pressed')).toBe('true');
            typeAndSend('מה חדש?');
            const create = http.expectOne({ method: 'POST', url: '/api/conversations' });
            expect(create.request.body).toEqual({ agentId: null, model: 'vision', reasoning: null, webSearch: true });
            create.flush(openConversation('c1', { webSearch: true }));
            await harness.fixture.whenStable();
            harness.detectChanges();
            expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'מה חדש?', model: 'vision', reasoning: null, webSearch: true });
            expect(el().querySelector('app-chat-history .row .agent')?.textContent).toBe('Open chat');

            (el().querySelector('app-chat-history mat-checkbox input') as HTMLInputElement).click();
            http.expectOne((r) => r.url === '/api/conversations' && r.params.get('agentId') === 'none').flush([]);
        });

        it('a stored conversation brings its own web search; a change is remembered and PATCHed', async () => {
            localStorage.setItem('rag.chat.webSearch', 'true');
            await openStored(openConversation('c9'));
            expect(webSearch()?.getAttribute('aria-pressed')).toBe('false');
            localStorage.clear();
            webSearch()!.click();
            const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c9' });
            expect(patch.request.body).toEqual({ webSearch: true });
            patch.flush(openConversation('c9', { webSearch: true }));
            harness.detectChanges();
            expect(webSearch()?.getAttribute('aria-pressed')).toBe('true');
            expect(localStorage.getItem('rag.chat.webSearch')).toBe('true');
        });

        it('switching between open chat and an agent starts a new chat', async () => {
            await openStored(openConversation('c9'));
            const [agentSelect] = await selects();
            await agentSelect.clickOptions({ text: /Car/ });
            await harness.fixture.whenStable();
            harness.detectChanges();
            expect(TestBed.inject(Router).url).toBe('/chat');
            expect(attach()).toBeNull();
        });

        it('a conversation of a deleted agent is not an open chat, even when open chat is remembered', async () => {
            localStorage.setItem('rag.chat.agentId', 'open');
            await openStored(conversation('c9', { agentId: 'gone', model: 'vision' }));
            expect(attach()).toBeNull();
            expect(webSearch()).toBeNull();
        });
    });

    it('loads the history with the default limit', async () => {
        await harness.navigateByUrl('/chat', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        const list = http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET');
        expect(list.request.params.get('limit')).toBe(String(HISTORY_LIMIT));
        list.flush([]);
    });
});
