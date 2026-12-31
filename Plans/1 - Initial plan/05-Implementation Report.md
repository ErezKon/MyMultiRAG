## Phase 5 — Frontend foundation (scaffold, auth, shell, container) — DONE (2026-12-20)

All acceptance items pass:
- `ng build` → zero errors and zero warnings.
- `ng test` → **5 files, 31 tests passed**.
- Three containers healthy.
- `/api/health` through nginx → backend JSON.
- `/agents` → `index.html`.

Real Google sign-in was **not** exercised. `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS` are still empty in `backend/.env`,
so the stack ran with the placeholder override used since Phase 1. The signed-in UI was checked in a headless
browser using a dev session cookie (see Verification).

### Built
- **Scaffold.** Ran `./scripts/node.sh . npx -y @angular/cli@21 new frontend --style=scss --routing --ssr=false
  --skip-git --package-manager=npm --defaults`, using CLI 21.2.34 (`v21-lts`).
  - Installed versions: `@angular/*` 21.2.28, `@angular/build`/`cli` 21.2.34, `typescript` 5.9.3, `vitest` 4.1.12,
    `jsdom` 28.
  - Added: `@angular/material` + `@angular/cdk` 21.2.14, `@fontsource/heebo` 5.3.1, `marked` 18.4.2,
    `dompurify` 3.5.2, and `material-icons` 1.13.14 (see Deviations).
  - `npm audit --omit=dev` → 0 vulnerabilities.
  - Removed from the scaffold: `.vscode/`, the demo `app.html`/`app.scss`/`app.spec.ts`.
  - `.editorconfig`/`.prettierrc` switched to 4-space indentation for TS/HTML/SCSS (A7); JSON stays at 2.
- **App config** (`app.config.ts`):
  - `provideZonelessChangeDetection()` (no zone.js anywhere);
  - `provideRouter(routes, withComponentInputBinding())`;
  - `provideHttpClient(withInterceptors([authInterceptor]))`;
  - outline form fields by default.
- **Theme** (`src/styles.scss`):
  - M3 via `mat.theme`: azure primary, violet tertiary, Heebo for plain and brand type, density 0.
  - Light tokens on `html`; dark tokens under `@media (prefers-color-scheme: dark)`.
  - Heebo 400/500/700 and the Material Icons ligature font are listed in `angular.json` `styles`. They are
    bundled into `media/`, so no font comes from a CDN.
  - `index.html` has `lang="en" dir="ltr"` and `<meta name="color-scheme" content="light dark">`.
- **`core/models/`** mirrors A4/A5 as JSON, with ids and dates as `string`:
  - `Agent`, `AgentFile` (plus `FileStatus`, `FileSource`, `ExtractionMethod`), `CreateAgentRequest`,
    `UpdateAgentRequest`, `DriveFileRef`, `DriveImportRequest`;
  - `Conversation`, `ConversationSummary` (list row with `snippet?`), `ConversationDetail`,
    `ConversationListQuery`, `Create…`/`UpdateConversationRequest`;
  - `Message`, `Source`, `SendMessageRequest`, and a `ChatEvent` discriminated union for the SSE events (Phase 4
    contract);
  - `ProviderModels`, `Provider`, `ModelOption`, `PublicConfig`, `User`, `Health`;
  - `ApiError` with an `isApiError()` guard.
  - Barrel: `core/models/index.ts`.
- **`core/api/`** has one service per resource. All use `HttpClient` with relative `/api/...` URLs and
  `encodeURIComponent` on ids.
  - `AuthApi`: `me`, `google`, `logout`. All three are marked `silentErrors()`.
  - `ConfigApi`: `getPublic()` is cached with `shareReplay(1)`, and a failure is not cached. Also `health()`.
  - `ModelsApi`: `list()`.
  - `AgentsApi`:
    - CRUD;
    - `uploadFiles(id, files)`: multipart field `files`, `reportProgress` with `observe:'events'`;
    - `importFromDrive`, `deleteFile`, `reindexFile`;
    - `downloadUrl()`.
  - `ConversationsApi`: `list({agentId, search, limit})`, `create`, `get`, `update`, `delete`, `messagesUrl()`.
    Streaming itself belongs to Phase 7 (`fetch`).
  - `http-context.ts`: the `SILENT_ERRORS` `HttpContextToken`, plus the `silentErrors()` helper.
