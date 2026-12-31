# MyMultiRAG — Master Plan (local multi-agent RAG, "Gems"-style)

> Generated in Phase 0 from `Plans/1 - init.md` (Context, How to execute, Part A, plus the
> "Things only the user can do" and "Reference files" tail). The progress log the plan calls
> `PROGRESS.md` lives at `Plans/1 - Implementation Report.md` (user request); every reference
> below has been rewritten to that path.


## Context

The user wants a self-hosted RAG system on their own server, modelled on Gemini Gems: several named
**agents**, each with its own system prompt and its own set of source documents (house, car, stock
portfolio, …). In a chat UI the user picks an agent and a model, asks questions in English or Hebrew,
and gets answers grounded in that agent's documents. `/RAG` is an empty git repo
(`origin = github.com/ErezKon/MyMultiRAG`, no commits). `/AgenticDevTeam` is the reference for the
LangChain multi-provider engine.

This plan is written to be executed by weaker models, one phase per fresh context. Part A is the
shared specification every phase needs; Part B holds 9 self-contained phases.

### Decisions already made (do not re-litigate)

| Topic | Decision |
|---|---|
| Access control | Google sign-in; only emails in `ALLOWED_EMAILS` get in. Agents are shared by all allowed users; conversations are private per email. |
| Retrieval | Local embeddings inside the backend container (`Xenova/multilingual-e5-small`, 384-dim, Hebrew+English). Vectors stored in MongoDB, cosine similarity computed in Node (personal scale; no vector DB, no Atlas). |
| Scans / images | Vision LLM transcription when a provider key is available, Tesseract (`heb+eng`) as fallback. |
| Hostname | `rag.erezserver.uk` → Caddy → `rag-frontend:80`. |
| Angular | **v21** — the newest line carrying an `-lts` dist-tag (`v21-lts` = 21.2.x; v22 is "latest/active", not LTS). |
| Google Drive | Google Picker in the browser (scope `drive.file`); the browser hands the short-lived access token + file ids to the backend, which downloads and stores the files. No refresh tokens stored. |
| Model lists | Per-provider comma-separated lists in `.env`; a provider appears in the UI only if its API key is set. |

---

## How to execute this plan

1. **Phase 0 runs first** and copies this plan into the repo as `Plans/00-MASTER.md` (Part A) plus one
   file per phase. After that, every session reads only: `Plans/00-MASTER.md`, `Plans/1 - Implementation Report.md`,
   and its own phase file.
2. Run phases in order, **one phase per fresh session**. Each phase lists its dependencies.
3. At the end of every phase append a section to `Plans/1 - Implementation Report.md`: what was built, deviations from
   the plan (with reason), exact verification commands run and their results, and anything the next
   phase must know. This file is the only memory between sessions — keep it factual.
4. **Do not commit or push** unless the user tells you to. Never write real secrets anywhere except
   `backend/.env` (git-ignored).
5. If the plan and reality disagree (an API changed, a package renamed), check the installed
   package's `.d.ts` files / official docs, apply the smallest fix, and record it in `Plans/1 - Implementation Report.md`.
   Never invent an API from memory, and never invent model IDs.
6. A phase is done only when every item in its **Acceptance** list passes. If one cannot pass, say so
   plainly in `Plans/1 - Implementation Report.md` and in the final message — do not mark it done.

### Environment facts (verified on this server, 2026-12-20)

- **Host Node is v19.8.1 — too old.** Never run `npm`, `ng`, `tsc` or `jest` on the host. Use the
  wrapper created in Phase 0: `./scripts/node.sh <backend|frontend> <command…>` (runs `node:24-bookworm-slim`
  with the folder mounted, as the host uid/gid).
- Compose binary is **`docker-compose`** (standalone v5.0.1). `docker compose` does not exist here.
- User `erez` is in the `docker` group but **has no passwordless sudo**. `/caddy/Caddyfile` is
  root-owned: the plan cannot edit it; the user runs one command (Phase 8).
- Caddy runs as container `caddy` on the external docker network **`proxy`** (already exists).
  Pattern to copy: `/SmartCar/docker-compose.yml` (services join `proxy`, `external: true`).
- 6 CPUs, 15 GB RAM, CPU has AVX (MongoDB 8 OK), disk is 95% full (51 GB free) — keep images lean,
  run `docker image prune -f` after rebuild loops.
