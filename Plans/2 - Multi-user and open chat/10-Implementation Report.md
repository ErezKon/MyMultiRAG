## Phase 10 — Documentation, deployment check, open issues — DONE, DEPLOYED BY THE USER (2026-12-31)

**Update after the deployment:** the user rebuilt the stack at 15:07 local time. This also deploys Phases 1 to 9, whose
reports still say "not deployed". All three services are healthy, and the source files in the backend image are identical
to the repository. The checks on the live site are under "Live check" below. Still open: the image prune (the old images are kept as a way
back while the host problem exists), a second account on the live site, and the periodic refresh. `docker run` still fails.

The rest of this report describes the state before the deployment.

The documentation is complete, and all tests and both builds pass. The end-to-end checklist passes on a throw-away stack
with a **copy** of the production data and the real provider keys. **Two acceptance items are open:** the rebuild with
`docker-compose up -d --build` (with the image prune after it), and the checklist on the live site. The host still cannot start normal containers
(`docker run --rm --entrypoint true rag-rag-backend` exits with 125; `reactmap` has restarted 84 627 times). The live
stack was not touched; it is healthy and runs the code from before Phase 1.

### Deployment steps still to do
Done by the user, see above. What is left is in `open issues.md`.

### Built
- **`README.md`:** open chat, live models and reasoning levels in Features; models.dev in the diagram; the new variables; eight
  new or changed Troubleshooting rows; Limitations; attachments in Backups.
- **`backend/README.md`:** compared with the code (routes, error codes, SSE events, variables, indexes). Most of it was already
  right. Added: what data goes to whom, attachments and web pages in the security notes, test conventions.
- **`frontend/README.md`:** a wrong plan path, the meaning of the `start` event, the bundle budget.
- **`db/README.md`:** compared with the schemas; no change needed.
- **`AI_Context.md`:** the "in progress" text is gone; "Current state (end of Plan 2)".
- **`config.test.ts`:** `.env.example` must list exactly the variables of the schema (except `NODE_ENV`, which the image sets).
  `config.ts` exports `ENV_KEYS` for it. `.env.example` needed no change.
- **`open issues.md`.** The path in the comment of `docker-compose.yml` was also corrected.

### Deviations (with reason)
- The checklist ran on a copy, because the live stack cannot be rebuilt.
- `./scripts/backend-test.sh` cannot start containers now. Its typecheck and tests ran with `--pid host` and a throw-away MongoDB.
- The new test is skipped inside the production image, which does not contain `.env.example`.

### Verification
All at the same time, with containers started with `--pid host`:

| Command | Result |
|---|---|
| Backend image: `npm run typecheck && npx jest --runInBand`, throw-away `mongo:8` | 33 suites, 331 tests passed |
| `npx ng test --watch=false` | 38 files, 264 tests passed |
| Clean copy of `backend/`: `npm ci && npx tsc --noEmit` | passed |
| Clean copy of `frontend/`: `npm ci && npx ng build --configuration production` | passed, 489 kB, no budget warning |

The last two repeat the install and build steps of the Dockerfiles; the images themselves were not built.

End-to-end checklist, through nginx, with the code and packages of the clean copies mounted into the existing images:

| # | Check | Result |
|---|---|---|
| 1 | Existing data | Migration assigned 1 agent; "House" with 28 files; 4 conversations open; a new question in an old one: searched, answered with citations |
| 2 | Second user | No agents, no conversations; 404 for House (read, change, file, new conversation) and for a conversation |
| 3 | Models | 34 / 16 / 22 models, all with prices; refresh moved the time; startup line in the log. The periodic refresh was **not** waited for |
| 4 | Agent question, level *High* | `gpt-6-luna`, `claude-haiku-5-5`, `gemini-3.8-flash`: answered with sources. `gpt-6-luna` used the search tool without an error |
| 5 | `scanned.pdf` | `extraction: vision`, 10 s |
| 6 | Open chat, same three models | Image and PDF read, Hebrew answered in Hebrew, web search with 1, 10 and 3 links |
| 7 | Tests | see above |

Also: no API key in the log, and deleting the conversations removed their attachment folders.
Signing in used a development cookie, not Google. The browser was not used again: the frontend code has not changed since
Phase 9, which checked it there. The throw-away containers, network and files were removed.

### Live check (after the deployment)
Through `https://rag.erezserver.uk` with a development cookie. The test agent and test conversations were deleted afterwards; the
database has the same 1 agent, 4 conversations and 20 messages as before.

| # | Check | Result |
|---|---|---|
| 1 | Existing data | Log: `dropped index agents.name_1`, `assigned 1 agent(s)`. "House" with 28 files, all `ready`; the 4 conversations open; a question in a new conversation with "House" was answered with a search and a citation. The user signed in with Google |
| 2 | Second user | Not checked live (one allowed account). Without a cookie: 401 |
| 3 | Models | 34 / 16 / 22, all with prices; refresh works; startup line in the log. Periodic refresh not waited for |
| 4 | Agent question, level *High* | All three providers answered with citations; `gpt-6-luna` used the search tool |
| 5 | `scanned.pdf` | `extraction: vision` |
| 6 | Open chat | All three providers: image, PDF, Hebrew, web search with 1, 10 and 3 links |
| 7 | Tests | Not repeated: the backend sources are the ones tested above, and `docker run` fails |

No warnings or errors in the backend log.

### Notes
- Mermaid was not rendered; the changed diagram got one more line in the same form as its neighbours.
