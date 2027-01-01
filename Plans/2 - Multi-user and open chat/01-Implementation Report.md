## Phase 1 — Per-user agents — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 25 suites / 184 tests pass. The migration and every live acceptance check pass
on a **copy** of the production data. The live stack still runs the old code, because the host cannot
start new containers (see "Blocker"). **The phase is not done until the deployment steps below pass.**

### Blocker: the host is out of PID namespaces
- Every `docker run` fails with `failed to unshare remaining namespaces: No space left on device`.
- The disk is fine (549 GB free). Sharing the host's network, IPC, UTS or cgroup namespace does not help;
  `--pid host` does. So the exhausted resource is PID namespaces (`user.max_pid_namespaces` = 62964).
- Probable cause, not proven: the container `reactmap` (project `/UnownHash`) restarts about every 12 s and
  had restarted more than 84 200 times.
- `docker-compose up -d --build` was therefore **not** run: it would stop the working `rag-backend`, and
  the new container would probably not start. Nothing of the other project was touched.

### Deployment steps still to do
1. Fix the host: stop the crash loop (`docker stop reactmap`). If that does not free the namespaces, raise
   the limit (`sudo sysctl user.max_pid_namespaces=…`) or reboot.
2. Check: `docker run --rm --entrypoint true rag-rag-backend; echo $?` prints `0`.
3. `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build`, then
   `curl -s http://127.0.0.1:5240/api/health`.
4. `docker logs rag-backend 2>&1 | grep migrations` shows `assigned 1 agent(s)`; `db.agents.getIndexes()`
   lists `ownerEmail_1_name_1` and not `name_1`.
5. With the real user's dev cookie: `GET /api/agents` returns "House" with 28 files, and an old conversation
   opens.
6. The second-user check of the phase file, with a throw-away override; then back to the normal configuration.

### Built
- **Backup:** `db/backups/rag-before-plan2.archive.gz` (2.3 MB, mode 600; `db/backups/` is git-ignored).
  Checked with a dry-run restore and two real restores into a throw-away MongoDB (1816 documents).
- **Config:** `LEGACY_AGENTS_OWNER` (optional, lower-cased).
- **Model:** `ownerEmail` on agents; unique index `{ownerEmail, name}` replaces the unique `name`.
- **`src/db/migrations.ts`:** `runMigrations()`, called in `index.ts` between connecting and queue recovery.
- **Ownership checks:** agents service and routes, file routes, `createConversation` and `postMessage`, as
  specified. Ingestion and the retriever are unchanged.
- **Tests:** new cases in `agents`, `files`, `chat` and `config`; new `migrations.test.ts`; `OTHER_USER` in
  `tests/helpers.ts`.
- **Docs:** `README.md`, `backend/README.md`, `db/README.md`, `.env.example`, `AI_Context.md`.

### Deviations (with reason)
- `runMigrations()` first awaits `AgentModel.init()`. On a fresh install `indexes()` fails while the
  collection does not exist, and dropping an index should not race with mongoose's own index build.
- A migration failure stops the startup (the plan did not say): serving without owners would hide the agents.
- `Agent` JSON now contains `ownerEmail` (the caller's own email). The frontend ignores it.

### Verification
- Tests: the same steps as `./scripts/backend-test.sh` with `--pid host` added. That script sets
  `NODE_SH_DOCKER_ARGS` itself, so it was not used directly and is unchanged. With `TEST_MONGODB_URI`
  exported as the script does:
  `NODE_SH_IMAGE=rag-rag-backend NODE_SH_DOCKER_ARGS="--pid host --network rag_rag_internal -e TEST_MONGODB_URI" ./scripts/node.sh backend npx jest --runInBand`.
  The final run was split into typecheck, 18 suites without a DB (119 tests) and 7 DB suites (65 tests), run
  in parallel. The DB suites must stay sequential among themselves: they share `rag_test`.
- Rehearsal: the backup restored into a throw-away MongoDB, a copy of the uploads, the new `src/` mounted into
  the existing backend image, and a second allowed email.

| Check (on the copy) | Result |
|---|---|
| First start | `dropped index agents.name_1`, `assigned 1 agent(s)`; `updatedAt` of House unchanged |
| Indexes | `_id_`, `ownerEmail_1`, `ownerEmail_1_name_1` |
| Second start / empty database | `assigned 0 agent(s)`, same indexes, healthy |
| Owner | House with 28 files, file download 200, old conversation opens with its messages |
| Second user | `[]`; 404 for House (get, delete), its file (download, reindex, delete) and the conversation |
| Second user's `zz-test-house` | created (201), invisible to the owner (404), deleted (204) |

The rehearsal containers, network and files were removed.

### Notes for the next phase
- Finish the deployment steps above first, then mark this phase as done here and in `AI_Context.md`.
- To roll back after deploying, use the previous code **and** the backup: the old code creates agents without
  an owner, and its unique `name` index cannot be built once two users have an agent with the same name.
