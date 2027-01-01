# MyMultiRAG — frontend

Angular 21 (standalone components, zoneless, signals, `OnPush`, built-in control flow) with Angular
Material 21 (M3 theme; light and dark follow `prefers-color-scheme`). In production it runs as the
`rag-frontend` container: nginx serves the static build and proxies `/api/` to `rag-backend:3000`,
so the browser only talks to one origin.

## Commands

Host Node is too old: run everything through the Docker wrapper, from the repo root.

| Task | Command |
|---|---|
| Install | `./scripts/node.sh frontend npm ci` |
| Production build | `./scripts/node.sh frontend npx ng build` → `dist/frontend/browser` |
| Unit tests (Vitest + jsdom) | `./scripts/node.sh frontend npx ng test --watch=false` |
| One spec / folder | `./scripts/node.sh frontend npx ng test --watch=false --include='src/app/features/chat/**/*.spec.ts'` |
| Dev server (needs the compose stack up) | `NODE_SH_DOCKER_ARGS="--network rag_rag_internal -p 127.0.0.1:4200:4200" ./scripts/node.sh frontend npx ng serve --host 0.0.0.0` → `http://127.0.0.1:4200` (proxies `/api` to `rag-backend:3000` via `proxy.conf.json`) |
| Container | `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build rag-frontend` → `http://127.0.0.1:5240` |

Tests use Vitest through `@angular/build:unit-test`, so specs use `vi.fn()` and `vi.useFakeTimers()`.
Specs that touch the API use `HttpTestingController`. Material controls are driven through their
component harnesses (`MatSelectHarness`, `MatAutocompleteHarness`, `MatMenuHarness`). Build models with
`modelOption(id, {…})` from `core/models/model-option.fixture.ts`.

Over plain `http://` the browser ignores the backend's `Secure` session cookie. Signing in locally
therefore needs `COOKIE_SECURE=false` in `backend/.env`; over HTTPS it works as is.

## Structure (`src/app`)

**One folder per component (mandatory).**

- Each component lives in a kebab-case folder named after it.
- The folder holds exactly `<name>.ts`, `<name>.html`, `<name>.scss` and `<name>.spec.ts`, wired with
  `templateUrl` + `styleUrl`.
- There are **no inline `template:` or `styles:`**, not even in spec test hosts. Use
  `createComponent(…, {projectableNodes})` or `fixture.componentRef.setInput` instead.
- Services, helpers and their specs sit in the feature folder next to the component folders.
- Check: `grep -rn "template:\|styles:" frontend/src --include=*.ts` must print nothing.

```
app.ts/.html/.scss/.spec.ts   root: just <router-outlet>
app.config.ts                 zoneless, router (component input binding), HttpClient + authInterceptor
app.routes.ts                 lazy routes; chatMatcher
core/
  models/                     TS interfaces mirroring the API (Agent, Conversation, Message, Source, Attachment, ChatEvent, …)
  api/                        one HttpClient service per resource (Auth, Config, Models, Agents, Conversations);
                              http-context.ts: silentErrors() / quietErrors(…statuses)
  auth/                       AuthService (user signal), authGuard / guestGuard, authInterceptor
  google/                     GoogleApisService (the only Google script loader), DrivePickerService, typings
  notify/                     NotifyService (snackbar)
layout/
  shell/                      toolbar + routed content; nav collapses into a drawer under 900 px
  breakpoints.ts              NARROW_QUERY
shared/
  markdown/                   <app-markdown [content] [citations]>, markdown-renderer.ts, citations.ts
  confirm-dialog/  placeholder/  relative-time.ts
features/
  login/login-page/
  agents/   agents-list-page/  agent-edit-page/  agent-files/  agent-files-table/
            agent-poller.ts  file-upload.service.ts  agent-files.util.ts
  chat/     chat-page/  chat-header/  model-picker/  chat-history/  message-list/  chat-message/  chat-composer/
            attachment-chips/  rename-dialog/
            sse-parser.ts  chat-stream.service.ts  chat-session.ts  chat-history.store.ts
            history-grouping.ts  chat-preferences.ts  model-format.ts (prices, token counts, level names, filter)
  models/   models-page/
```

