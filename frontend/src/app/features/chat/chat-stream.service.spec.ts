import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { ChatEvent } from '../../core/models';
import { AuthService } from '../../core/auth/auth.service';
import { ChatStreamError, ChatStreamService } from './chat-stream.service';

const encoder = new TextEncoder();

/** A controllable SSE response body. */
function sseBody(): { stream: ReadableStream<Uint8Array>; push: (text: string) => void; close: () => void } {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    return { stream, push: (t) => controller.enqueue(encoder.encode(t)), close: () => controller.close() };
}

const sseHeaders = { 'Content-Type': 'text/event-stream; charset=utf-8' };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('ChatStreamService', () => {
    let service: ChatStreamService;
    let fetchMock: ReturnType<typeof vi.fn>;
    const auth = { clear: vi.fn() };

    beforeEach(() => {
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        auth.clear.mockReset();
        TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: auth }] });
        service = TestBed.inject(ChatStreamService);
    });

    afterEach(() => vi.unstubAllGlobals());

    /** Subscribe and collect everything. */
    function collect(id = 'c1') {
        const result = { events: [] as ChatEvent[], error: null as ChatStreamError | null, completed: false };
        const sub = service.stream(id, { content: 'שאלה', model: 'm1' }).subscribe({
            next: (e) => result.events.push(e),
            error: (e: ChatStreamError) => (result.error = e),
            complete: () => (result.completed = true),
        });
        return { result, sub };
    }

    it('POSTs with the session cookie and streams parsed events as they arrive', async () => {
        const body = sseBody();
        fetchMock.mockResolvedValue(new Response(body.stream, { headers: sseHeaders }));
        const { result } = collect('c 1');

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('/api/conversations/c%201/messages');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('same-origin');
        expect(JSON.parse(init.body as string)).toEqual({ content: 'שאלה', model: 'm1' });
        expect(init.signal).toBeInstanceOf(AbortSignal);

        body.push('event: start\ndata: {"userMessageId":"u1"}\n\nevent: token\ndata: {"te');
        await tick();
        expect(result.events).toEqual([{ type: 'start', data: { userMessageId: 'u1' } }]);
        body.push('xt":"שלום"}\n\n: ping\n\nevent: done\ndata: {"messageId":"m1"}\n\n');
        body.close();
        await tick();
        await tick();
        expect(result.events.map((e) => e.type)).toEqual(['start', 'token', 'done']);
        expect(result.events[1]).toEqual({ type: 'token', data: { text: 'שלום' } });
        expect(result.completed).toBe(true);
    });

    it('unsubscribing aborts the fetch (Stop)', async () => {
        const body = sseBody();
        fetchMock.mockResolvedValue(new Response(body.stream, { headers: sseHeaders }));
        const { result, sub } = collect();
        await tick();
        const signal = (fetchMock.mock.calls[0][1] as RequestInit).signal!;
        expect(signal.aborted).toBe(false);
        sub.unsubscribe();
        expect(signal.aborted).toBe(true);
        await tick();
        expect(result.error).toBeNull();
    });

    it('a JSON error before the stream becomes a ChatStreamError with the server message', async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ error: { code: 'CONVERSATION_BUSY', message: 'An answer is already running' } }), {
                status: 409,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        const { result } = collect();
        await tick();
        await tick();
        expect(result.error).toBeInstanceOf(ChatStreamError);
        expect(result.error?.message).toBe('An answer is already running');
        expect(result.error?.status).toBe(409);
        expect(result.error?.code).toBe('CONVERSATION_BUSY');
        expect(auth.clear).not.toHaveBeenCalled();
    });

    it('HTTP 401 clears the session and goes to /login', async () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ error: { code: 'NOT_AUTHENTICATED', message: 'Sign in' } }), { status: 401 }),
        );
        const { result } = collect();
        await tick();
        await tick();
        expect(auth.clear).toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/' } });
        expect(result.error?.status).toBe(401);
    });

    it('a non-JSON 502 and a network failure get readable messages', async () => {
        fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }));
        const first = collect();
        await tick();
        await tick();
        expect(first.result.error?.message).toContain('not available right now');

        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        const second = collect();
        await tick();
        expect(second.result.error?.message).toContain('Cannot reach the server');
        expect(second.result.error?.status).toBe(0);
    });

    it('a connection that breaks mid-stream errors with "interrupted"', async () => {
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const stream = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
        fetchMock.mockResolvedValue(new Response(stream, { headers: sseHeaders }));
        const { result } = collect();
        await tick();
        controller.enqueue(encoder.encode('event: token\ndata: {"text":"a"}\n\n'));
        await tick();
        controller.error(new Error('reset'));
        await tick();
        await tick();
        expect(result.events).toHaveLength(1);
        expect(result.error?.message).toBe('The connection was interrupted.');
    });
});
