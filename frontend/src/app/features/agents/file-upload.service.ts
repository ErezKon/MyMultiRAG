import { type HttpEvent, HttpEventType } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, concat, defer, filter, map } from 'rxjs';
import { AgentsApi } from '../../core/api/agents.api';
import type { Agent } from '../../core/models';
import { inBatches } from './agent-files.util';

/** Upload progress as the UI needs it: a percentage, then the updated agent once per batch. */
export type UploadUpdate =
    | { kind: 'progress'; percent: number }
    | { kind: 'done'; agent: Agent };

/** Uploads files to an agent and turns `HttpClient` events into `UploadUpdate`s. */
@Injectable({ providedIn: 'root' })
export class FileUploadService {
    private readonly api = inject(AgentsApi);

    /**
     * Upload `files` in consecutive requests of at most `batchSize` files (the server's
     * `maxFilesPerUpload`). `percent` covers all batches, weighted by file size; each finished
     * batch emits `done` with the agent returned by the server. Errors end the stream.
     */
    upload(agentId: string, files: readonly File[], batchSize: number): Observable<UploadUpdate> {
        const totalBytes = files.reduce((sum, f) => sum + f.size, 0) || 1;
        let bytesBefore = 0;
        const requests = inBatches(files, batchSize).map((batch) => {
            const batchBytes = batch.reduce((sum, f) => sum + f.size, 0);
            return defer(() => {
                const offset = bytesBefore;
                bytesBefore += batchBytes;
                return this.api.uploadFiles(agentId, batch).pipe(
                    map((event) => toUpdate(event)),
                    filter((u): u is UploadUpdate => u !== null),
                    map((u) =>
                        u.kind === 'progress'
                            ? { kind: 'progress' as const, percent: Math.round(((offset + (u.percent / 100) * batchBytes) / totalBytes) * 100) }
                            : u,
                    ),
                );
            });
        });
        return concat(...requests);
    }
}

/**
 * One `HttpEvent` → an update for a single request: `Sent` = 0 %, `UploadProgress` = loaded/total
 * (100 % at most; skipped when the total is unknown), `Response` = done with the body; other events
 * (headers, download progress) → `null`.
 */
export function toUpdate(event: HttpEvent<Agent>): UploadUpdate | null {
    switch (event.type) {
        case HttpEventType.Sent:
            return { kind: 'progress', percent: 0 };
        case HttpEventType.UploadProgress:
            if (!event.total) return null;
            return { kind: 'progress', percent: Math.min(100, Math.round((event.loaded / event.total) * 100)) };
        case HttpEventType.Response:
            return event.body ? { kind: 'done', agent: event.body } : null;
        default:
            return null;
    }
}
