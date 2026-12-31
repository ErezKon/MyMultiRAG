# Phase 8 — Documentation, Caddy, end-to-end verification

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** all.

**Build**
1. **`/RAG/README.md`** (high level): what the project is; feature list; one Mermaid `flowchart`
   of the containers/networks (A1); prerequisites; **setup walkthrough** —
   (a) Google Cloud: create project → enable *Google Drive API* and *Google Picker API* → OAuth
   consent screen (External, Testing, add your own account as test user) → OAuth client *Web
   application* with Authorized JavaScript origins `https://rag.erezserver.uk` (and
   `http://localhost:5240` for local) → API key restricted to the Picker API and the site referrer
   → note the project number;
   (b) `cp backend/.env.example backend/.env` and fill it (table of the must-set variables);
   (c) DNS record for `rag.erezserver.uk`; (d) `docker-compose up -d --build`; (e) Caddy entry;
   then day-2 operations: logs, update/rebuild, backup (`db/data`, `backend/data/uploads`),
   troubleshooting table (model not listed, file stuck `processing`, 403 on login, Drive button
   missing, first start slow because the embedding model downloads).
2. **`backend/README.md`**: architecture and folder map; Mermaid `sequenceDiagram` for ingestion and
   another for a chat turn (agent ↔ tools ↔ retriever ↔ LLM ↔ SSE); `erDiagram` of the collections;
   full env table; API reference (A5 as built, including SSE events); supported file types and
   OCR/vision behaviour; how retrieval works (hybrid + RRF + full-context shortcut) and how to
   tune it; how to add a provider/model; how to change the embedding model and re-index; running
   tests and type checks through `scripts/node.sh`; security notes.
3. **`frontend/README.md`**: structure (including the one-folder-per-component rule: `.ts` + `.html` +
   `.scss` + `.spec.ts`, no inline templates/styles — Plans/00-MASTER.md A7), routing, state approach (signals), auth flow, the SSE
   client, RTL/Hebrew handling, Drive Picker flow (one Mermaid `sequenceDiagram`), nginx config
   explained, build/test/dev commands (via Docker, because host Node is old).
4. **`db/README.md`**: collections, indexes, where data lives, `mongodump`/`mongorestore` commands
   through `docker exec rag-mongo`, how to wipe.
   Mermaid only where it explains something non-trivial (the diagrams named above, no more).
5. Update `AI_Context.md` to the final state.
6. **Caddy** — the file is root-owned, so print these for the user to run (append keeps the inode
   that is bind-mounted into the container; do not replace the file with an editor that rewrites it):
   ```
   printf '\nrag.erezserver.uk {\n    reverse_proxy rag-frontend:80\n}\n' | sudo tee -a /caddy/Caddyfile
   docker exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```
   Try the `tee` without sudo first only if permissions have changed; otherwise hand it to the user.
   Afterwards verify `docker exec caddy caddy validate --config /etc/caddy/Caddyfile` and
   `curl -sI https://rag.erezserver.uk/api/health`.
7. Final hardening pass: `git status` shows no secrets/uploads/db data; `grep -rn` for key-like
   strings in tracked files; compose `restart: unless-stopped` everywhere; log rotation
   (`logging: json-file, max-size 10m, max-file 3`) on all three services.

**Acceptance — full end-to-end run**
1. `docker-compose down && docker-compose up -d --build` → 3 healthy containers; backend + frontend
   test suites and type checks pass.
2. `https://rag.erezserver.uk` loads over HTTPS; a non-allow-listed Google account is refused; an
   allow-listed one gets in.
3. Create agents "House" and "Car" (one with a Hebrew system prompt); upload PDF, scanned PDF,
   DOCX, XLSX, TXT/MD and an image; import one file from Google Drive; all reach `ready`.
4. Ask each agent a question whose answer is in only that agent's documents → correct, cited; the
   other agent does not know it (isolation). Ask in Hebrew about an English document and vice versa.
5. Repeat one question with a model from each configured provider.
6. History lists the conversations; search finds Hebrew and English terms; data survives
   `docker-compose restart`.
7. Report honestly which of these were executed by the agent and which need the user (browser
   sign-in and Drive consent normally do).

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
