import { BreakpointObserver } from '@angular/cdk/layout';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { User } from '../../core/models';
import { Shell } from './shell';

describe('Shell', () => {
    const logout = vi.fn().mockResolvedValue(undefined);

    function render(narrow: boolean, user: User | null): HTMLElement {
        TestBed.configureTestingModule({
            imports: [Shell],
            providers: [
                provideRouter([]),
                { provide: AuthService, useValue: { user: signal(user), logout } },
                { provide: BreakpointObserver, useValue: { observe: () => of({ matches: narrow, breakpoints: {} }) } },
            ],
        });
        const fixture = TestBed.createComponent(Shell);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    const user: User = { email: 'dana@example.com', name: 'Dana Cohen', picture: '' };

    beforeEach(() => logout.mockClear());

    it('wide: brand, toolbar nav links and the initials avatar', () => {
        const el = render(false, user);
        expect(el.querySelector('.brand')?.textContent).toContain('MyMultiRAG');
        const links = Array.from(el.querySelectorAll('nav.nav a')).map((a) => a.textContent?.replace(/\s+/g, ' ').trim());
        expect(links).toEqual(['chat Chat', 'smart_toy Agents', 'memory Models']);
        expect(el.querySelector('[aria-label="Open navigation"]')).toBeNull();
        expect(el.querySelector('.initials')?.textContent).toBe('DC');
        expect(el.querySelector('router-outlet')).not.toBeNull();
    });

    it('narrow: nav links move into the drawer behind a menu button', () => {
        const el = render(true, user);
        expect(el.querySelector('nav.nav')).toBeNull();
        expect(el.querySelector('[aria-label="Open navigation"]')).not.toBeNull();
        expect(el.querySelectorAll('mat-nav-list a')).toHaveLength(3);
    });

    it('shows the Google picture when present and no avatar when signed out', () => {
        expect(render(false, { ...user, picture: 'https://example.com/p.png' }).querySelector('img.avatar')).not.toBeNull();
        TestBed.resetTestingModule();
        expect(render(false, null).querySelector('.avatar-button')).toBeNull();
    });

    it('the account menu shows name/email and signs out', async () => {
        const el = render(false, user);
        (el.querySelector('.avatar-button') as HTMLButtonElement).click();
        await new Promise((r) => setTimeout(r));
        const menu = document.querySelector('.mat-mdc-menu-panel') as HTMLElement;
        expect(menu.textContent).toContain('Dana Cohen');
        expect(menu.textContent).toContain('dana@example.com');
        const signOut = Array.from(menu.querySelectorAll('button')).find((b) => b.textContent?.includes('Sign out'))!;
        signOut.click();
        expect(logout).toHaveBeenCalled();
    });
});
