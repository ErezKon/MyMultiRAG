import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { type Observable, shareReplay } from 'rxjs';
import type { Health, PublicConfig } from '../models';

/** `/api/config/public` (fetched once per page load and cached) and `/api/health`. */
@Injectable({ providedIn: 'root' })
export class ConfigApi {
    private readonly http = inject(HttpClient);
    private publicConfig$?: Observable<PublicConfig>;

    /** Runtime settings; the first successful response is shared by every later subscriber. */
    getPublic(): Observable<PublicConfig> {
        if (!this.publicConfig$) {
            const request$ = this.http.get<PublicConfig>('/api/config/public').pipe(shareReplay(1));
            this.publicConfig$ = request$;
            // Do not cache a failure: the next call retries.
            request$.subscribe({ error: () => (this.publicConfig$ = undefined) });
        }
        return this.publicConfig$;
    }

    health(): Observable<Health> {
        return this.http.get<Health>('/api/health');
    }
}
