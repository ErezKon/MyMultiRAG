import { HttpClient, type HttpContext, type HttpEvent } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
    Agent,
    CreateAgentRequest,
    DriveImportRequest,
    DriveImportResponse,
    UpdateAgentRequest,
} from '../models';

/** Per-request options; pass `{ context: silentErrors() }` when the caller shows the error itself. */
export interface RequestOptions {
    context?: HttpContext;
}

/** `/api/agents` and their files. */
@Injectable({ providedIn: 'root' })
export class AgentsApi {
    private readonly http = inject(HttpClient);

    /** All agents (with files), sorted by name. */
    list(): Observable<Agent[]> {
        return this.http.get<Agent[]>('/api/agents');
    }

    get(id: string, options: RequestOptions = {}): Observable<Agent> {
        return this.http.get<Agent>(`/api/agents/${enc(id)}`, options);
    }

    create(body: CreateAgentRequest, options: RequestOptions = {}): Observable<Agent> {
        return this.http.post<Agent>('/api/agents', body, options);
    }

    update(id: string, body: UpdateAgentRequest, options: RequestOptions = {}): Observable<Agent> {
        return this.http.patch<Agent>(`/api/agents/${enc(id)}`, body, options);
    }

    /** Deletes the agent, its files and every conversation with it. */
    delete(id: string): Observable<void> {
        return this.http.delete<void>(`/api/agents/${enc(id)}`);
    }

    /** Multipart upload (field `files`), with upload progress events. */
    uploadFiles(id: string, files: readonly File[]): Observable<HttpEvent<Agent>> {
        const form = new FormData();
        for (const file of files) form.append('files', file, file.name);
        return this.http.post<Agent>(`/api/agents/${enc(id)}/files`, form, {
            reportProgress: true,
            observe: 'events',
        });
    }

    /** Server downloads the picked files; per-file failures come back in `failed`. */
    importFromDrive(id: string, body: DriveImportRequest): Observable<DriveImportResponse> {
        return this.http.post<DriveImportResponse>(`/api/agents/${enc(id)}/files/drive`, body);
    }

    deleteFile(id: string, fileId: string): Observable<void> {
        return this.http.delete<void>(`/api/agents/${enc(id)}/files/${enc(fileId)}`);
    }

    reindexFile(id: string, fileId: string): Observable<Agent> {
        return this.http.post<Agent>(`/api/agents/${enc(id)}/files/${enc(fileId)}/reindex`, null);
    }

    /** Same-origin URL of the original file (opens inline; the session cookie authorises it). */
    downloadUrl(id: string, fileId: string): string {
        return `/api/agents/${enc(id)}/files/${enc(fileId)}/download`;
    }
}

function enc(segment: string): string {
    return encodeURIComponent(segment);
}
