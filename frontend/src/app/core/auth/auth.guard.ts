import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Allows the route when a session exists; otherwise redirects to `/login?returnUrl=…`. */
export const authGuard: CanActivateFn = async (_route, state) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const user = auth.user() ?? (await auth.loadMe());
    if (user) return true;
    return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** For `/login`: an already signed-in user is sent to the app instead. */
export const guestGuard: CanActivateFn = async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const user = auth.user() ?? (await auth.loadMe());
    return user ? router.createUrlTree(['/chat']) : true;
};
