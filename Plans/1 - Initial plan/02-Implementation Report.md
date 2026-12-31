## Phase 2 — Agents, file storage, Google Drive import (no indexing yet) — DONE (2026-12-20)

All acceptance items pass: typecheck is clean, **9 suites / 76 tests pass** (DB-backed suites ran against the
real compose Mongo), and the manual container check passed end to end.

### Built
- **`src/files/file-types.ts`**: the A6 allow-list `FILE_TYPES` (ext → `kind` + expected MIME types; `[0]` is
  canonical), `acceptedExtensions` (12 entries), `DRIVE_EXPORTS` (Docs→`.docx`, Sheets→`.xlsx`, Slides→`.pdf`),
  `assertSupported(name)` (415 `UNSUPPORTED_FILE_TYPE` with the accepted list), `contentTypeFor(ext)` (text types
  get `; charset=utf-8`), `fixLatin1FileName` (A7 fix), `cleanFileName` (basename only, NFC, no control chars,
  ≤255 chars, extension kept).
- **`src/files/storage.service.ts`**: `pathFor`, `agentDir`, `saveBuffer`, `saveStream` (byte limit enforced while
  streaming → 413 `FILE_TOO_LARGE`, partial file removed), `moveIn` (rename from staging), `remove`,
  `removeAgentDir`, `tempDir()` (`UPLOAD_DIR/.tmp`), `removeTemp`. Directories are created on demand. Two layers of
  protection: (1) path segments must match `[A-Za-z0-9_-]{1,64}` and ext `\.[a-z0-9]{1,10}`; (2) every resolved
  path must be **strictly inside** `UPLOAD_DIR`. Otherwise → 400 `INVALID_PATH`. `removeAgentDir('')` and `('..')`
  are rejected, so the root can never be deleted.
- **`src/agents/agents.service.ts` + `agents.routes.ts`**: A5 CRUD. zod bodies are `.strict()` (unknown keys → 400).
  name is trimmed, 1–80 chars. description ≤2000 (the plan sets no limit). systemPrompt ≤20 000. PATCH needs at
  least one field. Duplicate name → 409 `DUPLICATE_NAME`: a **case-insensitive** pre-check (collation strength 2),
  plus the unique index as the hard guarantee (E11000 is mapped to 409). List is sorted by name (collation `en`).
  The delete cascade (A4) covers agent doc, `chunks`, `filecontents`, conversations + their messages, and
  `uploads/<agentId>/`. The service also owns the embedded-file DB operations: `addFiles` (one atomic `$push`),
  `getAgentFile`, `removeFile` (subdoc + filecontent + chunks + bytes), `markFilePending` (status `pending`,
  `error` unset).
- **`src/files/files.routes.ts`**, mounted at `/api/agents/:id/files`:
  - `POST /` runs in this order: agent existence check (404 before anything is written). Then multer **disk
    storage into `UPLOAD_DIR/.tmp`** with random UUID names; limits come from config (`fileSize`, `files`, plus
    `fields`/`parts` caps). The extension is checked in `fileFilter` (before writing), on the A7-fixed name. Each
    file then moves to `<agentId>/<fileId><ext>`, one `$push` adds the subdocs with `status:'pending'`, and
    `ingestQueue.enqueue(agentId, fileId)` runs per file. Responds 201 `Agent`. On any failure, moved files are
    removed; staged temp files are always removed (`finally`). Multer errors map to: `LIMIT_FILE_SIZE` → 413
    `FILE_TOO_LARGE`, `LIMIT_FILE_COUNT` → 413 `TOO_MANY_FILES`, wrong field → 400 `UNEXPECTED_FIELD`, no files →
    400 `NO_FILES`.
  - `DELETE /:fileId` → 204. `POST /:fileId/reindex` → 202 `Agent` (+ enqueue).
  - `GET /:fileId/download` streams the file with `Content-Type` from the allow-list, `Content-Length`,
    `Content-Disposition: inline; filename="…"; filename*=UTF-8''…`, `Cache-Control: private, no-cache`.
    If the record exists but the bytes are gone → 404 `FILE_MISSING`.
  - `POST /drive` (see below).
- **`src/files/drive.service.ts`**: `DriveImportBody` (zod: token 1–4096 chars; 1..`MAX_FILES_PER_UPLOAD` files;
  ids must match `[A-Za-z0-9_-]`). `downloadDriveFiles(agentId, token, files)` processes one file at a time:
  - Regular files use `…/files/<id>?alt=media&supportsAllDrives=true`.
  - Google-native types use `…/files/<id>/export?mimeType=<target>`, and the export extension is appended to the
    name unless the name already ends with it.
  - Every request sends `Authorization: Bearer <token>` with global `fetch` and a 5-min `AbortSignal.timeout`.
  - Size limits: a declared `Content-Length` over the limit is refused early, then `saveStream` enforces the
    limit again while streaming.
  - Per-file failures (unsupported/native-unexportable type, Drive HTTP error with Google's `error.message`,
    oversize, timeout, network) are collected as `{name, reason}`.
  - The token is used only in the request header. It is never logged, stored or returned (a test checks this).
