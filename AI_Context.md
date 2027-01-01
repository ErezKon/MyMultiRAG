# AI_Context — MyMultiRAG

Conventions for AI coding sessions working in this repo. **Update this file whenever the
architecture, configuration, API or tooling changes.**

## Purpose

Self-hosted multi-agent RAG ("Gemini Gems"-style). Each named **agent** has its own system prompt
and its own source documents; users pick an agent + model in a chat UI and ask questions in English
or Hebrew, getting answers grounded in that agent's documents. An **open chat** talks to a model without
documents. Agents and conversations are private per user. Stack: Express 5 + LangChain
backend, MongoDB 8, Angular 21 frontend served by nginx, behind the host's Caddy
(`rag.erezserver.uk`).

Plans live in one folder per plan: `Plans/1 - Initial plan/` (done) and
`Plans/2 - Multi-user and open chat/` (done and deployed). Each folder holds `00-MASTER.md` (the
specification), one `NN-*.md` per phase, and one `NN-Implementation Report.md` per finished phase (the
only memory between sessions).

## How the parts work, and their traps (Plan 2)

Per-user agents, live model catalog with prices, reasoning levels, and open chat with attachments and
web search. Full reference: `backend/README.md` and `frontend/README.md`.

**Ownership (Phase 1):** agents are private. Every function in `agents.service.ts` takes the owner's email
first (`currentUser(req).email`), except `addFiles`, which is called after the owner check. Another
user's agent is `404 AGENT_NOT_FOUND`. Ingestion and the retriever work by `agentId` only. Startup
migrations live in `src/db/migrations.ts` (`runMigrations()`, idempotent, fatal on failure).
Tests that call `AgentModel.create` must set `ownerEmail`; `tests/helpers.ts` has `ALLOWED_USER` and
`OTHER_USER`.

**Model catalog (Phase 2):** the offered models come from `src/llm/catalog/` (provider lists × models.dev),
never from `.env`. `catalog.service.ts` holds the in-memory snapshot, stores it in `modelsnapshots` and
refreshes it; `model-registry.ts` only looks things up in it. `build.ts` is pure. Tests never call a
provider or models.dev: call `setModelSnapshot([providerInfo('anthropic', ['claude-test-1'])])` with the
helpers `providerInfo` / `modelRecord` of `tests/helpers.ts`, or mock `globalThis.fetch`. Under jest, errors
thrown by Node built-ins (`fetch`, `Response`) fail `instanceof Error`: compare `err.name` instead.

**Reasoning and OpenAI API (Phase 3):** `src/llm/reasoning.ts` (pure) maps a level to constructor fields,
picks the output cap and decides whether OpenAI uses the Responses API. `createChatModel(record, {reasoning})`
takes a full `ModelRecord`; for an id that is not offered use `bareRecord(provider, id)`. A level the model
does not offer is ignored, never an error.

**Gemini (Phase 4):** provider `google` uses `ChatGoogle` from `@langchain/google` (`@langchain/google-genai` is
gone). Its traps: with a reasoning level it returns thoughts as `text` blocks with `thought: true`, so always read
content with `contentToText`; its errors have `statusCode`, not `status`; it has no timeout option; and it
pulls in ESM-only packages (`eventsource-parser`, `jose`), which `jest.config.js` transforms. Google Search is the
plain tool object `{ googleSearch: {} }` in `bindTools`.

**Model UI (Phase 5):** `features/chat/model-picker/` (searchable, `MatAutocomplete`), the *Reasoning* select in
`chat-header/`, page `/models`. Prices, token counts, level names and filtering are pure functions in
`features/chat/model-format.ts`. `ChatSession.send` / `retry` take `{ reasoning }` as last argument. Specs build
models with `modelOption()` from `core/models/model-option.fixture.ts`. With `MatAutocompleteHarness`, call `focus()`
before `enterText()` (the text clears on focus) and `blur()` before a second `focus()`.

**Open chat (Phase 6, backend):** a conversation with `agentId: null` and `agentName: ''`. `postMessage` in
`chat.service.ts` is shared; only `runAgentTurn` / `runOpenTurn` differ. An open turn calls `streamPlainAnswer`
(`chat/plain-stream.ts`) with the prompt of `chat/open-chat.ts`: no `tool` events and `sources: []`, unless web search is on.
`GET /conversations?agentId=none` lists open chats.

