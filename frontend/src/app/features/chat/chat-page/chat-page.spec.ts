import { BreakpointObserver } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSelectHarness } from '@angular/material/select/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { chatMatcher } from '../../../app.routes';
import type { Agent, ChatEvent, Conversation, FileStatus, ProviderModels } from '../../../core/models';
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
        { id: 'anthropic', label: 'Anthropic', models: [{ id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5' }] },
        { id: 'openai', label: 'OpenAI', models: [{ id: 'gpt-x', label: 'gpt-x' }] },
    ],
    defaultModel: 'claude-sonnet-5-5',
};
const conversation = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
    _id: id, userEmail: 'me@x', agentId: 'a1', agentName: 'בית', model: 'claude-sonnet-5-5', title: 'New chat',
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
    async function open(url: string, models: ProviderModels = MODELS): Promise<ChatPage> {
        const page = await harness.navigateByUrl(url, ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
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

    it('blank chat: history panel + header + composer; first agent and the default model are preselected', async () => {
        await open('/chat');
        expect(el().classList).toContain('page');
        expect(el().querySelector('app-chat-history')).not.toBeNull();
        const [agentSelect, modelSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('בית · 1 file');
        expect(await modelSelect.getValueText()).toBe('claude-sonnet-5-5');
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
        const [agentSelect, modelSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(await modelSelect.getValueText()).toBe('gpt-x');

        await modelSelect.clickOptions({ text: 'claude-haiku-5-5' });
        expect(localStorage.getItem('rag.chat.model')).toBe('claude-haiku-5-5');
        await agentSelect.clickOptions({ text: /בית/ });
        expect(localStorage.getItem('rag.chat.agentId')).toBe('a1');
    });

    it('no provider configured: model select disabled with a message, composer disabled', async () => {
        await open('/chat', { providers: [], defaultModel: null });
        expect(el().querySelector('.no-provider')?.textContent).toContain('No model provider is configured');
        expect(composerBox().disabled).toBe(true);
        expect(el().querySelector('app-chat-composer')?.textContent).toContain('No model is available');
    });

    it('first message creates the conversation, the URL becomes /chat/:id on the same page, and the answer streams', async () => {
        const page = await open('/chat');
        typeAndSend('מתי עבר הדוד טיפול?');
        const create = http.expectOne({ method: 'POST', url: '/api/conversations' });
        expect(create.request.body).toEqual({ agentId: 'a1', model: 'claude-sonnet-5-5' });
        create.flush(conversation('c1'));
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(TestBed.inject(Router).url).toBe('/chat/c1');
        expect(harness.routeDebugElement?.componentInstance).toBe(page); // not re-created
        http.expectNone('/api/conversations/c1'); // no reload of the conversation just created
        expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'מתי עבר הדוד טיפול?', model: 'claude-sonnet-5-5' });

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
        const [agentSelect, modelSelect] = await selects();
        expect(await agentSelect.getValueText()).toBe('Car · 0 files');
        expect(await modelSelect.getValueText()).toBe('gpt-x');
        expect(el().querySelector('.marker.partial')).not.toBeNull();

        await modelSelect.clickOptions({ text: 'claude-haiku-5-5' });
        const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c9' });
        expect(patch.request.body).toEqual({ model: 'claude-haiku-5-5' });
        patch.flush(conversation('c9', { agentId: 'a2', model: 'claude-haiku-5-5' }));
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

    it('loads the history with the default limit', async () => {
        await harness.navigateByUrl('/chat', ChatPage);
        http.expectOne('/api/agents').flush(AGENTS);
        http.expectOne('/api/models').flush(MODELS);
        const list = http.expectOne((r) => r.url === '/api/conversations' && r.method === 'GET');
        expect(list.request.params.get('limit')).toBe(String(HISTORY_LIMIT));
        list.flush([]);
    });
});
