import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { ProviderModels } from '../models';

/** `/api/models`: chat models grouped by provider. */
@Injectable({ providedIn: 'root' })
export class ModelsApi {
    private readonly http = inject(HttpClient);

    list(): Observable<ProviderModels> {
        return this.http.get<ProviderModels>('/api/models');
    }

    /** Fetch the providers' lists now. When that fails the server still answers 200 with the old `refreshedAt`. */
    refresh(): Observable<ProviderModels> {
        return this.http.post<ProviderModels>('/api/models/refresh', {});
    }
}
