import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { User } from '../models';
import { AuthService } from './auth.service';

const USER: User = { email: 'erez@example.com', name: 'Erez', picture: '' };

describe('AuthService', () => {
    let auth: AuthService;
    let http: HttpTestingController;
    let navigateByUrl: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        navigateByUrl = vi.fn().mockResolvedValue(true);
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: Router, useValue: { navigateByUrl } },
            ],
        });
        auth = TestBed.inject(AuthService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('loadMe() sets the user from GET /api/auth/me', async () => {
        const result = auth.loadMe();
        http.expectOne({ method: 'GET', url: '/api/auth/me' }).flush(USER);
        expect(await result).toEqual(USER);
        expect(auth.user()).toEqual(USER);
        expect(auth.isSignedIn()).toBe(true);
    });

    it('loadMe() resolves null on 401 and allows a retry', async () => {
        const first = auth.loadMe();
        http.expectOne('/api/auth/me').flush(
            { error: { code: 'NOT_AUTHENTICATED', message: 'Please sign in' } },
            { status: 401, statusText: 'Unauthorized' },
        );
        expect(await first).toBeNull();
        expect(auth.user()).toBeNull();

        const second = auth.loadMe();
        http.expectOne('/api/auth/me').flush(USER);
        expect(await second).toEqual(USER);
    });

    it('concurrent loadMe() calls share one request', async () => {
        const a = auth.loadMe();
        const b = auth.loadMe();
        http.expectOne('/api/auth/me').flush(USER);
        expect(await a).toEqual(USER);
        expect(await b).toEqual(USER);
    });

    it('loginWithCredential() posts the credential and stores the user', async () => {
        const result = auth.loginWithCredential('id-token');
        const req = http.expectOne({ method: 'POST', url: '/api/auth/google' });
        expect(req.request.body).toEqual({ credential: 'id-token' });
        req.flush(USER);
        expect(await result).toEqual(USER);
        expect(auth.user()).toEqual(USER);
        // No extra /me request afterwards.
        expect(await auth.loadMe()).toEqual(USER);
    });

    it('loginWithCredential() rejects with the 403 error and keeps the user empty', async () => {
        const result = auth.loginWithCredential('id-token');
        http.expectOne('/api/auth/google').flush(
            { error: { code: 'EMAIL_NOT_ALLOWED', message: 'not allowed' } },
            { status: 403, statusText: 'Forbidden' },
        );
        await expect(result).rejects.toMatchObject({ status: 403 });
        expect(auth.user()).toBeNull();
    });

    it('logout() posts, clears the user and navigates to /login (even if the call fails)', async () => {
        const login = auth.loginWithCredential('t');
        http.expectOne('/api/auth/google').flush(USER);
        await login;

        const done = auth.logout();
        http.expectOne({ method: 'POST', url: '/api/auth/logout' }).flush(null, { status: 500, statusText: 'x' });
        await done;
        expect(auth.user()).toBeNull();
        expect(navigateByUrl).toHaveBeenCalledWith('/login');
    });
});
