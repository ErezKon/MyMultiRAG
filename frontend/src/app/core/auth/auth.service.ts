import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthApi } from '../api/auth.api';
import type { User } from '../models';

/** Session state. The session itself is an httpOnly cookie; this only mirrors `GET /auth/me`. */
@Injectable({ providedIn: 'root' })
export class AuthService {
    private readonly api = inject(AuthApi);
    private readonly router = inject(Router);

    private readonly userState = signal<User | null>(null);
    /** The signed-in user, or `null`. */
    readonly user = this.userState.asReadonly();
    readonly isSignedIn = computed(() => this.userState() !== null);

    private meRequest: Promise<User | null> | null = null;

    /**
     * Ask the backend who is signed in. Resolves to `null` on 401/403 (or any failure) — it
     * never rejects. Concurrent and repeated calls share one request until `clear()`/`logout()`.
     */
    loadMe(): Promise<User | null> {
        this.meRequest ??= firstValueFrom(this.api.me()).then(
            (user) => {
                this.userState.set(user);
                return user;
            },
            () => {
                this.userState.set(null);
                this.meRequest = null; // a later navigation may retry
                return null;
            },
        );
        return this.meRequest;
    }

    /**
     * Exchange a Google ID token for a session. Rejects with the `HttpErrorResponse`
     * (403 = the account is not on the allow-list) so the login page can explain it.
     */
    async loginWithCredential(credential: string): Promise<User> {
        const user = await firstValueFrom(this.api.google(credential));
        this.userState.set(user);
        this.meRequest = Promise.resolve(user);
        return user;
    }

    /** End the session on the server (best effort), forget the user and go to `/login`. */
    async logout(): Promise<void> {
        try {
            await firstValueFrom(this.api.logout());
        } catch (err) {
            if (!(err instanceof HttpErrorResponse)) throw err;
            // The cookie may already be gone; the local state is cleared either way.
        }
        this.clear();
        await this.router.navigateByUrl('/login');
    }

    /** Forget the user locally (e.g. after a 401 from any API call). */
    clear(): void {
        this.userState.set(null);
        this.meRequest = null;
    }
}