- Latest packages seen on npm: `@angular/core` v21-lts 21.2.28 (Node `^20.19 || ^22.12 || >=24`,
  TypeScript `>=5.9 <6.0`), `langchain` 1.6.x, `@langchain/core` 1.5.x, `@langchain/openai` 1.9.x,
  `@langchain/anthropic` 1.6.x, `@langchain/google-genai` 2.3.x, `@langchain/textsplitters` 1.0.x,
  `mongoose` 9.x, `express` 5.x, `multer` 2.x, `zod` 4.x, `@huggingface/transformers` 4.x,
  `mammoth` 1.13, `google-auth-library` 11.x, `jsonwebtoken` 9.x.
  **`typescript@latest` is 7.x — do not use it. Pin `typescript@~5.9` in both projects.**

---

# PART A — Shared specification

## A1. Architecture

```
Browser ──HTTPS──> Caddy (existing, network "proxy")
                     └─> rag-frontend (nginx: Angular static files, proxies /api/*)
                            └─> rag-backend (Express + LangChain, network "rag_internal")
                                   ├─> rag-mongo (MongoDB 8, internal only)
                                   ├─> ./backend/data/uploads  (original files, bind mount)
                                   ├─> ./backend/data/models   (embedding model cache, bind mount)
                                   └─> OpenAI-compatible / Anthropic / Gemini APIs
```

- Single origin: the browser only ever talks to `rag.erezserver.uk`; nginx forwards `/api/` to the
  backend. No CORS in production.
- Only `rag-frontend` joins the `proxy` network. Mongo and backend publish no host ports
  (frontend additionally binds `127.0.0.1:${RAG_HTTP_PORT:-5240}:80` for local debugging).

**Ingestion** (on upload / Drive import, background queue, one file at a time):
save file → extract text per segment (page / sheet / whole file) → OCR or vision for image-only
segments → chunk → embed → store chunks → mark file `ready`.

**Chat** (per user message): load agent + recent history → build system prompt → LangChain
`createAgent` with retrieval tools bound to that agent → stream tokens to the browser over SSE →
persist the assistant message with its sources.

## A2. Repository layout

```
/RAG
├── README.md                 high-level overview + setup (Phase 8)
├── AI_Context.md             conventions for AI sessions (Phase 0, kept current)
├── docker-compose.yml
├── .gitignore
├── Plans/                    00-MASTER.md, 01..08-*.md, "1 - Implementation Report.md"
├── scripts/node.sh           run node tooling in Docker
├── backend/
│   ├── README.md  Dockerfile  .dockerignore  package.json  tsconfig.json  jest.config.js
│   ├── .env (git-ignored)  .env.example
│   ├── data/                 git-ignored: uploads/<agentId>/<fileId><ext>, models/
│   ├── tests/                *.test.ts + fixtures/
│   └── src/
│       ├── index.ts          bootstrap: config → mongo → queue recovery → listen
│       ├── app.ts            express app factory (testable without listen)
│       ├── config.ts         every env var, parsed and validated once
│       ├── utils/            logger.ts, errors.ts, async-handler.ts, object-id.ts
│       ├── auth/             google-verify.ts, session.ts, auth.middleware.ts, auth.routes.ts
│       ├── db/               connect.ts, models/{agent,chunk,file-content,conversation,message}.model.ts
│       ├── agents/           agents.routes.ts, agents.service.ts
│       ├── files/            files.routes.ts, storage.service.ts, drive.service.ts, file-types.ts
│       ├── ingestion/        queue.ts, ingest.service.ts, chunker.ts, embeddings.ts,
│       │                     vision.ts, ocr.ts, parsers/{pdf,docx,spreadsheet,text,image}.parser.ts
│       ├── llm/              llm-provider.ts, model-registry.ts, models.routes.ts
│       ├── rag/              retriever.ts, tools.ts, system-prompt.ts, rag-agent.ts
│       └── chat/             conversations.routes.ts, conversations.service.ts, chat.routes.ts, sse.ts
├── frontend/
│   ├── README.md  Dockerfile  .dockerignore  nginx.conf  proxy.conf.json  angular.json  package.json
│   └── src/app/
│       ├── core/             api clients, auth service/guard/interceptor, models (TS interfaces)
│       ├── shared/           markdown/, confirm-dialog/, placeholder/ (one folder per component), pipes
│       ├── layout/           shell (toolbar + sidenav)
│       └── features/         login/login-page/, chat/chat-page/, agents/{agents-list-page,agent-edit-page,
│                             agent-files,agent-files-table}/ (one folder per component) + services/helpers
└── db/
    ├── README.md             what is stored, backup/restore
    └── data/                 git-ignored MongoDB data dir (bind mount)
```

