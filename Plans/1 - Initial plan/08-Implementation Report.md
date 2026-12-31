## Phase 8 — Documentation, Caddy, end-to-end verification — PARTIAL: everything an AI session can do is done; HTTPS and the real-credential checks wait on the user (2026-12-20)

**Done and verified:**
- The four READMEs: root, `backend/`, `frontend/`, `db/`.
- `AI_Context.md`, final state.
- Compose hardening: log rotation; `restart` was already set on all services.
- The secrets sweep.
- A full `docker-compose down && up -d --build`: 3 healthy containers, data intact.
- Backend and frontend test suites and type checks.
- Data survives `docker-compose restart`.

**Not done, and why:**
- **Caddy entry.** `/caddy/Caddyfile` is still `root:root 644`, and `touch` is denied. The two commands are below
  for the user.
- **DNS.** `rag.erezserver.uk` has **no DNS record**: empty answers from 1.1.1.1 and 8.8.8.8. The server's public
  IP is `94.159.133.104`, the same as `erezserver.uk` and `mg.erezserver.uk`. So `curl -sI
  https://rag.erezserver.uk/api/health` cannot pass yet.
- **Acceptance items 2–5** need `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, the Picker settings and real provider keys
  in `backend/.env`; they are all still empty:
  - real Google sign-in and refusal of a non-allow-listed account;
  - the Drive import;
  - answers from every configured provider.

  The closest possible substitutes were run (see the table at the end), but they are not the real thing.
- **Mermaid diagrams were not render-validated.** Auto mode blocked the attempt: a second headless-Chrome
  container loading the Mermaid library from a public CDN to parse the diagrams. The five diagrams were linted by
  hand and by a script instead (see Verification).

### Built
- **`/RAG/README.md`**, for whoever sets up and runs the system:
  - what it is, and the feature list;
  - a Mermaid `flowchart` of the containers and networks (A1), including the bind mounts and the external APIs;
  - prerequisites, including this server's `~/.docker` permission workaround;
  - the setup walkthrough:
    - **(a) Google Cloud:** project → enable the Drive API and Picker API → consent screen (External, Testing,
      test users) → *Web application* OAuth client with JavaScript origins `https://rag.erezserver.uk` and
      `http://localhost:5240` → an API key restricted to the Picker API and the site referrers → the project
      **number**;
    - **(b)** `cp backend/.env.example backend/.env`, plus a table of the variables that must be set;
    - **(c)** the DNS A record;
    - **(d)** `docker-compose up -d --build` and the health check;
    - **(e)** the Caddy commands and their verification;
  - day-2 operations: status, logs (with the rotation note), restart, update/rebuild with a project-scoped prune,
    applying `.env` changes, and backups (`mongodump` + uploads tarball);
  - a troubleshooting table with 13 rows: the plan's five (model not listed, file stuck `processing`, 403 on login,
    Drive button missing, slow first start) plus key rejected, file in `error`, consent "app not verified",
    `origin_mismatch`, the http cookie bounce, the Picker developer-key error, a config restart loop, and HTTPS
    not reachable;
  - limitations (`.doc`/`.ppt`, scale, embedding change) and the repo layout.