- **Auth** (`core/auth/`):
  - `AuthService`:
    - `user` is a readonly signal; `isSignedIn` is computed.
    - `loadMe()` never rejects. Concurrent calls share one request; a failure resets so the next call retries.
    - `loginWithCredential()` rejects with the `HttpErrorResponse`.
    - `logout()` is best-effort `POST`, then clears state and goes to `/login`.
    - `clear()`.
  - `authGuard` → `/login?returnUrl=<url>`. There is also a `guestGuard` on `/login`, which sends signed-in users
    to `/chat`.
  - `authInterceptor`:
    - 401, or 403 `EMAIL_NOT_ALLOWED` (a revoked session) → `auth.clear()`, then navigate to
      `/login?returnUrl=…`. It does not navigate if already on `/login`, and shows no snackbar.
    - Any other error → snackbar showing `error.message`, with fallbacks for status 0, 413 and 502–504.
    - The error is always re-thrown.
    - Requests marked `SILENT_ERRORS` are skipped.
  - `NotifyService` wraps `MatSnackBar`; errors use the `app-snack-error` style.
- **Login page** (`features/login/login.page.ts`; since the Phase 6 follow-up: `features/login/login-page/login-page.ts`):
  1. Loads `/api/config/public`.
  2. Loads GIS (`https://accounts.google.com/gsi/client`) dynamically through `core/google/GoogleApisService`.
     That service has one shared promise per script URL and is the single place for Google script loading; Phase
     6 adds the Picker there.
  3. Calls `google.accounts.id.initialize({client_id, callback})` and renders the official button: pill shape,
     `outline` theme, or `filled_black` when the OS is dark.
  4. On a credential, calls `POST /auth/google` and navigates to the sanitised `returnUrl` (same-app paths only),
     defaulting to `/chat`.

  Error messages:

  | Case | Message |
  |---|---|
  | 403 | "This Google account is not allowed. Ask the administrator to add it." |
  | 403 `EMAIL_NOT_VERIFIED` | the server's own message |
  | Empty client id | "Google sign-in is not configured on the server…" |
  | Script blocked | "Could not load Google sign-in…" |

  Minimal GIS typings are in `core/google/google-types.ts`.
- **Shell** (`layout/shell/`):
  - Toolbar: brand, the nav links *Chat* / *Agents* (`routerLinkActive`), and an avatar button.
  - The avatar shows the Google picture with `referrerpolicy=no-referrer`, falling back to the user's initials.
    Its menu holds the name, the email and *Sign out*.
  - Under 900 px (`BreakpointObserver` with `(max-width: 899.98px)`), the toolbar links are hidden. A menu button
    opens a `mat-sidenav` in `over` mode with the same links.
  - Content goes in `mat-sidenav-content`, and routed pages use the global `.page` flex class.
- **Routes:** all routes are lazy (`loadComponent`).
  - `/login` (guestGuard).
  - The shell (authGuard), with children `''` → `chat`, `chat`, `chat/:conversationId`, `agents`, `agents/new`,
    `agents/:id`.
  - `**` → `chat`.
  - Pages have titles. The feature pages are placeholders built on `shared/placeholder`; route params arrive as
    signal inputs.
- **`shared/markdown`:**
  - `renderMarkdown()` (`markdown-renderer.ts`): a dedicated `new Marked({gfm, breaks})`, then a private
    `DOMPurify(window)` instance.
    - Its `afterSanitizeAttributes` hook sets `target="_blank" rel="noopener noreferrer"` on links, and
      `dir="auto"` on p/li/h*/blockquote/td/th.
    - `style`, form controls and `style` attributes are forbidden.
  - `<app-markdown [content]>`: host `dir="auto"`, with a `computed()` of `bypassSecurityTrustHtml`, applied only
    to DOMPurify output.
  - Styles (`markdown.scss`, global but scoped under `.app-markdown`): code blocks are always LTR, tables scroll,
    and logical properties are used throughout.