## Routing

| Path | Page | Notes |
|---|---|---|
| `/login` | `LoginPage` | `guestGuard`: signed-in users go to `/chat` |
| `/` | `Shell` (lazy) | `authGuard`: otherwise `/login?returnUrl=…`. Children below |
| `/chat`, `/chat/:conversationId` | `ChatPage` | **One route** (`chatMatcher`), see below. `?agentId=` preselects an agent |
| `/agents` | `AgentsListPage` | Card grid |
| `/agents/new`, `/agents/:id` | `AgentEditPage` | Form, then files |
| `/models` | `ModelsPage` | Prices, limits and capabilities of every offered model; *Refresh now* |
| `**` | → `/chat` | |

All pages are lazy (`loadComponent`). Route and query parameters arrive as signal `input()`s through
`withComponentInputBinding()`.

`chatMatcher` makes `chat` and `chat/:id` a single route config. When the first message of a blank
chat creates the conversation, the page navigates to `/chat/<id>`. With one route config the router
**reuses** the page and only updates its `conversationId` input; with two configs it would destroy
the page and abort the running stream.

Keep Material imports out of `app.config.ts`: the initial bundle is about 490 kB and should stay under
500 kB. The budgets in `angular.json` are ten times that, so the build does not warn; check the size it prints.
`MAT_FORM_FIELD_DEFAULT_OPTIONS` is provided by the lazy `Shell` for that reason.

## State

There is no store library. State lives in signals:

- `AuthService.user`: the signed-in user, or `null`.
- Each page holds its own signals: `agents`, `models`, and the selections, built with `computed()`.
- `ChatSession` and `ChatHistoryStore` are `@Injectable()` classes **provided by `ChatPage`**, so they
  live and die with the page.
- Side effects that follow inputs (open conversation X, start a blank chat) are `effect()`s with
  `untracked()` bodies.
- `ChatPreferences` remembers the last agent (`open` = open chat), the last model, the web-search setting and the
  reasoning level of each model in `localStorage`.
- **Open chat or agent.** `ChatPage.selectedAgentId` is an id, `null` (open chat) or `undefined` (agents not loaded
  yet). The order is: explicit choice, remembered, first agent, open chat. `openChat` decides which controls show; a stored
  conversation decides by its own `agentId`, because its agent may have been deleted.
- **Web search** (`ChatPage.selectedWebSearch`): the open conversation's setting, and in a blank chat the remembered one.
  Always off in agent chats and for models without `webSearch`. A change is remembered and PATCHed.
- **Attachments.** `ChatComposer` holds the picked `File`s and checks type (what the model and the server accept), size
  and count. It gives them to the page together with the text. `AttachmentChips` shows local files and stored attachments.
- **Reasoning level** (`ChatPage.selectedReasoning`): the open conversation's level (`null` = Default), and in a
  blank chat or after a model change the remembered level of the selected model. A level the model does not
  offer counts as Default. Changing the model PATCHes `model` and `reasoning` together.
- **`ModelPicker`** is a `MatAutocomplete`: its form control holds a model id (shown as the label) or the text
  being typed. Opening the panel clears the text, closing it restores the selected label.
- `AgentPoller` re-fetches an agent every 3 s, and only while one of its files is `pending` or
  `processing`.

## Auth flow

1. `authGuard` calls `AuthService.loadMe()` (`GET /api/auth/me`); 401 → `/login?returnUrl=…`.
2. `LoginPage` loads `GET /api/config/public` (Google client id), loads Google Identity Services
   through `GoogleApisService`, and renders the official *Sign in with Google* button.