- **`backend/README.md`**:
  - an annotated folder map and the conventions (thin routes, `AppError`, central middleware);
  - a Mermaid **`sequenceDiagram` for ingestion** (upload/Drive → queue → parser → vision/Tesseract → chunk →
    embed → Mongo → poll);
  - a Mermaid **`sequenceDiagram` for a chat turn**: agent ↔ tools ↔ retriever ↔ LLM ↔ SSE, with
    start/tool/token/sources/title/done and the Stop/error note;
  - an **`erDiagram`** of the collections, including the embedded files;
  - the **full env table** (every variable in `config.ts`, including `NODE_ENV`), with notes added from the
    implementation, e.g. that the timeout does not apply to Gemini;
  - the **API reference as built**: every route, the A5 error shape plus **every error code** by status, search
    semantics, and the **SSE event table** including `: ping`, the `"\n\n"` separator and `title` before `error`;
  - supported file types, and **OCR/vision behaviour** (auto-pick order, fallback, circuit breaker, `extraction`,
    bidi stripping);
  - **how retrieval works**: full-context shortcut, the three tools, hybrid vector + keyword search, RRF k=60, the
    citation numbering, the system-prompt rules, and a **tuning table**;
  - **adding a model or provider**, step by step with file names;
  - **changing the embedding model and re-indexing**: mark every file `pending` with one `mongosh` command, then
    recreate the backend so that startup recovery re-ingests everything. This procedure was tested; see
    Verification;
  - tests and type checks through `scripts/backend-test.sh` / `scripts/node.sh`, and the dev-cookie note;
  - security notes: authentication, authorisation, secrets, files, prompt injection, network.
- **`frontend/README.md`** (rewritten):
  - commands, all through Docker;
  - the **one-folder-per-component rule** (A7), with the `grep` check;
  - the structure tree;
  - the routing table, plus the reason for `chatMatcher`;
  - the state approach (signals, page-provided `ChatSession`/`ChatHistoryStore`, `effect` + `untracked`);
  - the auth flow;
  - **the SSE client** (fetch + abort, `SseParser`, events → view, the citation pipeline, the auto-scroll rule);
  - RTL/Hebrew handling;
  - the **Drive Picker flow as one Mermaid `sequenceDiagram`**;
  - **nginx config explained** line by line (resolver variable, SSE buffering, timeouts, upload streaming, caching,
    SPA fallback), and the Dockerfile;
  - a short testing tip on the mock-LLM approach, marked as never for `.env`.
- **`db/README.md`**:
  - container facts (uid 1000, 1 GB cache, the root user created only on the first start);
  - the **collections with their indexes**, checked against `getIndexes()` on the live database;
  - a shell-access one-liner that reads credentials from the container's environment, so the password never
    reaches shell history;
  - **`mongodump` / `mongorestore` through `docker exec rag-mongo`**, streaming the archive through stdin/stdout;
  - what to back up on disk;
  - **how to wipe**: everything, or only the chat history;
  - how to change the Mongo password.

  It has no Mermaid diagram (the plan: "only where it explains something non-trivial").
- **`AI_Context.md`**:
  - the layout now includes the chat feature, `breakpoints.ts`, the citation pipeline, the `scripts/` contents and
    the README descriptions;
  - tooling notes: the mock-LLM recipe, "stop helper containers before `down`", Material harnesses, and
    `ng test --include`;
  - a new **"Current state (end of Phase 8)"** section: the docs map, what is waiting on the user, what was never
    verified with real credentials, and the rules for further work.
- **`docker-compose.yml`**: an `x-logging` anchor (`json-file`, `max-size: "10m"`, `max-file: "3"`), applied to
  **all three services**. `restart: unless-stopped` was already set everywhere (verified with `docker inspect`).

### Caddy and DNS — commands for the user (sudo needed)
```bash
# 1. DNS (at your DNS provider): A record  rag.erezserver.uk → 94.159.133.104
# 2. Caddy (append keeps the bind-mounted inode; do not edit the file with an editor that replaces it):
printf '\nrag.erezserver.uk {\n    reverse_proxy rag-frontend:80\n}\n' | sudo tee -a /caddy/Caddyfile
docker exec caddy caddy reload --config /etc/caddy/Caddyfile
# 3. verify
docker exec caddy caddy validate --config /etc/caddy/Caddyfile
curl -sI https://rag.erezserver.uk/api/health
```
What the session could check before these steps:
- `docker exec caddy wget -qO- http://rag-frontend/api/health` → `{"status":"ok","mongo":"up","embeddings":"ready"}`.
  Caddy therefore already reaches the upstream over the `proxy` network.
- `docker exec caddy caddy validate --config /etc/caddy/Caddyfile` → `Valid configuration` (the current file).

