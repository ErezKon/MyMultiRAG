Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 1 — Per-user agents

**Depends on:** 0. **Backend only** (the frontend needs no change: it shows whatever `/api/agents` returns).

**Build**
1. Backup first: run the `mongodump` command from `README.md` ("Backups") into
   `db/backups/rag-before-plan2.archive.gz`; add `db/backups/` to `.gitignore`.
2. `src/config.ts`: `LEGACY_AGENTS_OWNER` (optional string, lower-cased). `.env.example` + README table.
3. `src/db/models/agent.model.ts`: add `ownerEmail: { type: String, required: true, lowercase: true, trim: true, index: true }`;
   remove `unique: true` from `name`; add `AgentSchema.index({ ownerEmail: 1, name: 1 }, { unique: true })`.
4. New `src/db/migrations.ts`, `runMigrations()`, idempotent, called in `src/index.ts` right after
   `connectWithRetry` and before `recoverPendingFiles`:
   - owner = `config.LEGACY_AGENTS_OWNER ?? [...config.allowedEmails][0]`;
   - `AgentModel.collection.updateMany({ ownerEmail: { $exists: false } }, { $set: { ownerEmail: owner } })`
     (raw collection, so validation and timestamps are not involved);
   - if `AgentModel.collection.indexes()` contains `name_1`, `dropIndex('name_1')`;
   - `await AgentModel.createIndexes()`; log how many agents were assigned.
5. `src/agents/agents.service.ts`: every exported function takes the owner email first:
   `listAgents(email)`, `getAgent(email, id)`, `createAgent(email, input)`, `updateAgent(email, id, input)`,
   `deleteAgent(email, id)`, `getAgentFile(email, agentId, fileId)`, `removeFile(email, …)`,
   `markFilePending(email, …)`. All queries filter by `ownerEmail`; another user's agent is the
   existing `404 AGENT_NOT_FOUND`. `assertNameFree` checks inside the owner only. `addFiles(agentId, files)`
   stays as is (called after the owner check).
6. `src/agents/agents.routes.ts` and `src/files/files.routes.ts` (`loadAgent`, drive import, delete,
   reindex, download): pass `currentUser(req).email` (from `src/auth/auth.middleware.ts`).
7. `src/chat/conversations.service.ts` `createConversation`: `getAgent(email, input.agentId)`.
   `src/chat/chat.service.ts` `postMessage`: load the agent with
   `AgentModel.findOne({ _id: conversation.agentId, ownerEmail: user.email })`.
8. Ingestion (`queue.ts`, `ingest.service.ts`) and the retriever work by `agentId` and stay unchanged.
9. Tests: add `ownerEmail` to every `AgentModel.create(...)` in `backend/tests`. New cases in
   `agents.test.ts`, `files.test.ts`, `chat.test.ts`: user B (`second@example.com`, already allowed in
   `tests/setup.ts`) gets `[]` from `GET /agents`; 404 on A's agent for get, patch, delete, upload,
   drive import, file delete, reindex, download and `POST /conversations`; both users can own an
   agent with the same name; the same user gets 409. New `migrations.test.ts` (DB-backed): an
   owner-less agent inserted through the raw collection gets the owner, `name_1` is replaced by the
   compound index, and a second run changes nothing.
10. Docs: `AI_Context.md`; in `README.md`, `backend/README.md` (data model, security notes) and
    `db/README.md` replace "agents are shared" with per-user ownership.

**Acceptance**
- `./scripts/backend-test.sh` → typecheck clean, all suites pass.
- After the rebuild the backend log shows the migration assigned 1 agent; in `mongosh`,
  `db.agents.getIndexes()` lists `ownerEmail_1_name_1` and not `name_1`.
- With the real user's dev cookie, `GET /api/agents` returns "House" with its 28 files and an old
  conversation still opens.
- With a throw-away override that adds a second allowed email: that user gets `[]`, gets 404 for the
  House id and for one of its file download URLs, and can create and delete its own `zz-test-house`.
- The stack is back on the normal configuration and healthy.