3. Google returns an ID token (`credential`) → `POST /api/auth/google`. The backend verifies it,
   checks `ALLOWED_EMAILS` and sets the `httpOnly` session cookie. The app then navigates to the
   sanitised `returnUrl` (same-app paths only).
4. `authInterceptor`:
   - 401, or 403 `EMAIL_NOT_ALLOWED` (a revoked session), on any request → clear the user and go to
     `/login`;
   - any other error → snackbar with the backend's `error.message`.

   `silentErrors()` and `quietErrors(…)` let a caller show an error itself. The chat stream is not an
   `HttpClient` call, so `ChatStreamService` applies the same 401 rule.
5. *Sign out* → `POST /api/auth/logout` → `/login`.

## SSE client (chat streaming)

`EventSource` cannot POST, so `ChatStreamService.stream(id, {content, model, reasoning, webSearch?, attachmentIds?})` uses
`fetch(…, {method:'POST', credentials:'same-origin', signal})` and returns an `Observable<ChatEvent>`.

- **Unsubscribing aborts the fetch.** This is *Stop*; the backend then saves the text so far as
  `partial`.
- A non-OK or non-SSE response becomes a `ChatStreamError` carrying the backend's message.
- **`SseParser`** decodes the body with **one** streaming `TextDecoder('utf-8')`, using
  `decode(chunk, {stream:true})`. This keeps Hebrew characters whose UTF-8 bytes are split across
  network chunks intact.
  - It buffers until a blank line (`\n\n`), so events split across chunks and several events in one
    chunk both work.
  - It ignores `: ping` comments and unknown events.
  - It parses a last event without a trailing blank line.
- **`ChatSession`** turns events into the view:

  | Event | Effect |
  |---|---|
  | `start` | the question is stored: it gets its id, and its files show as stored attachments |
  | `token` | append to the answer |
  | `tool` | the status line under the answer, until the next `token` (web search sends no `end`) |
  | `sources` | source chips (`kind: 'web'` links to the page, otherwise a file download) |
  | `title` | header and history row |
  | `done` | the answer is complete |
  | `error` | inline message + *Retry* |

  A blank chat first runs `POST /conversations`. If there are files, `POST …/attachments` follows, then the stream with
  their ids. *Stop* cancels whichever step is running.

  *Retry* depends on how far the failed question got:

  | Failed | Sent again |
  |---|---|
  | during the upload | text and files (uploaded again) |
  | after the upload, before `start` | text and the same attachment ids |
  | after `start` | the text alone: the server has the files in the history. The first question stays visible |
- **Citations.** `renderMarkdown(text, {citations})` runs `marked` first. `citations.ts` then turns
  `[n]` into `<sup><a href="#source-n" data-cite="n">` inside an inert `<template>`, but only for
  numbers that have a source and never inside code or links. **DOMPurify runs last.** Clicking a
  citation scrolls to its chip and highlights it.
- **Auto-scroll** (`MessageList`) follows new text while the view is within 48 px of the bottom.
  - Only user input pauses it: wheel (wheel-up pauses at once), touch, scroll keys, or a scrollbar
    drag.
  - Scrolls caused by reflow (window resize, browser scroll anchoring) keep it pinned;
    `overflow-anchor` is off and a `ResizeObserver` re-pins.
  - *Jump to latest* resumes it.

## RTL / Hebrew

- The app chrome is English and left-to-right (`<html lang="en" dir="ltr">`).
- **Every element that shows or edits user, agent or document text has `dir="auto"`**: message
  bubbles, the composer, agent names, descriptions, the system-prompt field, conversation titles and
  snippets, file names and source labels. Rendered markdown gets `dir="auto"` per block (p, li,
  headings, quotes, table cells), so a mixed answer lays out paragraph by paragraph. Code blocks are
  always LTR.
- Styles use CSS logical properties (`margin-inline-start`, `inset-inline-start`,
  `border-end-end-radius`).
