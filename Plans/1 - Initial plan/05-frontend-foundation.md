# Phase 5 — Frontend foundation (scaffold, auth, shell, container)

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** 1 (API contract), ideally 4 running.

**Build**
1. Scaffold in Docker: `./scripts/node.sh . npx -y @angular/cli@21 new frontend --style=scss
   --routing --ssr=false --skip-git --package-manager=npm` (run from `/RAG`; adjust the wrapper
   mount if needed). Confirm `package.json` has `@angular/*` 21.x and `typescript` 5.9.x.
   Add `@angular/material@21` (M3 theme, light + dark via `prefers-color-scheme`), `@angular/cdk`,
   `@fontsource/heebo`, `marked`, `dompurify`.
2. `core/models/` — TS interfaces mirroring A4/A5 exactly (`Agent`, `AgentFile`, `Conversation`,
   `Message`, `Source`, `ProviderModels`, `PublicConfig`, `User`, `ApiError`).
3. `core/api/` — one service per resource (`AuthApi`, `ConfigApi`, `ModelsApi`, `AgentsApi`,
   `ConversationsApi`) using `HttpClient` with relative `/api/...` URLs.
4. Auth: `AuthService` (signal `user`, `loadMe()`, `loginWithCredential()`, `logout()`),
   `authGuard` (redirect to `/login`), interceptor (401 → clear user → `/login`; other errors → a
   Material snackbar with `error.message`). Login page: load the Google Identity Services script
   (`https://accounts.google.com/gsi/client`) dynamically, `google.accounts.id.initialize({client_id
   from /config/public, callback})`, render the official button; on credential → `POST /auth/google`.
   Show a clear message on 403 ("This Google account is not allowed").
5. Shell layout: top toolbar (app name, nav links *Chat* / *Agents*, user avatar menu with logout),
   content outlet; responsive (side navigation collapses under 900 px).
   Routes (lazy): `/login`, `/chat`, `/chat/:conversationId`, `/agents`, `/agents/new`,
   `/agents/:id`; default → `/chat`. Feature pages are placeholders in this phase.
6. `shared/markdown` component (marked + DOMPurify, `dir="auto"`, code blocks, tables, links open
   in a new tab with `rel="noopener"`).
7. `proxy.conf.json` (`/api` → `http://rag-backend:3000`) for `ng serve` inside the compose network.
8. `Dockerfile`: stage 1 `node:24-bookworm-slim` → `npm ci` → `ng build` (production); stage 2
   `nginx:stable-alpine` serving `dist/frontend/browser`. `nginx.conf`: `listen 80`; SPA fallback
   `try_files $uri $uri/ /index.html`; long cache for hashed assets, `no-cache` for `index.html`;
   `location /api/ { proxy_pass http://rag-backend:3000; proxy_http_version 1.1;
   proxy_set_header Host/X-Real-IP/X-Forwarded-For/X-Forwarded-Proto; proxy_buffering off;
   proxy_cache off; proxy_read_timeout 3600s; client_max_body_size 1100m; }` (body limit ≥
   `MAX_UPLOAD_MB × MAX_FILES_PER_UPLOAD`).
9. Compose service `rag-frontend`: `container_name: rag-frontend`, depends on backend healthy,
   networks `rag_internal` + `proxy`, ports `127.0.0.1:${RAG_HTTP_PORT:-5240}:80`, healthcheck
   `wget -q --spider http://127.0.0.1:80/`.

**Acceptance**
- `./scripts/node.sh frontend npx ng build` succeeds with zero errors; `npx ng test --watch=false`
  passes (auth service, interceptor, markdown sanitising: a `<script>` payload is removed).
- `docker-compose up -d --build` → three healthy containers;
  `curl -s http://127.0.0.1:5240/api/health` returns the backend JSON; `curl -s
  http://127.0.0.1:5240/agents` returns `index.html` (SPA fallback).

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
