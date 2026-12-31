import { HttpContext, HttpContextToken } from '@angular/common/http';

/**
 * When true, the error interceptor does not show a snackbar for this request (the caller shows the
 * error itself) and does not redirect to `/login` on 401.
 */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);

/** Shorthand for `{ context: silentErrors() }` on requests whose errors the caller handles. */
export function silentErrors(): HttpContext {
    return new HttpContext().set(SILENT_ERRORS, true);
}

/**
 * HTTP statuses (0 = network failure) for which the interceptor shows no snackbar because the caller
 * handles them; unlike `SILENT_ERRORS`, a lost session (401) still redirects to `/login`.
 */
export const QUIET_STATUSES = new HttpContextToken<readonly number[]>(() => []);

/** Shorthand for `{ context: quietErrors(404, 409) }`. */
export function quietErrors(...statuses: number[]): HttpContext {
    return new HttpContext().set(QUIET_STATUSES, statuses);
}