- **`proxy.conf.json`:** `/api` → `http://rag-backend:3000`. It is wired as `serve.options.proxyConfig` in
  `angular.json`.
- **`Dockerfile`:**
  - Stage 1: `node:24-bookworm-slim`, `npm ci`, `ng build --configuration production`, with `NG_CLI_ANALYTICS=false`.
  - Stage 2: `nginx:stable-alpine`, with `nginx.conf` as `conf.d/default.conf` and `dist/frontend/browser` copied
    to the web root.
  - Image size is 69.6 MB. `.dockerignore` excludes `node_modules`, `dist` and `.angular`.
- **`nginx.conf`:**
  - `listen 80`, gzip.
  - SPA fallback `try_files $uri $uri/ /index.html`.
  - `index.html` → `Cache-Control: no-cache`.
  - Hashed `*-XXXXXXXX.js|css` and `/media/` → `public, max-age=31536000, immutable`.
  - `location /api/` follows the plan: HTTP/1.1, `Host`/`X-Real-IP`/`X-Forwarded-For`/`X-Forwarded-Proto`,
    `proxy_buffering off`, `proxy_cache off`, `proxy_read_timeout 3600s`, `client_max_body_size 1100m`. On top of
    that it adds `proxy_send_timeout 3600s`, `proxy_request_buffering off` (uploads stream to the backend) and
    `Connection ""`.
- **Compose `rag-frontend`:**
  - `build ./frontend`, `container_name: rag-frontend`, `restart: unless-stopped`.
  - Depends on `rag-backend` being healthy.
  - Port `127.0.0.1:${RAG_HTTP_PORT:-5240}:80`.
  - Healthcheck `wget -q --spider http://127.0.0.1:80/`.
  - Networks `rag_internal` + `proxy`.
- **Tests** (Vitest via `@angular/build:unit-test`, jsdom):
  - `auth.service.spec.ts` (6): me ok/401/retry, a shared request, login ok/403, logout clears state even when
    the call fails.
  - `auth.interceptor.spec.ts` (8): 401 → clear + redirect with `returnUrl`, the revoked-session 403, no
    re-navigation while on `/login`, the snackbar with the backend message (Hebrew), the non-JSON 502 fallback,
    silent requests, pass-through, status 0.
  - `auth.guard.spec.ts` (5).
  - `login.page.spec.ts` (now `login-page/login-page.spec.ts`) (5): the 403 → "This Google account is not allowed" message, and the other error mappings.
  - `markdown.spec.ts` (7): a **`<script>` payload is removed**; `onerror` and `javascript:` are stripped; links
    get `target=_blank` and `rel=noopener`; GFM table and fenced code; `dir="auto"` on Hebrew blocks; empty input;
    and the component rendering into the DOM with the script removed.
- `frontend/README.md` replaces the CLI boilerplate. It lists the commands and the layout. `AI_Context.md` is
  updated: frontend tooling, the `ng serve` recipe, the browser smoke-test recipe, the cookie caveat, and the
  layout.

### Deviations (with reason)
- **Added `--defaults` to `ng new`.** Without it, the CLI's interactive prompts (AI tools, and so on) hang in a
  non-TTY container. The plan's flags were all kept.
- **Vitest instead of Karma/Jasmine.** Angular 21 scaffolds `@angular/build:unit-test` with Vitest, and
  `npx ng test --watch=false` works as written. Specs use `vi.fn()`.
- **Extra package `material-icons` (self-hosted icon font).** `<mat-icon>` ligatures need the Material Icons font,
  which is normally loaded from Google Fonts. A7 forbids font CDNs.
- **Theme uses explicit light tokens + a `prefers-color-scheme: dark` override.** The default `mat.theme`
  output is `theme-type: color-scheme`, which emits CSS `light-dark()`. That needs Chrome ≥ 123 or Safari ≥ 17.5.
  On the Chrome 121 used for the smoke test, every colour was missing (transparent drawer, unfilled buttons).
  Explicit values work everywhere and still follow the OS preference.