- The font is **Heebo**, self-hosted from `@fontsource/heebo`, which covers Hebrew and Latin. Icons
  come from the self-hosted `material-icons` package. Nothing is loaded from a font CDN.

## Google Drive Picker

The **Google Drive** button appears on an agent's files card only when `/api/config/public` returns
`driveEnabled` (both the Picker API key and the project number are configured). The access token
stays in memory, scoped to `drive.file` (only files the user picks), and is never stored.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant F as AgentFiles (browser)
    participant G as GoogleApisService
    participant GIS as Google Identity (token client)
    participant P as Google Picker
    participant B as Backend
    participant D as Google Drive API

    F->>G: preload() when the files card appears (GIS + api.js + gapi.load('picker'))
    U->>F: click "Google Drive"
    F->>GIS: initTokenClient({client_id, scope: drive.file}).requestAccessToken()
    GIS-->>U: consent popup (first time)
    GIS-->>F: access_token (kept in memory, reused until ~1 min before expiry)
    F->>P: PickerBuilder: DocsView + folders, multiselect, setOAuthToken, setDeveloperKey, setAppId
    U->>P: select files
    P-->>F: [{id, name, mimeType}]
    F->>B: POST /api/agents/:id/files/drive {accessToken, files} (batches of maxFilesPerUpload)
    B->>D: download each file (Docs/Sheets/Slides exported to docx/xlsx/pdf)
    B-->>F: {agent, failed:[{name, reason}]}
    F-->>U: new rows "pending" → polled until "ready", failures listed per file
```

## nginx (`nginx.conf`)

- `listen 80`, gzip for text assets, `server_tokens off`.
- **`location /api/`** proxies to `rag-backend:3000`:
  - The backend address is in a variable together with `resolver 127.0.0.11` (Docker DNS). nginx
    therefore starts even when the backend is down and follows its new IP after a restart. With no
    URI part on `proxy_pass`, the `/api/…` path passes through unchanged.
  - HTTP/1.1 with `Connection ""` (keep-alive). `Host`, `X-Real-IP` and `X-Forwarded-For` are
    passed. `X-Forwarded-Proto` keeps Caddy's `https`, falling back to `$scheme` for direct local
    access. The backend trusts 2 proxy hops.
  - `proxy_buffering off` + `proxy_cache off`: SSE tokens reach the browser immediately. The backend
    also sends `X-Accel-Buffering: no`.
  - `proxy_read_timeout` / `proxy_send_timeout 3600s`: long answers and slow uploads.
  - `client_max_body_size 1100m` (≥ 50 MB × 20 files) and `proxy_request_buffering off`: uploads
    stream straight to the backend.
- `index.html` → `Cache-Control: no-cache`, so a new deploy is picked up.
- Hashed bundles (`*-XXXXXXXX.js|css`) and `/media/` (fonts) → `public, max-age=31536000, immutable`.
- SPA fallback: `try_files $uri $uri/ /index.html`, so deep links such as `/chat/<id>` work.

The `Dockerfile` has two stages:

1. `node:24-bookworm-slim` runs `npm ci` and `ng build --configuration production`.
2. `nginx:stable-alpine` with `nginx.conf` and `dist/frontend/browser`.

The image is about 70 MB. Caddy reaches the container as `rag-frontend:80` on the `proxy` network.

## Testing tip: the chat UI without real API keys

To exercise streaming, tools and citations without a provider key, run a small OpenAI-compatible
mock (`POST /v1/chat/completions`: return a `search_documents` tool call first, then stream a text
answer) on the `rag_rag_internal` network. Then point a **throw-away compose override** at it, with
`OPENAI_API_KEY=<anything>`, `OPENAI_BASE_URL=http://<mock>:8080/v1` and `MODELS_INCLUDE=openai:mock-a`
(the mock must also list `mock-a` in `GET /v1/models`).
The first version of the UI was verified this way (see `Plans/1 - Initial plan/07-Implementation Report.md`). Never put a mock in the
real `.env`.