- **`src/ingestion/queue.ts`**: stub `ingestQueue.enqueue(agentId, fileId)`, which only logs. Phase 3 replaces it.
- **`GET /config/public`**: `acceptedExtensions` is now real. `driveEnabled` = Picker key **and** app id are set
  (it already was; now covered by a test).
- **`backend/scripts/dev-cookie.ts`**: `docker exec rag-backend npx tsx scripts/dev-cookie.ts [email]` prints
  `rag_session=<jwt>` for an allow-listed email (default: the first one). The Dockerfile now also copies `scripts/`.
- **`scripts/backend-test.sh`** (repo root): starts `rag-mongo`, then runs typecheck + jest in the node container
  on network `rag_rag_internal`. `TEST_MONGODB_URI` is built from `backend/.env` and passed via the environment,
  so the password is not on the command line.
- Agent model: `toJSON: { versionKey: false }`, so `__v` is not in API responses.
- Packages: `multer@^2.5.0`, `content-disposition@^1.1.0`. Dev: `@types/multer`, `@types/content-disposition`.
  `npm audit --omit=dev` → 0 vulnerabilities (the 18 "moderate" findings are dev-only).
- `AI_Context.md`: tooling notes added (test script, jest/mongo quirk, CJS-only deps, dev cookie), and the
  report naming updated to per-phase files.

### API extension (A5)
- `POST /agents/:id/files/drive` → **`{ agent: Agent, failed: [{ name, reason }] }`** instead of a bare `Agent`.
  Status is **201** when at least one file was saved, and **200** when every file failed (nothing was created;
  the body still lists the reasons).
- New error codes: `AGENT_NOT_FOUND`, `FILE_NOT_FOUND`, `FILE_MISSING` (404); `DUPLICATE_NAME` (409);
  `UNSUPPORTED_FILE_TYPE` (415); `FILE_TOO_LARGE`, `TOO_MANY_FILES` (413); `NO_FILES`, `UNEXPECTED_FIELD`,
  `INVALID_UPLOAD`, `INVALID_PATH` (400).

### Deviations (with reason)
- **Tests use the real Mongo from compose, not mocked models.** They use the separate database `rag_test`, which
  is dropped before and after each DB suite. This way the unique index, the positional updates and the cascades
  are tested for real. DB suites are wrapped in `describeWithMongo` (`tests/mongo.ts`) and are **skipped with a
  warning** when `TEST_MONGODB_URI` is unset. A plain `npm test` therefore runs 58 unit tests and skips 18.
- **Jest + mongodb 7 driver quirk:** the driver loads `os` via dynamic `import()`, and Jest's VM rejects that
  (`ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`). The driver then sends a handshake without metadata, and the
  server answers `Missing required sub-document 'driver'`. Fix: in tests only, connect with
  `runtimeAdapters: { os }` (a documented `MongoClientOptions` field). Production code is unaffected: plain node
  connects fine (verified).
- **`content-disposition` pinned to `^1`** (the same major version Express 5 uses). The current v3 is ESM-only
  and cannot be `require`d by ts-jest's CommonJS output. v1's API is the one in A7: `contentDisposition(name,
  {type:'inline'})`.
- **Upload stores the canonical MIME type from the allow-list**, not the client's `Content-Type` (it cannot be
  trusted; a mismatch is logged at debug level).
- **A7 name fix is guarded:** `fixLatin1FileName` re-decodes only when the name has no chars above U+00FF and the
  bytes are valid UTF-8. This way an RFC 8187 `filename*` (already Unicode) or a genuine latin1 name is not
  corrupted.
- **Test env:** `tests/setup.ts` now gives each test file its own temp `UPLOAD_DIR`, `MAX_UPLOAD_MB=1` (cheap
  413 test) and `MAX_FILES_PER_UPLOAD=3`. `errors.test.ts` expectations were updated accordingly. The Phase 1
  `auth.test` check that assumed "no agents router yet" now uses an unknown route.
- `.dockerignore` excludes `tests/`, so DB tests are run via `scripts/backend-test.sh` (node container), not
  inside the backend image.

