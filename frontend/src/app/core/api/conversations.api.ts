import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
    Conversation,
    ConversationDetail,
    ConversationListQuery,
    ConversationSummary,
    CreateConversationRequest,
    UpdateConversationRequest,
} from '../models';
import type { RequestOptions } from './agents.api';

/**
 * `/api/conversations` CRUD. Sending a message (`POST /conversations/:id/messages`) is an SSE
 * stream read with `fetch` (EventSource cannot POST): see `features/chat/chat-stream.service.ts`.
 */
@Injectable({ providedIn: 'root' })
export class ConversationsApi {
    private readonly http = inject(HttpClient);

    /** The caller's conversations, newest first. */
    list(query: ConversationListQuery = {}): Observable<ConversationSummary[]> {
        let params = new HttpParams();
        if (query.agentId) params = params.set('agentId', query.agentId);
        if (query.search) params = params.set('search', query.search);
        if (query.limit !== undefined) params = params.set('limit', query.limit);
        return this.http.get<ConversationSummary[]>('/api/conversations', { params });
    }

    create(body: CreateConversationRequest, options: RequestOptions = {}): Observable<Conversation> {
        return this.http.post<Conversation>('/api/conversations', body, options);
    }

    get(id: string, options: RequestOptions = {}): Observable<ConversationDetail> {
        return this.http.get<ConversationDetail>(`/api/conversations/${encodeURIComponent(id)}`, options);
    }

    update(id: string, body: UpdateConversationRequest, options: RequestOptions = {}): Observable<Conversation> {
        return this.http.patch<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, body, options);
    }

    delete(id: string): Observable<void> {
        return this.http.delete<void>(`/api/conversations/${encodeURIComponent(id)}`);
    }

    /** URL for the chat stream (used by the chat feature's `fetch`). */
    messagesUrl(id: string): string {
        return `/api/conversations/${encodeURIComponent(id)}/messages`;
    }
}
