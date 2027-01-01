Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 10 — Documentation, deployment check, open issues

**Depends on:** all.

**Build**
1. `README.md`: intro and Features (per-user agents, live model list with prices, reasoning levels,
   open chat with attachments and web search); Configuration table (remove the `*_MODELS` rows, add
   the A3 variables); Troubleshooting (model missing → not tool-capable in the catalog or excluded,
   see `/models` and "Refresh now"; "No model is available"; attachment rejected; web search not
   offered); Limitations (no credit balance: providers do not expose it; catalog prices are
   informational; attachments and web search only in open chat); Backups (chat attachments live in
   `backend/data/uploads/chat-*`); the architecture diagram gains the models.dev call.
2. `backend/README.md`, `frontend/README.md`, `db/README.md`: complete pass so every section matches
   the code (env table, API + SSE reference, data model, model catalog, reasoning, open chat,
   attachments, web search, tests).
3. `AI_Context.md`: layout, conventions, "Current state (end of Plan 2)".
4. `backend/.env.example` final check against `config.ts` (a test in `config.test.ts` may assert
   that every schema key appears in `.env.example`).
5. `Plans/2 - Multi-user and open chat/open issues.md` in the style of
   `Plans/1 - Initial plan/open issues.md`: what could not be verified, known limitations, actions
   for the user (e.g. remove the old `*_MODELS` lines from `backend/.env`).

**Acceptance**
- `./scripts/backend-test.sh`, frontend tests and both builds pass from a clean
  `docker-compose up -d --build`; `docker image prune -f --filter label=com.docker.compose.project=rag`.
- The end-to-end checklist below passes on `https://rag.erezserver.uk` (or `127.0.0.1:5240`).

---

## Verification (end to end, after Phase 10)

1. Sign in as the real user: "House" and the old conversations are there and still answer with citations.
2. A second allowed account (temporary) sees no agents and no conversations of the first one.
3. `/models` lists three providers with prices; "Refresh now" works; the backend log shows the
   startup refresh and (after `MODELS_REFRESH_HOURS`) the periodic one.
4. One agent question per provider with a reasoning level set; OpenAI `gpt-6.*` no longer fails.
5. An image-only PDF uploaded to a test agent is transcribed by the vision model (`extraction: vision`).
6. Open chat: text in Hebrew and English, an image and a PDF attachment, web search with source links.
7. `./scripts/backend-test.sh` and `./scripts/node.sh frontend npx ng test --watch=false` are green.