- **Font CSS is in `angular.json` `styles`, not in `@use` in `styles.scss`.** Sass rejects `@use '…/400.css'`
  ("namespace 400 is not a valid identifier").
- **nginx resolves the backend per request** (`resolver 127.0.0.11` plus `set $rag_backend …; proxy_pass
  $rag_backend;`). With a literal `proxy_pass http://rag-backend:3000`, nginx refuses to start when the backend
  is down, and keeps a stale IP after a backend restart. With no URI part the path still passes through unchanged
  (verified).
- **`X-Forwarded-Proto` keeps Caddy's value** (`https`) and falls back to `$scheme` for direct local access, via a
  `map`.
- **Shell interpretation of "side navigation collapses under 900 px":** on wide screens the nav links are in the
  toolbar; under 900 px they collapse into an `over` drawer opened by a menu button. There is no permanent side
  rail, because Phase 7 puts the conversation history in the left panel.
- **Additions:**
  - `guestGuard` on `/login`;
  - `SILENT_ERRORS` / `silentErrors()`, so the login page and `loadMe` handle their own errors without a
    snackbar;
  - `NotifyService`;
  - `GoogleApisService` already in this phase (Phase 6 extends it);
  - `ChatEvent`, `Health` and request-body types in `core/models`;
  - `shared/placeholder`.

### Verification (commands run, results)
- `./scripts/node.sh frontend npx ng build` → `Application bundle generation complete`, no warnings. Initial
  bundle is 447 kB raw / 111 kB transfer. Lazy chunks: shell 108 kB, login 22 kB.
- `./scripts/node.sh frontend npx ng test --watch=false` → **Test Files 5 passed, Tests 31 passed**. The first
  run failed only on a spec typing error (`flush(body: unknown)`), which was fixed in the spec.
- `docker-compose config -q` → OK.
- `docker-compose -f docker-compose.yml -f /tmp/rag-docker-config/verify-override.yml up -d --build`. The
  override is outside the repo and holds placeholder `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS`. Result: `rag-mongo`,
  `rag-backend` and `rag-frontend` are all **Up (healthy)**.
- `curl -s http://127.0.0.1:5240/api/health` → `{"status":"ok","mongo":"up","embeddings":"ready"}`.
- `curl -s http://127.0.0.1:5240/agents` → `index.html` (`<!doctype html>…<app-root>`).
- `curl -sI` checks:
  - `/chat/abc` → `200`, `Cache-Control: no-cache`;
  - `main-*.js` and `media/heebo-*.woff2` → `public, max-age=31536000, immutable`;
  - `/api/auth/me` without a cookie → `401 NOT_AUTHENTICATED`;
  - `/api/config/public` → the placeholder client id plus all 12 accepted extensions.
- **SSE through nginx.** A throw-away override added a dummy `ANTHROPIC_API_KEY`, and a dev cookie came from
  `scripts/dev-cookie.ts`.
  - `curl -sN -D - … /api/conversations/<id>/messages` with Hebrew content returned `200`,
    `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, and chunked
    transfer. nginx consumes `X-Accel-Buffering`.
  - Events arrived as `start`, then `title {"title":"מתי עבר הדוד טיפול?"}` (Hebrew intact), then
    `error {"message":"The Anthropic API key was rejected"}`.
  - The probe agent was deleted (204) and the dummy-key override removed.
- **Headless-browser smoke test.** Used the server's existing `browserless/chrome` (Chrome 121), started
  temporarily on `rag_rag_internal` and pointed at `http://rag-frontend/`.
  - Anonymous `/agents` → redirected to `/login?returnUrl=%2Fagents`. The GIS script loaded from Google and the
    official button rendered (2 button elements). Body font is Heebo.
  - With the dev session cookie: `/` → `/chat`, toolbar "MyMultiRAG · Chat · Agents · DC", title
    `Chat · MyMultiRAG`, icons render at 24 px (font loaded). Clicking *Agents* → `/agents` with the active state.
    The deep link `/chat/abc123` shows the id through route input binding.
  - At 600 px wide, the toolbar nav is hidden and the drawer opens with both links.
  - Screenshots were checked in light mode, in dark mode (`prefers-color-scheme: dark` emulated), and narrow.
  - The avatar menu shows the name, email and *Sign out*. Clicking it sends `POST /api/auth/logout` → 204, then
    navigates to `/login`.
  - The only console errors were the expected 401s from anonymous `/auth/me`.
  - **Not a bug, but note:** the browser was bounced back to `/chat` because the session cookie survived. The
    backend clears it with a `Secure` `Set-Cookie`, and Chrome ignores that on a plain-http origin
    (`COOKIE_SECURE=true`). Over HTTPS (Caddy, Phase 8) it works. For local http use, `COOKIE_SECURE=false` is
    needed, as A3 says. The same applies to signing in over `http://127.0.0.1:5240`.
