## Phase 1 — Backend foundation (server, config, DB, auth) — DONE (2026-12-20)

All acceptance items pass. The "both healthy" check needed **placeholder** values for
`GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS`, injected by a throw-away compose override, because the
user has not filled them in yet (details under Verification).

### Built
- `backend/package.json` (`rag-backend`, `engines.node >=24`, scripts `start`/`dev`/`typecheck`/`test`).
  Installed: express 5.3, cookie-parser, helmet 9, express-rate-limit 8.7, zod 4.6, dotenv 18,
  mongoose 9.13, jsonwebtoken 9, google-auth-library 11.4, tsx 4.23. Dev: typescript ~5.9,
  jest 30.5, ts-jest 29.4 (peer range allows jest 30), supertest 7, `@types/node@24`, other
  `@types/*`. `npm audit --omit=dev` reported 0 vulnerabilities.
- `tsconfig.json` (ES2023, ESNext/bundler like the reference; `types: [node, jest]`) and
  `jest.config.js` (ts-jest set to commonjs output for tests, `tests/setup.ts` provides a fake env).
- `src/config.ts`: zod schema for **all** A3 variables plus `NODE_ENV`. Empty strings mean "unset"
  (so defaults apply). CSV lists are trimmed and de-duplicated, and `ALLOWED_EMAILS` is
  lower-cased. `MONGODB_URI` defaults to the URI built from `MONGO_INITDB_*` (URL-encoded).
  Also checks `CHUNK_OVERLAP < CHUNK_SIZE`. Exports `loadConfig(env)` (pure, for tests),
  `config` (with `allowedEmails: Set`, `isProd`) and `ConfigError`. On a bad config the process
  prints every problem and exits 1. `dotenv` loads `backend/.env` for local runs, never under jest.
- `src/utils/`: `logger.ts` (`getLogger('[tag]')`, level from `LOG_LEVEL`; stacks only at debug
  level), `errors.ts` (`AppError`, `toErrorResponse`, `errorMiddleware`, `notFoundHandler`; maps
  ZodError→400 `VALIDATION_ERROR`, bad JSON→400 `INVALID_JSON`, too large→413 `PAYLOAD_TOO_LARGE`,
  anything else→500 `INTERNAL_ERROR` with no details), `object-id.ts` (`assertObjectId` → 400
  `INVALID_ID`, `isObjectIdString`), `validate.ts` (`parseInput(schema, data)` → 400).
- `src/db/connect.ts`: `connectWithRetry(uri, maxAttempts=0)` (backoff 1 s→30 s, password hidden
  in logs), `mongoState()`, `disconnect()`. `src/db/models/` contains all five A4 models
  (`AgentModel` with embedded `files` subdocs, `FileContentModel`, `ChunkModel`,
  `ConversationModel`, `MessageModel`) with the A4 indexes and timestamps. Exported TS interfaces:
  `Agent`, `AgentFile`, `FileStatus`, `ExtractionMethod`, `Segment`, `FileContent`, `Chunk`,
  `Conversation`, `Message`, `MessageSource`, `MessageStatus`.
- `src/auth/`: `google-verify.ts` (`verifyGoogleCredential`, `isEmailAllowed`; 401
  `INVALID_CREDENTIAL`, 403 `EMAIL_NOT_VERIFIED`, 403 `EMAIL_NOT_ALLOWED`), `session.ts` (HS256
  JWT `{email,name,picture}` whose verify accepts HS256 only, cookie `rag_session` httpOnly /
  sameSite strict / secure=`COOKIE_SECURE` / path `/` / maxAge = TTL), `auth.middleware.ts`
  (`requireAuth` sets `req.user` via a global `Express.Request` augmentation; `currentUser(req)`
  helper), `auth.routes.ts` (`POST /google` rate-limited to 20/min/IP with an A5-shaped 429,
  `GET /me`, `POST /logout`).
- `src/app.ts` `createApp()`: `trust proxy 2`, helmet, JSON body limit 1 MB, cookie-parser, public
  `/api/health` + `/api/config/public` + `/api/auth/*`, then `app.use('/api', requireAuth)`, a marked
  spot for later routers, the 404 handler and the error middleware.
- `src/index.ts`: config → `connectWithRetry` → listen, with SIGTERM/SIGINT graceful shutdown. There
  is a marked spot for the Phase 3 queue recovery and embedding warm-up.
- `src/ingestion/embeddings.ts`: **stub** that only exports `getEmbeddingStatus()` (always
  `'loading'`) so `/api/health` already has its final shape. Phase 3 replaces the file.
- `Dockerfile` (node:24-bookworm-slim, poppler-utils, tesseract heb+eng, wget; `npm ci` with dev
  deps so tests can run in the image; `/app/data` owned by `node`; `USER node`; `NODE_ENV=production`
  set after `npm ci`), `.dockerignore`.
- Compose service `rag-backend` exactly as specified (build `./backend`, env_file, `./backend/data:/app/data`,
  depends on mongo healthy, wget healthcheck, `rag_internal` only, no ports, `restart: unless-stopped`).
