import { HttpErrorResponse } from '@angular/common/http';
import {
    ChangeDetectionStrategy,
    Component,
    type ElementRef,
    afterNextRender,
    inject,
    signal,
    viewChild,
} from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ConfigApi } from '../../../core/api/config.api';
import { errorMessage } from '../../../core/auth/auth.interceptor';
import { AuthService } from '../../../core/auth/auth.service';
import { GoogleApisService } from '../../../core/google/google-apis.service';
import type { CredentialResponse } from '../../../core/google/google-types';
import { isApiError } from '../../../core/models';

type LoginState = 'loading' | 'ready' | 'signing-in' | 'unavailable';

export const NOT_ALLOWED_MESSAGE = 'This Google account is not allowed. Ask the administrator to add it.';

/** Sign-in page: renders the official Google button and exchanges the credential for a session. */
@Component({
    selector: 'app-login-page',
    imports: [MatCardModule, MatIconModule, MatProgressSpinnerModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './login-page.html',
    styleUrl: './login-page.scss',
})
export class LoginPage {
    private readonly auth = inject(AuthService);
    private readonly configApi = inject(ConfigApi);
    private readonly google = inject(GoogleApisService);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);

    private readonly buttonSlot = viewChild.required<ElementRef<HTMLElement>>('googleButton');

    protected readonly state = signal<LoginState>('loading');
    protected readonly error = signal<string | null>(null);

    constructor() {
        afterNextRender(() => void this.setUp());
    }

    private async setUp(): Promise<void> {
        try {
            const config = await firstValueFrom(this.configApi.getPublic());
            if (!config.googleClientId) {
                this.fail('Google sign-in is not configured on the server (GOOGLE_CLIENT_ID is empty).');
                return;
            }
            const google = await this.google.loadIdentity();
            google.accounts.id.initialize({
                client_id: config.googleClientId,
                callback: (response) => void this.onCredential(response),
                cancel_on_tap_outside: true,
            });
            const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
            google.accounts.id.renderButton(this.buttonSlot().nativeElement, {
                type: 'standard',
                theme: dark ? 'filled_black' : 'outline',
                size: 'large',
                text: 'signin_with',
                shape: 'pill',
            });
            this.state.set('ready');
        } catch (err) {
            this.fail(
                err instanceof HttpErrorResponse
                    ? errorMessage(err)
                    : 'Could not load Google sign-in. Check your connection (or ad blocker) and reload.',
            );
        }
    }

    /** Called by Google with the ID token after the user picks an account. */
    async onCredential(response: CredentialResponse): Promise<void> {
        this.error.set(null);
        this.state.set('signing-in');
        try {
            await this.auth.loginWithCredential(response.credential);
            await this.router.navigateByUrl(this.returnUrl());
        } catch (err) {
            this.state.set('ready');
            this.error.set(loginErrorMessage(err));
        }
    }

    private returnUrl(): string {
        const url = this.route.snapshot.queryParamMap.get('returnUrl');
        // Only same-app paths (no protocol-relative or absolute URLs).
        return url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/login') ? url : '/chat';
    }

    private fail(message: string): void {
        this.state.set('unavailable');
        this.error.set(message);
    }
}

/** Message for a failed `POST /auth/google`. */
export function loginErrorMessage(err: unknown): string {
    if (!(err instanceof HttpErrorResponse)) return 'Sign-in failed. Please try again.';
    if (err.status === 403) {
        const code = isApiError(err.error) ? err.error.error.code : '';
        return code === 'EMAIL_NOT_VERIFIED' ? err.error.error.message : NOT_ALLOWED_MESSAGE;
    }
    return errorMessage(err);
}
