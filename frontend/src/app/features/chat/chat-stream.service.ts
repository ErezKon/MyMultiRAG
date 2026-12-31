import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable } from 'rxjs';
import { ConversationsApi } from '../../core/api/conversations.api';
import { AuthService } from '../../core/auth/auth.service';
import { type ChatEvent, type SendMessageRequest, isApiError } from '../../core/models';
import { SseParser } from './sse-parser';

/** A chat request that failed before or during the stream. `status` 0 = network failure. */
export class ChatStreamError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string,
    ) {
        super(message);
        this.name = 'ChatStreamError';
    }
}

/**
 * Sends a chat message and streams the answer (`POST /api/conversations/:id/messages`, SSE).
 * `EventSource` cannot POST, so this uses `fetch` + `ReadableStream` with the session cookie
 * (`credentials: 'same-origin'`). Unsubscribing aborts the request; the backend then stores the
 * answer so far as `partial`. A lost session (401) goes to `/login`, as the HTTP interceptor does.
 */
@Injectable({ providedIn: 'root' })
export class ChatStreamService {
    private readonly api = inject(ConversationsApi);
    private readonly auth = inject(AuthService);
    private readonly router = inject(Router);

    stream(conversationId: string, body: SendMessageRequest): Observable<ChatEvent> {
        return new Observable<ChatEvent>((subscriber) => {
            const controller = new AbortController();
            const run = async (): Promise<void> => {
                let response: Response;
                try {
                    response = await fetch(this.api.messagesUrl(conversationId), {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
                        body: JSON.stringify(body),
                        signal: controller.signal,
                    });
                } catch {
                    throw new ChatStreamError('Cannot reach the server. Check your connection and try again.', 0);
                }
                const type = response.headers.get('content-type') ?? '';
                if (!response.ok || !type.includes('text/event-stream') || !response.body) {
                    throw await this.httpError(response);
                }
                const reader = response.body.getReader();
                const parser = new SseParser();
                try {
                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        for (const event of parser.push(value)) subscriber.next(event);
                    }
                } catch {
                    throw new ChatStreamError('The connection was interrupted.', 0);
                }
                for (const event of parser.end()) subscriber.next(event);
                subscriber.complete();
            };
            run().catch((err: unknown) => {
                if (controller.signal.aborted) return; // stopped by the user: the subscriber is gone
                subscriber.error(err instanceof ChatStreamError ? err : new ChatStreamError(String(err), 0));
            });
            return () => controller.abort();
        });
    }

    /** Map a non-stream response to an error with the A5 message; a lost session → `/login`. */
    private async httpError(response: Response): Promise<ChatStreamError> {
        let body: unknown = null;
        try {
            body = await response.json();
        } catch {
            // not JSON (e.g. a 502 page from nginx)
        }
        const code = isApiError(body) ? body.error.code : undefined;
        if (response.status === 401 || (response.status === 403 && code === 'EMAIL_NOT_ALLOWED')) {
            this.auth.clear();
            void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
        }
        if (isApiError(body)) return new ChatStreamError(body.error.message, response.status, code);
        if (response.status >= 502 && response.status <= 504) {
            return new ChatStreamError('The server is not available right now. Please try again shortly.', response.status);
        }
        return new ChatStreamError(`Request failed (${response.status}).`, response.status);
    }
}
