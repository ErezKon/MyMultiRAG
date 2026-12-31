import type { Response } from 'express';

/** SSE event types of `POST /conversations/:id/messages` (A5). */
export type SseEventType = 'start' | 'token' | 'tool' | 'sources' | 'title' | 'done' | 'error';

export interface SseStream {
    /** Write `event: <type>\ndata: <one-line JSON>\n\n` (no-op once the connection is gone). */
    send(type: SseEventType, data: unknown): void;
    /** Write an SSE comment line (`: <text>`), e.g. a keep-alive ping. */
    comment(text: string): void;
    /** Stop pinging and end the response. */
    close(): void;
    /** `false` once the client disconnected or the stream was closed. */
    readonly open: boolean;
}

/**
 * Switch the response to an SSE stream: A5 headers, `flushHeaders()`, and a `: ping` comment every
 * `pingMs` (15 s) so proxies keep the connection open while the model is thinking.
 */
export function openSse(res: Response, pingMs = 15_000): SseStream {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const writable = () => !res.writableEnded && !res.destroyed;
    const write = (chunk: string) => {
        if (writable()) res.write(chunk);
    };
    const ping = setInterval(() => write(': ping\n\n'), pingMs);
    ping.unref();
    res.on('close', () => clearInterval(ping));

    return {
        send(type, data) {
            // JSON.stringify never emits raw newlines, so `data` is always a single line.
            write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
        },
        comment(text) {
            write(`: ${text.replace(/[\r\n]+/g, ' ')}\n\n`);
        },
        close() {
            clearInterval(ping);
            if (writable()) res.end();
        },
        get open() {
            return writable();
        },
    };
}
