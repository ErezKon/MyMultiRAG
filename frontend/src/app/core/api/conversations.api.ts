import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
    Attachment,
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

    /** The caller's conversations, newest first; `agentId: 'none'` lists the open chats. */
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

    /** Upload files to an open chat; they are sent with a message by their ids. */
    uploadAttachments(conversationId: string, files: readonly File[], options: RequestOptions = {}): Observable<Attachment[]> {
        const form = new FormData();
        for (const file of files) form.append('files', file, file.name);
        return this.http.post<Attachment[]>(this.attachmentsUrl(conversationId), form, options);
    }

    /** Delete an attachment that was not sent yet. */
    deleteAttachment(conversationId: string, id: string): Observable<void> {
        return this.http.delete<void>(`${this.attachmentsUrl(conversationId)}/${encodeURIComponent(id)}`);
    }

    /** URL of the file itself (shown inline by the browser). */
    attachmentUrl(conversationId: string, id: string): string {
        return `${this.attachmentsUrl(conversationId)}/${encodeURIComponent(id)}/download`;
    }

    private attachmentsUrl(conversationId: string): string {
        return `/api/conversations/${encodeURIComponent(conversationId)}/attachments`;
    }

    /** URL for the chat stream (used by the chat feature's `fetch`). */
    messagesUrl(id: string): string {
        return `/api/conversations/${encodeURIComponent(id)}/messages`;
    }
}
