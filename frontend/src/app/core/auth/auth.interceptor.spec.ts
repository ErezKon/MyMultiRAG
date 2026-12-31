import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { quietErrors, silentErrors } from '../api/http-context';
import { NotifyService } from '../notify/notify.service';
import { authInterceptor, errorMessage } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('authInterceptor', () => {
    let http: HttpClient;
    let ctrl: HttpTestingController;
    const notify = { error: vi.fn(), info: vi.fn() };
    const auth = { clear: vi.fn() };
    const router = { url: '/agents/123', navigate: vi.fn().mockResolvedValue(true) };

    beforeEach(() => {
        vi.clearAllMocks();
        router.url = '/agents/123';
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])),
                provideHttpClientTesting(),
                { provide: NotifyService, useValue: notify },
                { provide: AuthService, useValue: auth },
                { provide: Router, useValue: router },
            ],
        });
        http = TestBed.inject(HttpClient);
        ctrl = TestBed.inject(HttpTestingController);
    });

    afterEach(() => ctrl.verify());

    function fail(url: string, status: number, body: string | object, silent = false): Promise<unknown> {
        const result = firstValueFrom(http.get(url, silent ? { context: silentErrors() } : {})).catch((e) => e);
        ctrl.expectOne(url).flush(body, { status, statusText: 'Error' });
        return result;
    }

    it('401 → clears the user and redirects to /login with returnUrl, no snackbar', async () => {
        const err = await fail('/api/agents', 401, { error: { code: 'NOT_AUTHENTICATED', message: 'Please sign in' } });
        expect(err).toBeInstanceOf(HttpErrorResponse);
        expect(auth.clear).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/agents/123' } });
        expect(notify.error).not.toHaveBeenCalled();
    });

    it('403 EMAIL_NOT_ALLOWED (revoked session) is treated like 401', async () => {
        await fail('/api/agents', 403, { error: { code: 'EMAIL_NOT_ALLOWED', message: 'no' } });
        expect(auth.clear).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalled();
    });

    it('does not navigate again when already on /login', async () => {
        router.url = '/login';
        await fail('/api/agents', 401, {});
        expect(auth.clear).toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('other errors → snackbar with the backend error.message, error re-thrown', async () => {
        const err = await fail('/api/agents', 409, { error: { code: 'DUPLICATE_NAME', message: 'An agent named "בית" already exists' } });
        expect((err as HttpErrorResponse).status).toBe(409);
        expect(notify.error).toHaveBeenCalledWith('An agent named "בית" already exists');
        expect(auth.clear).not.toHaveBeenCalled();
    });

    it('falls back to a generic message for non-JSON errors', async () => {
        await fail('/api/agents', 502, '<html>Bad gateway</html>');
        expect(notify.error).toHaveBeenCalledWith('The server is not available right now. Please try again shortly.');
    });

    it('SILENT_ERRORS requests are left to the caller', async () => {
        await fail('/api/auth/me', 401, {}, true);
        await fail('/api/auth/google', 403, { error: { code: 'EMAIL_NOT_ALLOWED', message: 'x' } }, true);
        expect(notify.error).not.toHaveBeenCalled();
        expect(auth.clear).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('quietErrors(...) suppresses the snackbar only for the listed statuses; 401 still redirects', async () => {
        const quiet = (url: string, status: number) => {
            const result = firstValueFrom(http.get(url, { context: quietErrors(404, 409) })).catch((e) => e);
            ctrl.expectOne(url).flush({ error: { code: 'X', message: `status ${status}` } }, { status, statusText: 'Error' });
            return result;
        };
        await quiet('/api/a', 404);
        await quiet('/api/b', 409);
        expect(notify.error).not.toHaveBeenCalled();
        await quiet('/api/c', 500);
        expect(notify.error).toHaveBeenCalledWith('status 500');
        await quiet('/api/d', 401);
        expect(auth.clear).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalled();
    });

    it('successful responses pass through untouched', async () => {
        const result = firstValueFrom(http.get('/api/agents'));
        ctrl.expectOne('/api/agents').flush([]);
        expect(await result).toEqual([]);
        expect(notify.error).not.toHaveBeenCalled();
    });

    it('errorMessage() explains network failures', () => {
        expect(errorMessage(new HttpErrorResponse({ status: 0 }))).toMatch(/Cannot reach the server/);
    });
});