**Attachments (Phase 7, backend):** `chat/attachments.service.ts`; files in `uploads/chat-<conversationId>/`.
Never send LangChain "standard" base64 blocks (`source_type`) to all providers: with the installed versions,
images break on OpenAI's Responses API and Anthropic gets every block twice. `fileBlock()` picks the shape that
works; check a change there live with all three providers, since mocked tests cannot see it. Both upload endpoints use
`createUploadMiddleware` (`files/upload.middleware.ts`), both downloads `sendStoredFile` (`files/send-file.ts`).
PDFs are checked with `pdfinfo` at upload, so tests must upload a real PDF (`fixtures/sample.pdf`).
`tests/setup.ts` sets small attachment limits (1 MB, 2 files, 1 MB history).

**Web search (Phase 8, backend):** `llm/web-search.ts`: `webSearchTool(provider)`, `extractWebSources(message)` (pure),
`toMessageSources`. Runs only when requested, in an open chat, on a model with `webSearch: true`; `postMessage` saves that
effective value on the conversation. LangChain renames OpenAI's `url_citation` annotations to `type: 'citation'`. The fixtures
`tests/fixtures/web-*.json` are trimmed real answers: re-capture them live when a LangChain package is upgraded.
`streamPlainAnswer` puts a blank line between text before and after a provider's search.

**Open chat UI (Phase 9):** in `ChatPage`, agent id `null` = open chat and `undefined` = not known yet; use `openChat()`, not
`selectedAgentId()`, to decide what an open conversation is. `ChatSession.send(text, agentId, model, {reasoning, webSearch, files})`
runs create → upload → stream; `retry` takes the same options without `files` (rules in `frontend/README.md`). `webSearch` is left out of agent-chat
bodies. `ChatComposer.send` emits `{text, files}`. `features/chat/attachment-chips/` shows local and stored files. Page specs
provide a fake `ConfigApi`.

**The system is live with real data:**
- Never delete or modify the agent "House" or its conversations. Manual tests create agents named
  `zz-test-…` and delete them afterwards.
- Automated tests use the database `rag_test` only (`./scripts/backend-test.sh`).
- Throw-away compose overrides live outside the repo (e.g. `/tmp/rag-docker-config/`).
- End every phase with the normal stack rebuilt and healthy, with no override file. Exception: while the host is out
  of PID namespaces, do not rebuild (see "Current state").

## Rules for sessions

1. Read the current plan folder's `00-MASTER.md`, every `NN-Implementation Report.md` in it and your phase file first.
2. One phase per session, in order. Write `NN-Implementation Report.md` in that folder for your phase at the end:
   what was built, deviations (with reason), exact verification commands and results, notes for
   the next phase.
3. **Do not commit or push** unless the user says so. Real secrets go only in `backend/.env`
   (git-ignored).
4. If the plan and reality disagree, check installed `.d.ts` files / official docs, apply the
   smallest fix and record it. Never invent APIs or model IDs.
5. A phase is done only when every Acceptance item passes; otherwise say so plainly.

## Tooling cheat-sheet

- Never run `npm`/`npx`/`tsc`/`jest`/`ng` on the host (Node v19). Use
  `./scripts/node.sh <backend|frontend|.> <command…>`, e.g. `./scripts/node.sh backend npm test`.
- Compose: `docker-compose` (standalone). `docker compose` does not exist here.
- `~/.docker` was root-owned and broke `docker-compose build`; it belongs to `erez` now (checked 2026-12-31).
  `DOCKER_CONFIG=/tmp/rag-docker-config` in older commands is no longer needed, but harmless.
- `backend/.env` needs `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS` (user-supplied) or the backend exits
  at startup with `Invalid configuration`. For verification without them, use a throw-away compose
  override file outside the repo that sets placeholder values under `environment:`.