Rules: no source file above ~400 lines; routes are thin, logic lives in `*.service.ts`; no duplicated
helpers.

## A3. Environment variables (`backend/.env`, mirrored with comments in `backend/.env.example`)

Every variable is read **only** in `src/config.ts` (zod-validated, fail fast with a clear message).
Adding a variable means: `config.ts` + `.env.example` + backend README table.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Backend port inside the container |
| `LOG_LEVEL` | `info` | `debug|info|warn|error` |
| `MONGO_INITDB_ROOT_USERNAME` / `MONGO_INITDB_ROOT_PASSWORD` | — required | Read by the mongo container |
| `MONGODB_URI` | `mongodb://<user>:<pass>@rag-mongo:27017/rag?authSource=admin` | Backend connection |
| `OPENAI_API_KEY` | empty | OpenAI or any OpenAI-compatible endpoint |
| `OPENAI_BASE_URL` | empty | Optional base URL for OpenAI-compatible gateways |
| `OPENAI_MODELS` | empty | Comma list of chat model ids shown in the UI |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` | empty | |
| `ANTHROPIC_MODELS` | `claude-sonnet-5-5,claude-opus-5-5,claude-haiku-5-5` | |
| `GOOGLE_API_KEY` | empty | **Gemini** API key (same name as the reference project) |
| `GEMINI_MODELS` | empty | |
| `DEFAULT_MODEL` | empty | Preselected model; falls back to first available |
| `LLM_MAX_OUTPUT_TOKENS` | `8192` | |
| `LLM_REQUEST_TIMEOUT_MS` | `120000` | |
| `AGENT_MAX_STEPS` | `12` | LangGraph `recursionLimit` = `2*steps+1` |
| `CHAT_HISTORY_MAX_MESSAGES` | `20` | Prior messages sent to the model |
| `GOOGLE_CLIENT_ID` | — required | OAuth web client id (sign-in + Drive Picker) |
| `GOOGLE_PICKER_API_KEY` | empty | Browser API key for the Picker (Drive import disabled if empty) |
| `GOOGLE_APP_ID` | empty | Google Cloud project **number** (Picker `setAppId`) |
| `ALLOWED_EMAILS` | — required | Comma list, compared lower-cased |
| `SESSION_SECRET` | — required, ≥32 chars | Signs the session JWT |
| `SESSION_TTL_DAYS` | `7` | |
| `COOKIE_SECURE` | `true` | `false` only for plain-http local debugging |
| `UPLOAD_DIR` | `/app/data/uploads` | |
| `MAX_UPLOAD_MB` | `50` | Per file |
| `MAX_FILES_PER_UPLOAD` | `20` | |
| `EMBEDDING_MODEL` | `Xenova/multilingual-e5-small` | Changing it requires re-indexing |
| `EMBEDDING_CACHE_DIR` | `/app/data/models` | |
| `CHUNK_SIZE` / `CHUNK_OVERLAP` | `800` / `120` | Characters |
| `RETRIEVAL_TOP_K` | `8` | |
| `FULL_CONTEXT_MAX_CHARS` | `60000` | Agents whose total text is below this get all text inlined |
| `VISION_MODEL` | empty | empty = auto-pick, `none` = Tesseract only |
| `OCR_LANGS` | `heb+eng` | |
| `OCR_MAX_PAGES` | `200` | Per file cap on OCR/vision pages |
| `PDF_RENDER_DPI` | `150` | |

The OpenAI and Gemini model lists must be filled with ids **verified at execution time** (provider
docs, or `GET /v1/models` with the user's key if present). If they cannot be verified, leave them
empty in `.env.example` with a comment showing the format. Anthropic defaults above are current.

## A4. Data model (MongoDB database `rag`, Mongoose 9, timestamps on every schema)

**`agents`** — one document per agent; source files are an embedded array (as the user specified).
```ts
{ _id, name: string (unique, trimmed, 1–80), description: string, systemPrompt: string (≤20 000),
  files: [{ _id: ObjectId,            // also the on-disk file name stem
            originalName: string,     // UTF-8, may be Hebrew
            ext: string,              // lower-case, with dot
            mimeType: string, size: number,
            source: 'upload' | 'gdrive', driveFileId?: string,
            status: 'pending' | 'processing' | 'ready' | 'error',
            error?: string, segmentCount: number, charCount: number,
            extraction: 'text' | 'vision' | 'ocr' | 'mixed' | null,
            uploadedAt: Date }],
  createdAt, updatedAt }
