import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

import { NARROW_QUERY } from '../breakpoints';

export { NARROW_QUERY };

interface NavLink {
    path: string;
    label: string;
    icon: string;
}

/**
 * App chrome for signed-in pages: top toolbar (name, nav links, avatar menu) and the routed
 * content. On narrow screens the nav links move into a sidenav opened by the menu button.
 */
@Component({
    selector: 'app-shell',
    // Outline form fields for every page inside the shell. Provided here (lazy) rather than in
    // app.config so the form-field module stays out of the initial bundle.
    providers: [{ provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } }],
    imports: [
        RouterOutlet,
        RouterLink,
        RouterLinkActive,
        MatToolbarModule,
        MatSidenavModule,
        MatListModule,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatDividerModule,
        MatTooltipModule,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './shell.html',
    styleUrl: './shell.scss',
})
export class Shell {
    private readonly auth = inject(AuthService);

    protected readonly user = this.auth.user;
    protected readonly narrow = toSignal(
        inject(BreakpointObserver).observe(NARROW_QUERY).pipe(map((state) => state.matches)),
        { initialValue: false },
    );
    protected readonly drawerOpen = signal(false);
    protected readonly avatarFailed = signal(false);

    protected readonly links: readonly NavLink[] = [
        { path: '/chat', label: 'Chat', icon: 'chat' },
        { path: '/agents', label: 'Agents', icon: 'smart_toy' },
        { path: '/models', label: 'Models', icon: 'memory' },
    ];

    protected initials(): string {
        const user = this.user();
        const source = (user?.name || user?.email || '?').trim();
        const parts = source.split(/\s+/).filter(Boolean);
        const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : source.slice(0, 1);
        return letters.toUpperCase();
    }

    protected logout(): void {
        void this.auth.logout();
    }
}