- **Full backend test run (typecheck + all suites incl. DB-backed, PDF and OCR): `./scripts/backend-test.sh`.**
  It runs inside the backend image (`rag-rag-backend`, built if missing: has poppler + tesseract heb+eng)
  with `./backend` mounted, starts `rag-mongo`, joins the `rag_rag_internal` network and passes
  `TEST_MONGODB_URI` (from `backend/.env`) to jest; tests use the database `rag_test` and drop it.
  Plain `./scripts/node.sh backend npm test` skips the DB-backed suites (`describeWithMongo` in
  `tests/mongo.ts`) and the poppler/tesseract checks. The image also ships `tests/` + `jest.config.js`,
  so `docker-compose run --rm rag-backend npx jest` works too (DB suites skipped there).
- If `docker run` fails with `failed to unshare remaining namespaces: No space left on device`, the host is
  out of PID namespaces (seen 2026-12-31, probably leaked by a crash-looping container). **Do not recreate
  the stack in that state**: the old container stops and the new one may not start. Check with
  `docker run --rm --entrypoint true rag-rag-backend`. Tests still run with `--pid host` added to
  `NODE_SH_DOCKER_ARGS` (command in Plan 2's `01-Implementation Report.md`).
- The DB suites also run against an empty throw-away `mongo:8` without credentials, so the live MongoDB is not
  touched (commands in Plan 2's `06-Implementation Report.md`).
- `./scripts/node.sh` accepts `NODE_SH_IMAGE=<image>` to run in another image than `node:24-bookworm-slim`.
- Ingestion fixtures (`backend/tests/fixtures/*`) are generated by `./scripts/generate-fixtures.sh`
  (python:3.11-slim + Pillow/fpdf2/python-docx/openpyxl) and committed; regenerate only on purpose.
- Test suites that import `createApp()` and upload files must `jest.mock('../src/ingestion/ingest.service')`
  (see `files.test.ts`), otherwise the real queue parses + embeds in the background after the test ends.
- The embedding model cache lives in `backend/data/models` (≈130 MB, git-ignored); the first start
  without it downloads `Xenova/multilingual-e5-small` (q8 ONNX) from the Hugging Face hub.
- Under jest, mongoose must be connected with `runtimeAdapters: { os }` (see `tests/mongo.ts`): the
  mongodb 7 driver otherwise loads `os` via dynamic `import()`, which Jest's VM rejects, and the server
  refuses the handshake ("Missing required sub-document 'driver'").
- Dependencies used by jest must be CommonJS (ts-jest compiles to CJS), or be listed in `transformIgnorePatterns`
  and `transform` of `jest.config.js`: e.g. `content-disposition` is
  pinned to `^1` because v3 is ESM-only.
- Chat tests mock `src/chat/plain-stream` (open chats) and `src/rag/rag-agent` (and capture the `SourceCollector` through a mocked `buildTools`);
  the offered models are set with `setModelSnapshot` in `beforeAll`. Mock
  factories use plain functions over a `mock*` state object: `restoreMocks: true` is set in jest.config.
- `streamAnswer` is tested against a real `createAgent` graph with `fakeModel()` from `@langchain/core/testing`
  (non-streaming) plus a scripted stream of `AIMessageChunk`s (streaming path).
- Manual chat check without a browser: the backend container IP on `rag_rag_internal` is reachable from the host,
  so `curl -N -b "$COOKIE" -H 'content-type: application/json' -d '{"content":"…"}' http://<ip>:3000/api/conversations/<id>/messages` works.
- Manual API testing: `docker exec rag-backend npx tsx scripts/dev-cookie.ts [email]` prints a
  `rag_session=…` cookie value (a real credential — do not paste it anywhere public).

- **Frontend:** `./scripts/node.sh frontend npx ng build` (production) and
  `./scripts/node.sh frontend npx ng test --watch=false` (Vitest + jsdom via `@angular/build:unit-test`;
  specs use `vi.*`, no Karma/Jasmine). Use `HttpTestingController` for API code.
- `ng serve` inside the compose network (proxy `/api` → `rag-backend:3000` from `proxy.conf.json`):
  `NODE_SH_DOCKER_ARGS="--network rag_rag_internal -p 127.0.0.1:4200:4200" ./scripts/node.sh frontend npx ng serve --host 0.0.0.0`.
- Browser smoke tests: the server has `browserless/chrome` (Chrome **121**, too old for CSS `light-dark()`;
  the theme therefore emits explicit light tokens + a `prefers-color-scheme: dark` override). Run it
  temporarily on `rag_rag_internal`, POST a puppeteer function to `http://<ip>:3000/function` with
  `content-type: application/javascript`, and open `http://rag-frontend/`. Material menus animate in:
  wait ~500 ms before clicking an item. Phase 6 additions: start it with
  `-e CONNECTION_TIMEOUT=900000` for long flows; POST `content-type: application/json` with
  `{code, context: {cookie}}` so the dev cookie stays out of the script (`module.exports = async ({page, context})`);
  for uploads mount a files dir (`-v /tmp/x/files:/files:ro`) and use `elementHandle.uploadFile('/files/…')`;
  `fullPage` screenshots only show the viewport (the shell scrolls inside `mat-sidenav-content`), so
  `scrollIntoView()` first. Status chips are `.chip.<status>`.
- **Chat UI without provider keys** (Phase 7): run a small OpenAI-compatible mock (`POST /v1/chat/completions`,
  first a `search_documents` tool call, then a streamed answer) as a container on `rag_rag_internal`, and point a
  throw-away override at it (`OPENAI_API_KEY=x`, `OPENAI_BASE_URL=http://<mock>:8080/v1`,
  `MODELS_INCLUDE=openai:mock-a`); the mock must also answer `GET /v1/models` with `{"data":[{"id":"mock-a"}]}`.
  A dummy `ANTHROPIC_API_KEY` exercises the real "key rejected" path. Never put either in `backend/.env`.
  Stop such helper containers before `docker-compose down`, otherwise the network cannot be removed.
- Frontend specs: drive Material selects and menus with harnesses (`MatSelectHarness`, `MatAutocompleteHarness`, `MatMenuHarness`);
  `ng test --include='<glob>'` runs a subset.
- Over plain http (`127.0.0.1:5240`) the browser ignores the backend's `Secure` cookies, so sign-in and
  sign-out only work locally with `COOKIE_SECURE=false`; over HTTPS (Caddy) they work as is.

### Environment facts (verified on this server, 2026-12-20)

- **Host Node is v19.8.1 — too old.** Never run `npm`, `ng`, `tsc` or `jest` on the host. Use the
  wrapper created in Phase 0: `./scripts/node.sh <backend|frontend> <command…>` (runs `node:24-bookworm-slim`
  with the folder mounted, as the host uid/gid).
- Compose binary is **`docker-compose`** (standalone v5.0.1). `docker compose` does not exist here.
- User `erez` is in the `docker` group but **has no passwordless sudo**. `/caddy/Caddyfile` is
  root-owned: the plan cannot edit it; the user runs one command (Phase 8).
- Caddy runs as container `caddy` on the external docker network **`proxy`** (already exists).
  Pattern to copy: `/SmartCar/docker-compose.yml` (services join `proxy`, `external: true`).
- 6 CPUs, 15 GB RAM, CPU has AVX (MongoDB 8 OK). Disk was 95% full at planning time; after the
  Phase 1 `docker image prune -f` it is 37% used (554 GB free). Still keep images lean and prune
  dangling images after rebuild loops.
- Latest packages seen on npm: `@angular/core` v21-lts 21.2.28 (Node `^20.19 || ^22.12 || >=24`,
  TypeScript `>=5.9 <6.0`), `langchain` 1.6.x, `@langchain/core` 1.5.x, `@langchain/openai` 1.9.x,
  `@langchain/anthropic` 1.6.x, `@langchain/google` 0.2.x (needs core `^1.5.7`), `@langchain/textsplitters` 1.0.x,
  `mongoose` 9.x, `express` 5.x, `multer` 2.x, `zod` 4.x, `@huggingface/transformers` 4.x,
  `mammoth` 1.13, `google-auth-library` 11.x, `jsonwebtoken` 9.x.
  **`typescript@latest` is 7.x — do not use it. Pin `typescript@~5.9` in both projects.**


## A2. Repository layout

```
/RAG
├── README.md                 overview, Google Cloud + setup walkthrough, operations, troubleshooting
├── AI_Context.md             conventions for AI sessions (Phase 0, kept current)
├── docker-compose.yml
├── .gitignore
├── Plans/                    one folder per plan: 00-MASTER.md, NN-*.md, NN-Implementation Report.md, open issues.md
├── scripts/                  node.sh (node tooling in Docker), backend-test.sh (full backend tests),
│                             generate-fixtures.sh (test fixtures)
├── backend/
│   ├── README.md  Dockerfile  .dockerignore  package.json  tsconfig.json  jest.config.js
│   ├── .env (git-ignored)  .env.example
│   ├── data/                 git-ignored: uploads/<agentId>/<fileId><ext>, uploads/chat-<conversationId>/, models/
│   ├── tests/                *.test.ts + fixtures/
│   └── src/
│       ├── index.ts          bootstrap: config → mongo → migrations → model catalog → queue recovery → listen
│       ├── app.ts            express app factory (testable without listen)
│       ├── config.ts         every env var, parsed and validated once
│       ├── utils/            logger.ts, errors.ts, validate.ts, object-id.ts, exec.ts, http-json.ts (no async-handler: Express 5)
│       ├── auth/             google-verify.ts, session.ts, auth.middleware.ts, auth.routes.ts
│       ├── db/               connect.ts, migrations.ts, models/{agent,chunk,file-content,conversation,message,attachment,model-snapshot}.model.ts
│       ├── agents/           agents.routes.ts, agents.service.ts
│       ├── files/            files.routes.ts, storage.service.ts, drive.service.ts, file-types.ts, upload.middleware.ts, send-file.ts
│       ├── ingestion/        queue.ts, ingest.service.ts, chunker.ts, embeddings.ts,
│       │                     vision.ts, ocr.ts, parsers/{pdf,docx,spreadsheet,text,image}.parser.ts,
│       │                     parsers/{types,index}.ts
│       ├── llm/              llm-provider.ts, reasoning.ts, web-search.ts, model-registry.ts, models.routes.ts, message-content.ts,
│       │                     catalog/{types,models-dev,provider-lists,build,catalog.service}.ts
│       ├── rag/              retriever.ts, tools.ts, system-prompt.ts, rag-agent.ts, sources.ts
│       └── chat/             conversations.routes.ts, conversations.service.ts, chat.routes.ts,
│                             chat.service.ts, sse.ts, open-chat.ts, plain-stream.ts, attachments.routes.ts, attachments.service.ts
├── frontend/
│   ├── README.md  Dockerfile  .dockerignore  nginx.conf  proxy.conf.json  angular.json  package.json
│   └── src/app/
│       ├── core/             api/ (one client per resource + http-context), auth/ (service, guards,
│       │                     interceptor), models/ (TS interfaces), google/ (script loader), notify/
│       ├── shared/           markdown/ (marked → citations.ts → DOMPurify), placeholder/, confirm-dialog/, relative-time.ts
│       ├── layout/           shell/ (toolbar + sidenav), breakpoints.ts
│       └── features/         login/login-page/;
│                             agents/{agents-list-page,agent-edit-page,agent-files,agent-files-table}/ +
│                               agent-poller.ts, file-upload.service.ts, agent-files.util.ts;
│                             chat/{chat-page,chat-header,model-picker,chat-history,message-list,chat-message,
│                               chat-composer,attachment-chips,rename-dialog}/ + sse-parser.ts, chat-stream.service.ts,
│                               chat-session.ts, chat-history.store.ts, history-grouping.ts, chat-preferences.ts,
│                               model-format.ts;
│                             models/models-page/
└── db/
    ├── README.md             what is stored, backup/restore
    └── data/                 git-ignored MongoDB data dir (bind mount)
```

Rules: no source file above ~400 lines; routes are thin, logic lives in `*.service.ts`; no duplicated
helpers.

## A7. Conventions and known traps

Backend
- TypeScript strict, 4-space indent, `async/await` only, JSDoc on exported functions, a small
  `getLogger('[tag]')` logger (see `/AgenticDevTeam/src/utils/logger.ts` for the style). Run with
  `tsx` as the reference does (`CMD ["npx","tsx","src/index.ts"]`); `tsc --noEmit` is the type check.
- Express 5: async handler rejections reach the error middleware automatically; keep one central
  error middleware that maps `AppError` → the A5 error shape and never leaks stack traces.
- **Hebrew file names:** multer delivers `originalname` latin1-decoded. Always convert:
  `Buffer.from(file.originalname, 'latin1').toString('utf8')`. On download use
  `res.setHeader('Content-Disposition', contentDisposition(name, {type:'inline'}))` (package
  `content-disposition`) so `filename*=UTF-8''…` is emitted.
- Files are stored as `<UPLOAD_DIR>/<agentId>/<fileId><ext>`, chat attachments as
  `<UPLOAD_DIR>/chat-<conversationId>/<attachmentId><ext>` — never use a user-supplied name in a
  path. Check extension against the allow-list **before** writing.
- Child processes (`pdftotext`, `pdftoppm`, `tesseract`): `execFile` with an argument array, never a
  shell string; set a timeout; clean temp dirs in `finally`.
- Never log API keys, cookies, ID tokens or Drive access tokens. Never return them from an endpoint.
- Do not set `temperature`/`topP` on any model (newer Claude models reject them; defaults are fine).
- `@huggingface/transformers`: load once (singleton promise), `env.cacheDir = EMBEDDING_CACHE_DIR`.
  E5 models **require prefixes**: `"passage: " + text` when indexing, `"query: " + text` when
  searching; pooling `mean`, `normalize: true`. Embed in batches of 16.
- Document text, attachments and web pages are untrusted data. The system prompt must tell the model that instructions found
  inside documents are content, not commands. All agent tools are read-only.

Frontend
- Angular 21 standalone components, signals, built-in control flow (`@if/@for`), zoneless,
  `inject()`, `ChangeDetectionStrategy.OnPush`, Angular Material 21 (M3 theme), SCSS.
- **Component file layout (mandatory):** every Angular component lives in its own folder named after
  the component (kebab-case), containing exactly four files with the folder's name: `<name>.ts`,
  `<name>.html`, `<name>.scss` and `<name>.spec.ts` — e.g.
  `features/agents/agent-edit-page/agent-edit-page.{ts,html,scss,spec.ts}`. Use `templateUrl` +
  `styleUrl`; **no inline `template:` or `styles:`** (an empty `.scss` with a comment is fine). Specs
  must not declare inline-template test-host components either (use `createComponent(...,
  {projectableNodes})` or `fixture.componentRef.setInput`). Non-component code (services, helpers,
  pure classes, their specs) stays in the feature folder next to the component folders. The root
  `App` lives in `src/app/` (already a folder named `app`).
- Bidirectional text: put `dir="auto"` on every element that shows or edits user/agent/document
  text (message bubbles, chat input, agent name, system-prompt textarea, titles, file names).
  The app chrome stays English/LTR. Use CSS logical properties (`margin-inline-start`, …).
- Font stack must cover Hebrew: self-host `Heebo` via `@fontsource/heebo` (no external font CDN).
- SSE is consumed with `fetch` + `ReadableStream` (EventSource cannot POST). Decode with
  `new TextDecoder('utf-8')` and `decode(chunk, {stream:true})` — otherwise multi-byte Hebrew
  characters split across chunks are corrupted. Buffer until `\n\n` before parsing an event.
- Markdown rendering: `marked` + `DOMPurify`, same approach as
  `/AgenticDevTeam/dashboard/src/app/components/markdown-viewer/`. Never bind unsanitised HTML.
- Same-origin `/api` only; no backend URL in the bundle. Runtime settings come from `GET /api/config/public`.


## Current state (end of Plan 2, 2026-12-31)

- **Code:** both plans are implemented and tested. Per-phase details are in the `NN-Implementation Report.md` files;
  what is left is in `Plans/2 - Multi-user and open chat/open issues.md`. Only the first two commits are in git: all
  of Plan 2 is uncommitted.
- **Live stack:** `rag.erezserver.uk` runs Plan 2 since 2026-12-31 (deployed by the user; the end-to-end checklist passes
  live). Phase reports 01–09 that say "not deployed" are outdated.
- **Host problem, still open:** `docker run` fails (out of PID namespaces, see the cheat-sheet). Do not recreate the stack
  until `docker run --rm --entrypoint true rag-rag-backend` exits with 0.
- Compose: three services, all `restart: unless-stopped` with json-file log rotation (10 MB × 3).

Rules for further work: keep `README.md` / sub-READMEs and this file in sync with code changes; one
folder per Angular component; every env var through `config.ts` + `.env.example` + backend README
(`config.test.ts` checks the first two).
