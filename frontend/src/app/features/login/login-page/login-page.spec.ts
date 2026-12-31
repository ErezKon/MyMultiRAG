import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { ConfigApi } from '../../../core/api/config.api';
import { AuthService } from '../../../core/auth/auth.service';
import { GoogleApisService } from '../../../core/google/google-apis.service';
import type { CredentialResponse } from '../../../core/google/google-types';
import { LoginPage, NOT_ALLOWED_MESSAGE, loginErrorMessage } from './login-page';

describe('loginErrorMessage', () => {
    it('403 EMAIL_NOT_ALLOWED → clear "not allowed" message', () => {
        const err = new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'EMAIL_NOT_ALLOWED', message: 'This email is not allowed' } },
        });
        expect(loginErrorMessage(err)).toBe(NOT_ALLOWED_MESSAGE);
        expect(NOT_ALLOWED_MESSAGE).toContain('This Google account is not allowed');
    });

    it('403 without a body is still "not allowed"', () => {
        expect(loginErrorMessage(new HttpErrorResponse({ status: 403 }))).toBe(NOT_ALLOWED_MESSAGE);
    });

    it('403 EMAIL_NOT_VERIFIED keeps the server explanation', () => {
        const err = new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Your Google email is not verified' } },
        });
        expect(loginErrorMessage(err)).toBe('Your Google email is not verified');
    });

    it('other HTTP errors use the backend message', () => {
        const err = new HttpErrorResponse({
            status: 429,
            error: { error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts' } },
        });
        expect(loginErrorMessage(err)).toBe('Too many sign-in attempts');
    });

    it('non-HTTP failures get a generic message', () => {
        expect(loginErrorMessage(new Error('boom'))).toBe('Sign-in failed. Please try again.');
    });
});

describe('LoginPage', () => {
    const navigateByUrl = vi.fn().mockResolvedValue(true);
    const loginWithCredential = vi.fn();
    let callback: ((r: CredentialResponse) => void) | undefined;
    const renderButton = vi.fn();
    const google = {
        loadIdentity: vi.fn(async () => ({
            accounts: {
                id: {
                    initialize: (cfg: { callback: (r: CredentialResponse) => void }) => (callback = cfg.callback),
                    renderButton,
                    disableAutoSelect: vi.fn(),
                },
            },
        })),
    };

    let fixture: ReturnType<typeof TestBed.createComponent<LoginPage>>;

    async function render(clientId: string, returnUrl: string | null = null): Promise<HTMLElement> {
        TestBed.configureTestingModule({
            imports: [LoginPage],
            providers: [
                { provide: ConfigApi, useValue: { getPublic: () => of({ googleClientId: clientId }) } },
                { provide: GoogleApisService, useValue: google },
                { provide: AuthService, useValue: { loginWithCredential } },
                { provide: Router, useValue: { navigateByUrl } },
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { queryParamMap: convertToParamMap(returnUrl ? { returnUrl } : {}) } },
                },
            ],
        });
        fixture = TestBed.createComponent(LoginPage);
        fixture.detectChanges();
        await fixture.whenStable();
        await new Promise((r) => setTimeout(r));
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    beforeEach(() => {
        vi.clearAllMocks();
        callback = undefined;
    });

    it('explains when GOOGLE_CLIENT_ID is not configured', async () => {
        const el = await render('');
        expect(el.querySelector('.error')?.textContent).toContain('Google sign-in is not configured');
        expect(google.loadIdentity).not.toHaveBeenCalled();
    });

    it('explains when the Google script cannot load', async () => {
        google.loadIdentity.mockRejectedValueOnce(new Error('blocked'));
        const el = await render('client');
        expect(el.querySelector('.error')?.textContent).toContain('Could not load Google sign-in');
    });

    it('renders the Google button and signs in, going to the sanitised returnUrl', async () => {
        await render('client', '/agents/a1');
        expect(renderButton).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ shape: 'pill' }));
        expect(callback).toBeTypeOf('function');
        loginWithCredential.mockResolvedValue({ email: 'x@example.com' });
        await fixture.componentInstance.onCredential({ credential: 'id-token' } as CredentialResponse);
        expect(loginWithCredential).toHaveBeenCalledWith('id-token');
        expect(navigateByUrl).toHaveBeenCalledWith('/agents/a1');
    });

    it('ignores an absolute returnUrl and shows the 403 message', async () => {
        const el = await render('client', '//evil.example.com');
        loginWithCredential.mockResolvedValueOnce({});
        await fixture.componentInstance.onCredential({ credential: 't' } as CredentialResponse);
        expect(navigateByUrl).toHaveBeenCalledWith('/chat');

        loginWithCredential.mockRejectedValueOnce(new HttpErrorResponse({ status: 403 }));
        await fixture.componentInstance.onCredential({ credential: 't' } as CredentialResponse);
        fixture.detectChanges();
        expect(el.querySelector('.error')?.textContent).toContain(NOT_ALLOWED_MESSAGE);
    });
});
