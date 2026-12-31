# Phase 2 — Agents, file storage, Google Drive import (no indexing yet)

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** 1.

**Build**
1. `files/file-types.ts`: the A6 allow-list (ext → kind, expected mime types), `acceptedExtensions`,
   and the Drive export map for Google-native mime types.
2. `agents.service.ts` + `agents.routes.ts`: CRUD per A5; duplicate name → 409; cascade delete per A4.
3. `storage.service.ts`: `saveBuffer/saveStream(agentId, fileId, ext)`, `pathFor`, `remove`,
   `removeAgentDir`; creates directories on demand; rejects any resolved path outside `UPLOAD_DIR`.
4. `files.routes.ts`:
   - Upload: multer **disk storage into a temp dir under `UPLOAD_DIR/.tmp`**, limits from config,
     fix the file name encoding (A7), validate extension, move to the final path, push the file
     subdocument with `status:'pending'`, then call `ingestQueue.enqueue(agentId, fileId)`.
     In this phase `ingestion/queue.ts` exports a stub whose `enqueue` only logs (Phase 3 replaces it).
   - Delete, download (stream with correct `Content-Type` + inline disposition), reindex (sets
     `pending`, enqueues).
5. `drive.service.ts`: for each `{id,name,mimeType}` call
   `https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true`, or
   `…/files/<id>/export?mimeType=<target>` for Google-native types, with
   `Authorization: Bearer <accessToken>` using global `fetch`; stream to disk; enforce
   `MAX_UPLOAD_MB` while streaming; append the export extension to the name. Per-file failures are
   collected and returned as `{agent, failed:[{name, reason}]}` (extend the A5 response
   accordingly and note it in `Plans/1 - Implementation Report.md`). The access token is used once and never stored/logged.
6. `GET /config/public` returns real values (`driveEnabled` = picker key and app id both set).
7. Tests: supertest against the app with Mongo from compose **or** mocked models (state which in
   `Plans/1 - Implementation Report.md`): agent CRUD + validation errors, upload of a Hebrew-named `.txt` keeps the name,
   unsupported extension → 415, oversize → 413, path-escape attempt rejected, Drive service with
   `fetch` mocked (binary, Google-native export, HTTP 403 from Drive).

**Acceptance**
- typecheck + tests pass.
- Manual (inside the container or via a temporary signed cookie minted with a small script in
  `backend/scripts/dev-cookie.ts`): create agent → upload `שלום.txt` → file exists at
  `backend/data/uploads/<agentId>/<fileId>.txt`, agent shows it `pending`, download returns the same
  bytes and a UTF-8 file name → delete agent removes the directory.

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
