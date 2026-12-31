import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { User } from '../models';
import { silentErrors } from './http-context';

/** `/api/auth/*`. `me` and `google` are silent: the auth service and login page handle their errors. */
@Injectable({ providedIn: 'root' })
export class AuthApi {
    private readonly http = inject(HttpClient);

    /** Current session user, or a 401 error. */
    me(): Observable<User> {
        return this.http.get<User>('/api/auth/me', { context: silentErrors() });
    }

    /** Exchange a Google ID token for the session cookie. 403 = account not allowed. */
    google(credential: string): Observable<User> {
        return this.http.post<User>('/api/auth/google', { credential }, { context: silentErrors() });
    }

    logout(): Observable<void> {
        return this.http.post<void>('/api/auth/logout', null, { context: silentErrors() });
    }
}