### Verification (commands run, results)
- `./scripts/backend-test.sh` → `tsc --noEmit` clean. **Test Suites 9 passed; Tests 76 passed.** Suites:
  `agents` (CRUD, sorted list incl. Hebrew name, 409 create/rename case-insensitive, validation errors, 400/404
  ids, cascade delete incl. chunks/filecontents/conversations/messages/dir), `files` (Hebrew `שלום.txt` upload
  keeps name + exact path + `pending` + enqueue; download same bytes + `text/plain; charset=utf-8` +
  `filename*=UTF-8''%D7%A9%D7%9C%D7%95%D7%9D.txt`; multi-file; 415 `.exe` with nothing stored; 413 oversize with
  `.tmp` cleaned; 413 too many files; 400 no files / wrong field; `../../../escape.txt` stored as `escape.txt`
  under the id path; 404 unknown agent before writing; delete file; reindex 202; `FILE_MISSING`; Drive route
  `{agent, failed}`, 201/200, body validation), `drive` (mocked `fetch`: binary byte-for-byte with Bearer header +
  `supportsAllDrives`, Docs export → `.docx`, Sheets/Slides, **HTTP 403** reason with no token in logs,
  folder/`.doc` rejected without calling Drive, streaming limit with no partial file, early `Content-Length`
  refusal, network error), `storage` (layout, 9 path-escape attempts → `INVALID_PATH`, `removeAgentDir('..'|'')`
  refused, save/remove, `saveStream` limit, `moveIn`), `file-types`, plus the Phase 1 suites.
- `./scripts/node.sh backend npm test` (no Mongo) → 7 passed, 2 skipped; 58 passed, 18 skipped.
- `docker-compose -f docker-compose.yml -f /tmp/rag-docker-config/verify-override.yml build rag-backend && … up -d
  rag-mongo rag-backend` → backend `healthy` (placeholder `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS` as in Phase 1).
- Manual check inside the container (cookie from `docker exec rag-backend npx tsx scripts/dev-cookie.ts`;
  requests made with `node` fetch inside the container):
  - Create agent → 201.
  - Upload `שלום.txt` (35 bytes) → 201, `originalName` "שלום.txt", status `pending`. `GET /agents/:id` shows
    `pending`. Log: `[queue] enqueue (stub, no ingestion yet): agent … file …`.
  - On the host: `backend/data/uploads/6b27d81ddea9b72c8a5a120c/6b27d81ddea9b72c8a5a120d.txt` exists, owned by
    `erez`, with the exact content. `uploads/.tmp` is empty.
  - Download → 200, same bytes, `content-type: text/plain; charset=utf-8`,
    `content-disposition: inline; filename="????.txt"; filename*=UTF-8''%D7%A9%D7%9C%D7%95%D7%9D.txt`.
  - `.exe` upload → 415. `/config/public` lists the 12 extensions, `driveEnabled:false`.
  - `DELETE /agents/:id` → 204, then `GET` → 404 `AGENT_NOT_FOUND`, and the directory
    `backend/data/uploads/<agentId>` no longer exists.
- `docker-compose down`. `docker image prune -f --filter label=com.docker.compose.project=rag` (project-scoped,
  unlike Phase 1's global prune) → 0 B reclaimed. `git status` shows no `.env`, `data/` or `node_modules`.

### Notes for the next phase (3 — ingestion)
- Replace `src/ingestion/queue.ts` but **keep `ingestQueue.enqueue(agentId: string, fileId: string): void`**. It is
  called after upload, after Drive import (per saved file) and on reindex. Reindex already sets `pending` and
  unsets `error`; the queue should clear the old `filecontents`/`chunks` of that file before re-ingesting.
- An agent or file can be deleted while queued or processing. The worker must re-load the agent/file and quietly
  skip it if gone. It must also not recreate content for a deleted file: check again before writing chunks, or
  delete afterwards.
- Stored file path: `storage.pathFor(agentId, fileId, ext)`. Parser choice: `fileTypeFor(name).kind`, or
  `FILE_TYPES[file.ext].kind` (`pdf|docx|spreadsheet|text|image`). The stored `mimeType` is the canonical one
  (useful for vision calls).
- Startup recovery (`index.ts` has a marked spot): re-enqueue files in `pending`/`processing`.
- Tests needing Mongo: use `describeWithMongo` / `connectTestDb` / `disconnectTestDb` from `tests/mongo.ts` and run
  `./scripts/backend-test.sh`. Tests that need tesseract/poppler binaries must run inside the backend image, and
  `.dockerignore` currently excludes `tests/`. Plan for that (e.g. a bind mount of `tests/` in a
  `docker-compose run`, or adjust `.dockerignore`).
- Still needed from the user in `backend/.env`: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, provider keys/model lists,
  `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`.
