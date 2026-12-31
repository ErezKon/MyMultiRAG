import { TestBed } from '@angular/core/testing';
import { type ActivatedRouteSnapshot, Router, type RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import type { User } from '../models';
import { authGuard, guestGuard } from './auth.guard';
import { AuthService } from './auth.service';

const USER: User = { email: 'a@b.c', name: 'A', picture: '' };

describe('authGuard / guestGuard', () => {
    let current: User | null;
    const auth = { user: () => current, loadMe: vi.fn<() => Promise<User | null>>() };

    beforeEach(() => {
        current = null;
        auth.loadMe.mockReset();
        TestBed.configureTestingModule({
            providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
        });
    });

    const run = (guard: typeof authGuard, url = '/agents') =>
        TestBed.runInInjectionContext(() =>
            guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
        ) as Promise<boolean | UrlTree>;

    it('allows a known user without a request', async () => {
        current = USER;
        expect(await run(authGuard)).toBe(true);
        expect(auth.loadMe).not.toHaveBeenCalled();
    });

    it('loads the session when unknown', async () => {
        auth.loadMe.mockResolvedValue(USER);
        expect(await run(authGuard)).toBe(true);
    });

    it('redirects to /login with returnUrl when not signed in', async () => {
        auth.loadMe.mockResolvedValue(null);
        const result = await run(authGuard, '/chat/abc');
        const router = TestBed.inject(Router);
        expect(result).toBeInstanceOf(UrlTree);
        expect(router.serializeUrl(result as UrlTree)).toBe('/login?returnUrl=%2Fchat%2Fabc');
    });

    it('guestGuard sends a signed-in user to /chat', async () => {
        auth.loadMe.mockResolvedValue(USER);
        const result = await run(guestGuard);
        expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/chat');
    });

    it('guestGuard lets anonymous users reach /login', async () => {
        auth.loadMe.mockResolvedValue(null);
        expect(await run(guestGuard)).toBe(true);
    });
});
