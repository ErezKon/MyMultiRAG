import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, Subject } from 'rxjs';
import type { ChatEvent, Conversation, Message } from '../../core/models';
import { NotifyService } from '../../core/notify/notify.service';
import { ChatSession, toView } from './chat-session';
import { ChatStreamError, ChatStreamService } from './chat-stream.service';

const conversation = (id = 'c1', extra: Partial<Conversation> = {}): Conversation => ({
    _id: id,
    userEmail: 'me@x',
    agentId: 'a1',
    agentName: 'House',
    model: 'm1',
    reasoning: null,
    webSearch: false,
    title: 'New chat',
    lastMessageAt: '2026-12-20T10:00:00.000Z',
    createdAt: '',
    updatedAt: '',
    ...extra,
});

const DEFAULT = { reasoning: null, webSearch: false, files: [] };

describe('ChatSession', () => {
    let session: ChatSession;
    let http: HttpTestingController;
    let events: Subject<ChatEvent>;
    let unsubscribed: number;
    const stream = { stream: vi.fn() };
    const hooks = { created: vi.fn(), title: vi.fn(), finished: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        unsubscribed = 0;
        stream.stream.mockImplementation(() => {
            events = new Subject<ChatEvent>();
            return new Observable<ChatEvent>((subscriber) => {
                const inner = events.subscribe(subscriber);
                return () => {
                    unsubscribed++;
                    inner.unsubscribe();
                };
            });
        });
        TestBed.configureTestingModule({
            providers: [
                ChatSession,
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: ChatStreamService, useValue: stream },
                { provide: NotifyService, useValue: { error: vi.fn(), info: vi.fn() } },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        session = TestBed.inject(ChatSession);
        session.hooks = hooks;
    });

    afterEach(() => http.verify());

    const last = () => session.messages()[session.messages().length - 1];

    it('first message in a blank chat: POST /conversations, then stream; events update the answer', () => {
        session.send('  When was the boiler serviced?  ', 'a1', 'm1', DEFAULT);
        expect(session.streaming()).toBe(true);
        expect(session.messages().map((m) => [m.role, m.status, m.content])).toEqual([
            ['user', 'complete', 'When was the boiler serviced?'],
            ['assistant', 'streaming', ''],
        ]);
        const create = http.expectOne({ method: 'POST', url: '/api/conversations' });
        expect(create.request.body).toEqual({ agentId: 'a1', model: 'm1', reasoning: null });
        create.flush(conversation());

        expect(hooks.created).toHaveBeenCalledWith(conversation());
        expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'When was the boiler serviced?', model: 'm1', reasoning: null });

        events.next({ type: 'start', data: { userMessageId: 'u1' } });
        events.next({ type: 'tool', data: { id: 't', name: 'search_documents', status: 'start', summary: 'Searching documents: boiler' } });
        expect(session.toolStatus()).toBe('Searching documents: boiler');
        events.next({ type: 'token', data: { text: 'On 14.03.2026 ' } });
        expect(session.toolStatus()).toBeNull();
        events.next({ type: 'token', data: { text: '[1].' } });
        const sources = [{ n: 1, fileId: 'f1', fileName: 'sample.pdf', label: 'Page 2', snippet: '…' }];
        events.next({ type: 'sources', data: { sources } });
        events.next({ type: 'title', data: { title: 'Boiler service' } });
        events.next({ type: 'done', data: { messageId: 'm9' } });
        events.complete();

        expect(session.messages()[0].id).toBe('u1');
        expect(last()).toMatchObject({ id: 'm9', status: 'complete', content: 'On 14.03.2026 [1].', sources });
        expect(session.conversation()?.title).toBe('Boiler service');
        expect(hooks.title).toHaveBeenCalledWith('c1', 'Boiler service');
        expect(hooks.finished).toHaveBeenCalledWith('c1');
        expect(session.streaming()).toBe(false);
    });

    it('later messages go straight to the stream', () => {
        session.send('one', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(conversation());
        events.next({ type: 'done', data: { messageId: 'x' } });
        events.complete();
        session.send('two', 'a1', 'm2', DEFAULT);
        http.expectNone('/api/conversations');
        expect(stream.stream).toHaveBeenLastCalledWith('c1', { content: 'two', model: 'm2', reasoning: null });
    });

    it('the reasoning level goes into the create and stream bodies and onto the answer; retry can change it', () => {
        session.send('q', 'a1', 'm1', { ...DEFAULT, reasoning: 'high' });
        const create = http.expectOne('/api/conversations');
        expect(create.request.body).toEqual({ agentId: 'a1', model: 'm1', reasoning: 'high' });
        create.flush(conversation());
        expect(stream.stream).toHaveBeenLastCalledWith('c1', { content: 'q', model: 'm1', reasoning: 'high' });
        expect(last().reasoning).toBe('high');
        events.next({ type: 'error', data: { message: 'x' } });
        events.complete();
        session.retry(last().key, 'a1', 'm1', { ...DEFAULT, reasoning: 'low' });
        expect(stream.stream).toHaveBeenLastCalledWith('c1', { content: 'q', model: 'm1', reasoning: 'low' });
    });

    it('stop() aborts the stream and marks the answer partial', () => {
        session.send('q', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(conversation());
        events.next({ type: 'token', data: { text: 'Half an ans' } });
        session.stop();
        expect(unsubscribed).toBe(1);
        expect(last()).toMatchObject({ status: 'partial', content: 'Half an ans' });
        expect(session.streaming()).toBe(false);
        expect(hooks.finished).toHaveBeenCalledWith('c1');
    });

    it('an error event shows the message with a retry; retry re-sends the question', () => {
        session.send('q', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(conversation());
        events.next({ type: 'error', data: { message: 'The Anthropic API key was rejected' } });
        events.complete();
        expect(last()).toMatchObject({ status: 'error', error: 'The Anthropic API key was rejected', retryText: 'q' });

        session.retry(last().key, 'a1', 'm2', DEFAULT);
        expect(session.messages()).toHaveLength(2); // failed pair replaced by the new pair
        expect(last().status).toBe('streaming');
        expect(stream.stream).toHaveBeenLastCalledWith('c1', { content: 'q', model: 'm2', reasoning: null });
    });

    it('a stream that fails before starting (e.g. 409) and one that ends without done both offer retry', () => {
        session.send('q', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(conversation());
        events.error(new ChatStreamError('An answer is already running', 409));
        expect(last()).toMatchObject({ status: 'error', error: 'An answer is already running', retryText: 'q' });

        session.send('q2', 'a1', 'm1', DEFAULT);
        events.next({ type: 'token', data: { text: 'abc' } });
        events.complete();
        expect(last()).toMatchObject({ status: 'error', content: 'abc', retryText: 'q2' });
        expect(last().error).toContain('connection closed');
    });

    it('a failed conversation create shows the error inline', () => {
        session.send('q', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(
            { error: { code: 'MODEL_NOT_AVAILABLE', message: 'Model x is not available' } },
            { status: 400, statusText: 'Bad Request' },
        );
        expect(last()).toMatchObject({ status: 'error', error: 'Model x is not available', retryText: 'q' });
        expect(stream.stream).not.toHaveBeenCalled();
        expect(session.streaming()).toBe(false);
    });

    it('load(): maps stored messages (partial/error kept), 404 → not-found, same id → no reload', () => {
        session.load('c1');
        expect(session.state()).toBe('loading');
        const messages: Message[] = [
            { _id: 'u', conversationId: 'c1', role: 'user', content: 'q', status: 'complete', createdAt: '', updatedAt: '' },
            { _id: 'p', conversationId: 'c1', role: 'assistant', content: 'half', status: 'partial', createdAt: '', updatedAt: '' },
            { _id: 'e', conversationId: 'c1', role: 'assistant', content: '', status: 'error', createdAt: '', updatedAt: '' },
        ];
        http.expectOne('/api/conversations/c1').flush({ conversation: conversation(), messages });
        expect(session.state()).toBe('ready');
        expect(session.messages().map((m) => m.status)).toEqual(['complete', 'partial', 'error']);
        expect(session.messages()[2].error).toBe('The answer could not be generated.');
        expect(session.messages()[2].retryText).toBeUndefined();

        session.load('c1');
        http.expectNone('/api/conversations/c1');

        session.load('gone');
        http.expectOne('/api/conversations/gone').flush({ error: { code: 'CONVERSATION_NOT_FOUND', message: 'x' } }, { status: 404, statusText: 'NF' });
        expect(session.state()).toBe('not-found');
    });

    it('reset() stops a running answer and clears the view', () => {
        session.send('q', 'a1', 'm1', DEFAULT);
        http.expectOne('/api/conversations').flush(conversation());
        session.reset();
        expect(unsubscribed).toBe(1);
        expect(session.messages()).toEqual([]);
        expect(session.conversation()).toBeNull();
        expect(session.state()).toBe('blank');
    });

    describe('open chat', () => {
        const file = new File(['png'], 'חשבון.png', { type: 'image/png' });
        const stored = { _id: 'att1', name: 'חשבון.png', mimeType: 'image/png', size: 3 };
        const OPEN = { reasoning: null, webSearch: true, files: [file] };
        const UPLOAD = { method: 'POST', url: '/api/conversations/c1/attachments' };
        const openConversation = () => conversation('c1', { agentId: null, agentName: '', webSearch: true });

        /** Send the question with its file, up to the pending upload. */
        function sendWithFile() {
            session.send('What is this?', null, 'm1', OPEN);
            http.expectOne('/api/conversations').flush(openConversation());
            return http.expectOne(UPLOAD);
        }

        it('create → upload → stream with the ids; the question shows the file name, then the stored attachment', () => {
            session.send('What is this?', null, 'm1', OPEN);
            expect(session.messages()[0].files).toEqual([file]);
            const create = http.expectOne('/api/conversations');
            expect(create.request.body).toEqual({ agentId: null, model: 'm1', reasoning: null, webSearch: true });
            create.flush(openConversation());

            const upload = http.expectOne(UPLOAD);
            expect((upload.request.body as FormData).getAll('files').map((f) => (f as File).name)).toEqual(['חשבון.png']);
            expect(session.toolStatus()).toBe('Uploading the file…');
            expect(stream.stream).not.toHaveBeenCalled();
            upload.flush([stored], { status: 201, statusText: 'Created' });

            expect(session.toolStatus()).toBeNull();
            expect(stream.stream).toHaveBeenCalledWith('c1', {
                content: 'What is this?', model: 'm1', reasoning: null, webSearch: true, attachmentIds: ['att1'],
            });
            expect(session.messages()[0].attachments).toBeUndefined();
            events.next({ type: 'start', data: { userMessageId: 'u1' } });
            expect(session.messages()[0]).toMatchObject({ id: 'u1', attachments: [stored], files: undefined });
        });

        it('without files there is no upload; webSearch: false is sent too', () => {
            session.send('שלום', null, 'm1', { ...DEFAULT });
            http.expectOne('/api/conversations').flush(openConversation());
            expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'שלום', model: 'm1', reasoning: null, webSearch: false });
        });

        it('an agent chat never sends webSearch', () => {
            session.send('q', 'a1', 'm1', { ...DEFAULT, webSearch: true });
            const create = http.expectOne('/api/conversations');
            expect(create.request.body).toEqual({ agentId: 'a1', model: 'm1', reasoning: null });
            create.flush(conversation());
            expect(stream.stream).toHaveBeenCalledWith('c1', { content: 'q', model: 'm1', reasoning: null });
        });

        it('a failed upload fails the answer with the server\'s reason; retry uploads the files again', () => {
            sendWithFile().flush({ error: { code: 'UNREADABLE_PDF', message: '"a.pdf" is damaged' } }, { status: 400, statusText: 'x' });
            expect(last()).toMatchObject({ status: 'error', error: '"a.pdf" is damaged', retryText: 'What is this?' });
            expect(session.streaming()).toBe(false);
            expect(stream.stream).not.toHaveBeenCalled();

            session.retry(last().key, null, 'm1', OPEN);
            expect(session.messages()).toHaveLength(2);
            expect(session.messages()[0].files).toEqual([file]);
            http.expectOne(UPLOAD).flush([stored]);
            expect(stream.stream).toHaveBeenCalledTimes(1);
        });

        it('stop() cancels a running upload', () => {
            const upload = sendWithFile();
            session.stop();
            expect(upload.cancelled).toBe(true);
            expect(last().status).toBe('partial');
            expect(stream.stream).not.toHaveBeenCalled();
        });

        it('refused before start: retry sends the same attachment ids without a new upload', () => {
            sendWithFile().flush([stored]);
            events.error(new ChatStreamError('m1 does not accept .png files', 400, 'ATTACHMENT_NOT_SUPPORTED'));
            session.retry(last().key, null, 'm2', OPEN);
            http.expectNone(UPLOAD);
            expect(session.messages()).toHaveLength(2);
            expect(stream.stream).toHaveBeenLastCalledWith('c1', expect.objectContaining({ model: 'm2', attachmentIds: ['att1'] }));
        });

        it('failed after start: retry sends the text alone and the stored attachment stays visible', () => {
            sendWithFile().flush([stored]);
            events.next({ type: 'start', data: { userMessageId: 'u1' } });
            events.next({ type: 'error', data: { message: 'x' } });
            events.complete();
            session.retry(last().key, null, 'm1', OPEN);
            expect(session.messages()).toHaveLength(4);
            expect(session.messages()[0].attachments).toEqual([stored]);
            expect(session.messages()[1].retryText).toBeUndefined();
            const body = stream.stream.mock.lastCall![1] as object;
            expect(body).toEqual({ content: 'What is this?', model: 'm1', reasoning: null, webSearch: true });
        });

        it('ids the server already took (lost reply): the next retry sends the text alone', () => {
            sendWithFile().flush([stored]);
            events.error(new ChatStreamError('Cannot reach the server.', 0));
            session.retry(last().key, null, 'm1', OPEN);
            events.error(new ChatStreamError('already sent', 400, 'INVALID_ATTACHMENT'));
            session.retry(last().key, null, 'm1', OPEN);
            expect(stream.stream.mock.lastCall![1]).not.toHaveProperty('attachmentIds');
        });
    });

    it('toView defaults sources to [] and keeps the reasoning level', () => {
        const stored: Message = { _id: 'y', conversationId: 'c', role: 'assistant', content: 'a', reasoning: 'low', status: 'complete', createdAt: '', updatedAt: '' };
        expect(toView(stored).reasoning).toBe('low');
        const view = toView({ _id: 'x', conversationId: 'c', role: 'assistant', content: 'a', status: 'complete', createdAt: '', updatedAt: '' });
        expect(view).toMatchObject({ key: 'x', id: 'x', sources: [] });
        const attachments = [{ _id: 'f', name: 'a.pdf', mimeType: 'application/pdf', size: 1 }];
        expect(toView({ ...stored, role: 'user', attachments }).attachments).toEqual(attachments);
    });
});