### Deviations (with reason)
- **Report location:** `Plans/08-Implementation Report.md`, following the per-phase convention in `AI_Context.md`.
- **The Caddy entry was not added and HTTPS was not verified**: the file is not writable and DNS is missing. See
  above. The plan foresaw handing these commands to the user.
- **The root flowchart puts `rag-frontend` in its own "proxy + rag_internal" group.** In Mermaid a node belongs to
  only one subgraph. The first draft listed it in two subgraphs, which renders it in only one.
- **The backup in the READMEs uses `mongodump` instead of copying `db/data`.** A copy of a running WiredTiger data
  dir is not guaranteed consistent. The README explains this, and also mentions the cold-copy option.
- **Additions:** the re-index-all procedure (mark pending + restart), "only the chat history" wipe, changing the
  Mongo password, and the extra troubleshooting rows.

### Verification (commands run, results)
- **Full rebuild.**
  - First I stopped the Phase 7 helper containers; otherwise `down` cannot remove the network.
  - Command: `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose -f docker-compose.yml -f
    /tmp/rag-docker-config/verify-override-p7.yml down` then `… up -d --build`. The override holds placeholder
    Google settings, a mock OpenAI endpoint and a dummy Anthropic key; it is outside the repo and now deleted.
  - `docker-compose ps` → `rag-mongo`, `rag-backend` and `rag-frontend` are **Up (healthy)**.
  - `docker inspect` for all three → `restart=unless-stopped log=json-file map[max-file:3 max-size:10m]`.
  - The agents, files and conversation from Phase 7 were still there after `down`/`up`.
- **The README's re-index-all procedure was executed as documented.**
  - The `mongosh … db.agents.updateMany({}, {$set: {"files.$[].status": "pending"}})` one-liner → `matchedCount: 2,
    modifiedCount: 2`. Then the rebuild.
  - Log: `[queue] recovered 5 unfinished file(s)`, then all 5 `ready` within 1.5 s (`sample.pdf`, `hebrew.docx`,
    `notes.md`, `hebrew-english.png`, `two-sheets.xlsx`).
- **Bonus (closes a Phase 3 gap): the vision → Tesseract fallback was exercised live.**
  - Log: `[vision] vision model: anthropic/claude-sonnet-5-5`.
  - Then `[ingest] vision failed, falling back to Tesseract: 401 invalid x-api-key …`.
  - The PNG still ended up `ready` with `extraction: ocr`.
- **The README's `mongodump` one-liner** → a valid 21 KB gzip archive. It was deleted afterwards, because it
  contained test data.
- **Live `getIndexes()`** for all five collections matches the `db/README.md` table. `conversations.agentId` was
  missing from the draft and was added.
- **Tests and type checks:**
  - `./scripts/backend-test.sh` → `tsc --noEmit` clean; **Test Suites 24 passed, Tests 176 passed**.
  - `./scripts/node.sh frontend npx ng test --watch=false` → **Test Files 31 passed, Tests 184 passed**.
  - `./scripts/node.sh frontend npx ng build` → complete, no warnings, initial bundle 475.71 kB.
  - `npx tsc -p tsconfig.app.json --noEmit` and `-p tsconfig.spec.json --noEmit` → clean.
- **`docker-compose restart` (acceptance 6):**
  - Before: 2 agents / 5 files ready / 1 conversation. After the restart, all healthy, and the same counts.
  - `GET /api/conversations?search=הזרימה` and `?search=deliberately` each → 1 hit (`שיחה על הדוד`), with snippets
    from message bodies.
  - The first attempt sent raw Hebrew in the URL; nginx rejects that, while browsers always percent-encode it. With
    `curl -G --data-urlencode` it works.