```
**`filecontents`** — extracted text, one doc per file: `{ agentId, fileId (unique), segments: [{ index, label, text }] }`.
`label` is human readable: `"Page 3"`, `"Sheet: Expenses"`, `"Document"`, `"Image"`.

**`chunks`** — `{ agentId (indexed), fileId (indexed), fileName, segmentLabel, index, text,
embedding: number[] (L2-normalised), embeddingModel }`. Compound index `{agentId:1, fileId:1, index:1}`.

**`conversations`** — `{ userEmail (indexed), agentId, agentName (snapshot), model, title, lastMessageAt }`.
Index `{userEmail:1, lastMessageAt:-1}`.

**`messages`** — `{ conversationId (indexed), role: 'user' | 'assistant', content, model?,
sources?: [{ n, fileId, fileName, label, snippet }], status: 'complete' | 'partial' | 'error', createdAt }`.

Cascade rules: deleting a file removes its disk file, `filecontents` doc and `chunks`. Deleting an
agent does that for every file, removes `uploads/<agentId>/`, and deletes its conversations+messages.

## A5. HTTP API contract (all under `/api`, JSON unless noted)

Errors: `{ "error": { "code": "STRING_CODE", "message": "human text" } }` with a proper status
(400 validation, 401 not signed in, 403 email not allowed, 404, 409 duplicate name, 413 too large,
415 unsupported type, 500). Every route except those marked *public* requires the session cookie.
Validate every body/param with zod; validate ObjectIds before querying.

| Method & path | Body → Response |
|---|---|
| `GET /health` *public* | → `{status:'ok', mongo:'up'|'down', embeddings:'ready'|'loading'|'error'}` |
| `GET /config/public` *public* | → `{googleClientId, googlePickerApiKey, googleAppId, driveEnabled, maxUploadMb, maxFilesPerUpload, acceptedExtensions: string[]}` |
| `POST /auth/google` *public* | `{credential}` (Google ID token) → sets cookie, `{email,name,picture}` |
| `GET /auth/me` | → `{email,name,picture}` or 401 |
| `POST /auth/logout` | clears cookie → 204 |
| `GET /models` | → `{providers:[{id:'openai'|'anthropic'|'google', label, models:[{id,label}]}], defaultModel: string|null}` (only providers whose key is set) |
| `GET /agents` | → `Agent[]` (with `files`) sorted by name |
| `POST /agents` | `{name, description?, systemPrompt?}` → 201 `Agent` |
| `GET /agents/:id` | → `Agent` |
| `PATCH /agents/:id` | any of `{name, description, systemPrompt}` → `Agent` |
| `DELETE /agents/:id` | → 204 (cascade) |
| `POST /agents/:id/files` | multipart, field name `files` (repeatable) → 201 `Agent` |
| `POST /agents/:id/files/drive` | `{accessToken, files:[{id,name,mimeType}]}` → 201 `Agent` |
| `DELETE /agents/:id/files/:fileId` | → 204 |
| `POST /agents/:id/files/:fileId/reindex` | → 202 `Agent` |
| `GET /agents/:id/files/:fileId/download` | → file bytes, `Content-Disposition: inline` with UTF-8 filename |
| `GET /conversations?agentId=&search=&limit=` | → `[{_id, agentId, agentName, model, title, lastMessageAt, snippet?}]` newest first, own email only |
| `POST /conversations` | `{agentId, model}` → 201 `Conversation` |
| `GET /conversations/:id` | → `{conversation, messages}` |
| `PATCH /conversations/:id` | `{title?, model?}` → `Conversation` |
| `DELETE /conversations/:id` | → 204 |
| `POST /conversations/:id/messages` | `{content, model?}` → **SSE stream** (below) |

**SSE format** — response headers `Content-Type: text/event-stream; charset=utf-8`,
`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`; call `res.flushHeaders()`.
Each event is `event: <type>\ndata: <one-line JSON>\n\n`:

| type | data |
|---|---|
| `start` | `{userMessageId}` |
| `token` | `{text}` — append to the assistant bubble |
| `tool` | `{id, name, status:'start'|'end', summary}` — e.g. "Searching documents: …" |
| `sources` | `{sources:[{n, fileId, fileName, label, snippet}]}` |
| `title` | `{title}` — only on the first exchange |
| `done` | `{messageId}` |
| `error` | `{message}` |

Search (`?search=`): case-insensitive **escaped-regex** match on conversation `title` and on
`messages.content`, scoped to the caller's email; `snippet` = ~120 chars around the first hit.
(Mongo `$text` is not used — it does not handle Hebrew partial words.)

## A6. Supported file types

| Extensions | Parser | Segments |
|---|---|---|
| `.pdf` | poppler CLI: `pdfinfo` (page count), `pdftotext -layout -enc UTF-8` (pages split on `\f`); a page with <30 non-space chars is rendered with `pdftoppm -png -r $PDF_RENDER_DPI -f N -l N` and sent to vision/OCR | one per page |
| `.docx` | `mammoth.extractRawText` (see `/AgenticDevTeam/src/tools/requirements/parse-requirements.ts`) | one |
| `.xlsx .xls .csv` | SheetJS from its CDN tarball (`npm i https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` — the npm registry `xlsx` is stale/vulnerable); each sheet → CSV text with a header line `Sheet: <name>` | one per sheet |
| `.txt .md` | UTF-8 decode (strip BOM) | one |
| `.png .jpg .jpeg .webp .gif` | vision transcription+description, else Tesseract | one |

Anything else → 415 with the accepted list. Legacy `.doc`/`.ppt` are out of scope (say so in the README).
Google-native Drive files are exported first: Docs → `.docx`, Sheets → `.xlsx`, Slides → `.pdf`.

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
- Files are stored as `<UPLOAD_DIR>/<agentId>/<fileId><ext>` — never use a user-supplied name in a
  path. Check extension against the allow-list **before** writing.
- Child processes (`pdftotext`, `pdftoppm`, `tesseract`): `execFile` with an argument array, never a
  shell string; set a timeout; clean temp dirs in `finally`.
- Never log API keys, cookies, ID tokens or Drive access tokens. Never return them from an endpoint.
- Do not set `temperature`/`topP` on any model (newer Claude models reject them; defaults are fine).
- `@huggingface/transformers`: load once (singleton promise), `env.cacheDir = EMBEDDING_CACHE_DIR`.
  E5 models **require prefixes**: `"passage: " + text` when indexing, `"query: " + text` when
  searching; pooling `mean`, `normalize: true`. Embed in batches of 16.
- Document text is untrusted data. The system prompt must tell the model that instructions found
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

---

## Things only the user can do

- Google Cloud project, OAuth client, Picker API key (steps go into the root README).
- Fill `backend/.env`: provider API keys + model lists, `GOOGLE_CLIENT_ID`, `GOOGLE_PICKER_API_KEY`,
  `GOOGLE_APP_ID`, `ALLOWED_EMAILS`.
- DNS for `rag.erezserver.uk`, and the two Caddy commands (needs sudo).
- Commit / push when satisfied.

## Reference files to reuse (read, adapt, do not copy wholesale)

- `/AgenticDevTeam/src/agents/_shared/llm-provider.ts` — provider factory for OpenAI-compatible /
  Anthropic / Gemini (constructor options, Anthropic streaming + sampling caveats).
- `/AgenticDevTeam/src/agents/_shared/agent-factory.ts` (~line 307) — `createAgent` from `langchain`.
- `/AgenticDevTeam/src/tools/requirements/parse-requirements.ts` — `mammoth` usage.
- `/AgenticDevTeam/src/utils/logger.ts`, `tsconfig.json`, `jest.config.js`, `Dockerfile` — style and tooling baseline.
- `/AgenticDevTeam/dashboard/src/app/components/markdown-viewer/` — marked + DOMPurify component.
- `/SmartCar/docker-compose.yml` — joining the external `proxy` network behind Caddy.
- `/AgenticDevTeam/Plans/19-autonomous-run-remediation/00-INDEX.md` — index + sub-plan file layout.