- Tests (`backend/tests/`, 35 tests, no network or Mongo; `google-auth-library` is mocked):
  `config.test.ts`, `session.test.ts` (round-trip, TTL, expired, tampered, foreign secret,
  `alg:none`), `auth.test.ts` (verify allow-list / unverified / invalid; `/auth/google` cookie flags;
  `/auth/me` without, with a bad and with a good cookie; 403 for an email removed from the list;
  `/api/agents` 401; logout), `errors.test.ts` (error shape, no stack leak, zod, bad/oversize JSON,
  404, `assertObjectId`, `parseInput`, health/config public, helmet headers).
  `tests/helpers.ts` has `sessionCookie(user)` for later phases.

### Deviations (with reason)
- **No `utils/async-handler.ts`.** Express 5 forwards rejected promises from async handlers to the
  error middleware by itself (a test covers this), so the wrapper would be dead code. Added
  `utils/validate.ts` (`parseInput`) instead, for zod-validating request input. `AI_Context.md`
  layout updated to match.
- **`GET /api/config/public` returns `acceptedExtensions: []` for now.** Phase 2 owns the A6
  allow-list (`files/file-types.ts`) and must fill it in (see the comment in `app.ts`). Every other
  field already carries its real value.
- **Embeddings status stub** (above). It is needed because `/health` must report `embeddings`.
- `requireAuth` also returns 403 `EMAIL_NOT_ALLOWED` (and clears the cookie) when a still-valid
  session belongs to an email that has since been removed from `ALLOWED_EMAILS`. This is a security
  hardening.
- Agent `files` subdocuments also carry `createdAt/updatedAt` ("timestamps on every schema").
  `messages` gets an extra index `{conversationId:1, createdAt:1}` for ordered history loading.
- Conversation `title` defaults to `"New chat"` (max 200 chars).
- Compose image name is the default `rag-rag-backend` (compose project name `rag`).

### Environment problem found (affects every later phase)
- `~/.docker` is `root:root` mode 700. Because of that, `docker-compose build` fails with
  `stat /home/erez/.docker/buildx/instances: permission denied`. The workaround is to **export a
  writable config dir: `export DOCKER_CONFIG=/tmp/rag-docker-config`** (create it with `mkdir -p`).
  It also silences the `config.json permission denied` warning. Recorded in `AI_Context.md`. The
  permanent fix needs the user: `sudo chown -R erez:erez /home/erez/.docker`.
- `scripts/node.sh` now also sets `npm_config_update_notifier=false` (removes npm's upgrade banner).

### Verification (commands run, results)
- `./scripts/node.sh backend sh -c 'npm run typecheck && npm test'` → tsc clean; **4 suites, 35
  tests passed**.
- `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose build rag-backend` → built.
- `docker-compose up -d rag-mongo rag-backend` with the **real** `backend/.env` → backend exits
  in a restart loop printing `Invalid configuration: GOOGLE_CLIENT_ID: is required; ALLOWED_EMAILS:
  is required`. That is the intended fail-fast behaviour: the user has not filled those in yet.
- `docker-compose -f docker-compose.yml -f /tmp/rag-docker-config/verify-override.yml up -d
  rag-mongo rag-backend`, where the override (outside the repo) sets placeholder `GOOGLE_CLIENT_ID`
  and `ALLOWED_EMAILS` → `rag-backend: Up (healthy)`, `rag-mongo: Up (healthy)`. Log:
  `[mongo] connected to mongodb://***@rag-mongo:27017/rag?authSource=admin`, `listening on :3000 (production)`.
- `docker exec rag-backend wget -qO- http://localhost:3000/api/health` →
  `{"status":"ok","mongo":"up","embeddings":"loading"}`.
- `docker exec rag-backend node -e "fetch('http://localhost:3000/api/agents')…"` →
  `401 {"error":{"code":"NOT_AUTHENTICATED","message":"Please sign in"}}`.
- `docker-compose down`. `docker image prune -f` reported 527 GB reclaimed and the disk went from
  95% to 37% used. That prune removed **all dangling (untagged) images on the server**, not only
  this project's.
- `git status --short -uall` lists no `.env`, `backend/data`, `db/data` or `node_modules`.

### Notes for the next phase
- Mount protected routers in `createApp()` after `app.use('/api', requireAuth)`. Use
  `currentUser(req)` to get the email, `parseInput(schema, req.body)` for validation and
  `assertObjectId(req.params.id, 'agent id')` for ids. Throw `AppError` and let the middleware
  shape the response.
- Fill `acceptedExtensions` in `/api/config/public` from `files/file-types.ts`.
- In tests, use `sessionCookie()` from `tests/helpers.ts` for an authenticated supertest request.
  `tests/setup.ts` sets a fake env (allow-listed: `allowed@example.com`, `second@example.com`).
- To bring the backend up before the user fills in Google settings, use the placeholder override
  described above.
- `backend/.env` still needs, from the user: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, the provider
  keys and model lists, `GOOGLE_PICKER_API_KEY` and `GOOGLE_APP_ID`.