- **Hardening sweep.** `git ls-files --cached --others --exclude-standard` gives 257 files, the would-be commit set.
  - No `.env`, `backend/data/`, `db/data/`, `node_modules/`, `dist/` or `.angular/` among them. `git status
    --ignored` shows exactly those as ignored.
  - A key-pattern grep (`sk-…`, `sk-ant-…`, `AIza…`, `GOCSPX-`, `ya29.`, private keys, `ghp_`, `xox`, session
    JWTs) finds only the fake `ya29.secret-access-token` / `ya29.token` strings in `backend/tests/drive.test.ts`
    and `files.test.ts`. They are intentional: those tests assert that tokens never leak.
  - A script compared the **actual** secret values in `backend/.env` (Mongo password, session secret, Mongo URI)
    against every file in the commit set → **0 hits**.
- **Mermaid diagrams (5).** Render validation was blocked (see above). A script checked every diagram for the
  common parse traps: `;` inside sequence messages ends the statement, and `<word>` is treated as HTML. It found 4
  lines (3 in the ingestion diagram, 1 in the Picker diagram); all were fixed and the re-lint is clean. The
  `erDiagram` uses only valid cardinalities (`||--o{`, `||--o|`) and quoted attribute comments. **Rendering on
  GitHub has not been seen.** Check it once after pushing.
- **Clean-up:**
  - deleted the two test agents through the API → 204 each, which cascades to their files and conversations;
    `GET /conversations` → `[]`, and `backend/data/uploads` holds only `.tmp`;
  - `docker-compose down`;
  - no `rag-*` containers are left;
  - removed `/tmp/rag-p7` (mock server, cookie file, screenshots) and `/tmp/rag-p8`, plus the p7 override;
  - `docker image prune -f --filter label=com.docker.compose.project=rag` → 0 B.
  - **The stack is left down on purpose**: with the real `backend/.env` the backend would restart-loop on the
    missing `GOOGLE_CLIENT_ID` / `ALLOWED_EMAILS`.

### Acceptance — full end-to-end run: what was executed and what needs the user

| # | Item | Status |
|---|---|---|
| 1 | `down && up -d --build` → 3 healthy; backend + frontend tests and type checks pass | **Executed, passed** (with the placeholder override, because the Google settings are missing) |
| 2 | HTTPS loads; a non-allow-listed account is refused; an allow-listed one gets in | **Needs the user:** DNS + Caddy + `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS`, then a browser sign-in. The 403 path is covered by backend tests (`auth.test.ts`) and the frontend message by `login-page.spec.ts` |
| 3 | Agents House/Car (one Hebrew prompt); PDF, scanned PDF, DOCX, XLSX, TXT/MD, image, plus one Drive file → `ready` | **Uploads executed in Phases 3, 6 and 7** (all types reached `ready`, including scanned PDF and image via OCR; House had a Hebrew system prompt). **Drive import needs the user** (Picker + consent) |
| 4 | Each agent answers only from its own docs, cited; Hebrew ↔ English | **Partly executed with a mock model** (Phase 7): Car's answer cited only Car's file, and House cited House's; retrieval is scoped by agent in code and tests. Real-model answer quality and cross-language answers **need a real key** |
| 5 | The same question with a model from each configured provider | **Needs real keys.** Switching was exercised with mock OpenAI models plus a dummy Anthropic key (the real 401 path) |
| 6 | History lists conversations; search Hebrew and English; data survives restart | **Executed, passed** (Phase 7 browser + Phase 8 restart) |
| 7 | Report honestly what was run vs. what needs the user | This table |

### What the user needs to do next
1. Fill `backend/.env`:
   - `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`;
   - `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`;
   - at least one provider key + model list.

   Follow `README.md` → Setup (a) and (b).
2. Add the DNS A record `rag.erezserver.uk` → `94.159.133.104`.
3. `cd /RAG && DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build`.
4. Run the two Caddy commands above (sudo), then the two verify commands.
5. In a browser:
   1. Sign in (also try a non-allowed account).
   2. Repeat acceptance items 3–5: one Drive import, and one question per configured provider.
6. Commit/push when satisfied. `git status` shows `Plans/1 - init.md` as deleted. That predates this session and
   was left alone.