- `ng serve` inside the compose network (the recipe in `frontend/README.md`): `curl 127.0.0.1:4200/api/health`
  → backend JSON through `proxy.conf.json`, and `/agents` → app shell.
- Clean-up:
  - `docker-compose down`;
  - the probe browser and the `ng serve` container stopped;
  - temp files removed;
  - `docker image prune -f --filter label=com.docker.compose.project=rag` → 0 B.
  - `git status` shows no `node_modules`, `dist`, `.angular` or `.env`. Every source file is under 200 lines.

### Notes for the next phase (6 — agents UI; also 7)
- **Use the existing API layer.**
  - `AgentsApi.uploadFiles()` already returns `HttpEvent<Agent>` with upload progress. Map
    `HttpEventType.UploadProgress` / `Response`.
  - `ConfigApi.getPublic()` gives `acceptedExtensions`, `maxUploadMb`, `maxFilesPerUpload` and `driveEnabled`.
  - `AgentsApi.downloadUrl()` gives the download link.
- **Error handling is global.** Every failed `/api` call already shows a snackbar with the backend message, and
  401 goes to `/login`. When a page shows the error itself (for example inline form errors, or the per-file
  Drive failures), pass `{ context: silentErrors() }` from `core/api/http-context.ts` to avoid a double message.
  This may mean adding an optional `options` parameter to the relevant `AgentsApi` method.
- **Google scripts:** extend `core/google/GoogleApisService`, using `loadScript('https://apis.google.com/js/api.js')`
  and then `gapi.load('picker')`. Add the `accounts.oauth2` and `picker` typings to `google-types.ts`. GIS is
  already loaded by `loadIdentity()`.
- **Placeholders to replace:**
  - `features/agents/agents-list.page.ts` and `agent-edit.page.ts` (done in Phase 6; now
    `agents-list-page/agents-list-page.ts` and `agent-edit-page/agent-edit-page.ts`). Route param `id` is an `input<string>()`;
    `/agents/new` has no `id`.
  - `features/chat/chat.page.ts`, with input `conversationId`. **Moved in the Phase 6 follow-up to
    `features/chat/chat-page/chat-page.{ts,html,scss,spec.ts}`** (one folder per component, no inline templates).
  - Keep `host: { class: 'page' }` so pages fill the shell (flex column, `min-height: 0`).
- **Markdown:** use `<app-markdown [content]="text" />` from `shared/markdown/markdown.ts`. Phase 7's citation
  links can post-process `renderMarkdown()` output; keep DOMPurify last.
- **Theme tokens:** use `var(--mat-sys-*)` in component styles. They work in both light and dark mode.
- **Local browser testing over http:** sign-in and sign-out need `COOKIE_SECURE=false` in `backend/.env`, or a
  compose override. On the real HTTPS hostname, leave it `true`. The probe recipe is in `AI_Context.md`; wait
  about 500 ms after opening a Material menu before clicking an item.
- **Still needed from the user** in `backend/.env`:
  - `GOOGLE_CLIENT_ID`. Its authorised JavaScript origins must include `https://rag.erezserver.uk`, plus
    `http://localhost:5240` if signing in through an SSH tunnel.
  - `ALLOWED_EMAILS`, provider keys and model lists, `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`.

  Until `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS` are filled in, the backend only starts with the placeholder
  override. Even then, the login page renders a button that Google will reject for the placeholder client id.
