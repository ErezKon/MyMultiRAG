import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { QUIET_STATUSES, SILENT_ERRORS } from '../api/http-context';
import { isApiError } from '../models';
import { NotifyService } from '../notify/notify.service';
import { AuthService } from './auth.service';

/**
 * Central `/api` error handling:
 * - 401, or 403 `EMAIL_NOT_ALLOWED` (session of an email that was removed from the allow-list)
 *   → forget the user and go to `/login` (keeping the current URL as `returnUrl`);
 * - any other error → a snackbar with the backend's `error.message`.
 * Requests marked with `SILENT_ERRORS` are left to the caller; `QUIET_STATUSES` only suppresses the
 * snackbar for the listed statuses. The error is always re-thrown.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const notify = inject(NotifyService);

    return next(req).pipe(
        catchError((err: unknown) => {
            if (err instanceof HttpErrorResponse && !req.context.get(SILENT_ERRORS)) {
                if (isSessionLost(err)) {
                    auth.clear();
                    if (!router.url.startsWith('/login')) {
                        void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
                    }
                } else if (!req.context.get(QUIET_STATUSES).includes(err.status)) {
                    notify.error(errorMessage(err));
                }
            }
            return throwError(() => err);
        }),
    );
};

function isSessionLost(err: HttpErrorResponse): boolean {
    if (err.status === 401) return true;
    return err.status === 403 && isApiError(err.error) && err.error.error.code === 'EMAIL_NOT_ALLOWED';
}

/** Human-readable message for an HTTP error: the A5 `error.message` when present. */
export function errorMessage(err: HttpErrorResponse): string {
    if (isApiError(err.error)) return err.error.error.message;
    if (err.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err.status === 413) return 'The upload is too large.';
    if (err.status === 502 || err.status === 503 || err.status === 504) {
        return 'The server is not available right now. Please try again shortly.';
    }
    return `Request failed (${err.status}${err.statusText ? ` ${err.statusText}` : ''}).`;
}
