## Phase 2 — Live model catalog — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 28 suites / 232 tests pass. Every live acceptance check passes on a **copy** of
the production data, with the real provider keys. The live stack still runs the code from before Phase 1:
the host still cannot start containers (see "Blocker" in `01-Implementation Report.md`). **Phases 1 and 2
are not done until the deployment steps below pass.**

### Deployment steps still to do (Phases 1 and 2 together)
1. Free the PID namespaces (steps 1 and 2 of `01-Implementation Report.md`). Checked again today:
   `docker run --rm --entrypoint true rag-rag-backend` still exits with 125, and `reactmap` is still
   crash-looping (more than 84 200 restarts).
2. `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build`, then
   `curl -s http://127.0.0.1:5240/api/health`.
3. The Phase 1 checks (steps 4 to 6 of its report).
4. `docker logs rag-backend 2>&1 | grep '\[models\]'` shows one line with three providers, and
   `db.modelsnapshots.countDocuments()` is 1.
5. With a dev cookie: `GET /api/models` has `refreshedAt`; `POST /api/models/refresh` returns a newer one.
6. Optional: remove `OPENAI_MODELS`, `ANTHROPIC_MODELS` and `GEMINI_MODELS` from `backend/.env` (ignored now).

### Built
- **Config:** the three `*_MODELS` variables are gone; `MODELS_REFRESH_HOURS`, `MODELS_FETCH_TIMEOUT_MS`,
  `MODEL_CATALOG_URL`, `MODELS_EXCLUDE` and `MODELS_INCLUDE` are new.
- **`src/utils/http-json.ts`:** `getJson`; its errors hold only origin, path and status.
- **`src/llm/catalog/`:** `models-dev.ts`, `provider-lists.ts`, `build.ts` (pure, A6), `catalog.service.ts`
  (snapshot, refresh, timer, listeners), `types.ts`.
- **`src/db/models/model-snapshot.model.ts`:** collection `modelsnapshots`, one document.
- **Registry, routes, startup, vision** as specified: `POST /api/models/refresh` (6 per hour per IP).
- **Tests:** new `catalog-build`, `provider-lists`, `catalog-service` and a hand-written fixture; rewritten
  `model-registry`, `vision`, `models`; `chat-env.ts` deleted. Helpers `modelRecord` / `providerInfo` in
  `tests/helpers.ts`.
- **Docs:** `README.md`, `backend/README.md` ("Model catalog"), `db/README.md`, `frontend/README.md`,
  `.env.example`, `AI_Context.md`.

### Deviations and choices the plan left open
- `catalog/types.ts` is an extra file: with the types in `model-registry.ts`, the registry and the catalog
  service would import each other. `model-registry.ts` re-exports them.
- OpenAI `webSearch` is `true` when `OPENAI_BASE_URL` is empty (the `auto` rule of A7). The Responses API
  itself arrives in Phase 3. Nothing reads this field yet.
- If **every** provider list fails, the whole previous snapshot stays, including `refreshedAt`.
- A provider missing from the catalog, or without one readable entry, counts as a catalog failure, so a
  format change at models.dev cannot empty the model list.
- A provider with a key but no offered model is left out.
- `MODELS_INCLUDE` entries are validated at startup (`provider:id`).
- On startup, stored models of a provider whose key was removed are hidden at once.
- `POST /refresh` answers 200 also when the refresh fails; `refreshedAt` then does not move.

### Verification
- Tests: the steps of `./scripts/backend-test.sh` with `--pid host` added (that script is unchanged). With
  `TEST_MONGODB_URI` exported as the script does, and
  `NODE_SH_IMAGE=rag-rag-backend NODE_SH_DOCKER_ARGS="--pid host --network rag_rag_internal -e TEST_MONGODB_URI"`,
  three commands through `./scripts/node.sh backend`, in parallel (25 s in total):
  `npx tsc --noEmit`; `npx jest` on the 20 suites without a DB (159 tests); `npx jest --runInBand` on the
  8 DB suites (73 tests, sequential because they share `rag_test`).
- Rehearsal: the Phase 1 backup restored into a throw-away MongoDB, the new `src/` mounted into the existing
  backend image, the current frontend image, and the real `backend/.env`.

| Check (on the copy) | Result |
|---|---|
| First start | `models refreshed: openai 34, anthropic 16, google 22; 78 listed id(s) not in the catalog` |
| `GET /api/models` | Every model has `tool_call: true` in the catalog and a price; every `reasoning` has levels; `refreshedAt` set |
| `modelsnapshots` | 1 document, also after a second refresh |
| `POST /api/models/refresh` | 200 in 0.8 s, newer `refreshedAt` |
| Restart | `loaded stored models of …`, listening 20 ms later, refreshed in the background |
| Existing chat UI (headless Chrome) | 72 models in three groups; Claude Haiku 5.5 chosen, answer streamed with a citation, no page errors |
| `MODELS_EXCLUDE=*-healthcare` | OpenAI 34 → 27, no `-healthcare` id left |
| Keys in the backend log | none |

Not checked live: a gateway (`OPENAI_BASE_URL`), and the daily timer (covered by tests).
The rehearsal containers, network, volumes and files were removed. Production was not touched.

### Notes for the next phases
- **Vision (Phase 4):** the rule "cheapest model that accepts images" picks `gemma-4-26b-a4b-it`, because the
  catalog lists it at price 0. Today that changes nothing: `@langchain/google-genai` refuses it like
  `gemini-4-*`, and Tesseract takes over. After Phase 4 it would really transcribe the scans. Decide then
  whether that is good enough for Hebrew, set `VISION_MODEL`, or change the rule. The cheapest priced Gemini
  model is `gemini-2.5-flash-lite`.
- **Phase 3:** `createChatModel` still takes `ResolvedModel` (`provider` + `id`). When
  `OPENAI_USE_RESPONSES_API` exists, `supportsWebSearch` in `build.ts` must follow it.
- **Phase 4:** Google's effort levels are limited by `SENDABLE_EFFORTS` in `build.ts`.
- **Phase 5:** the empty-state hint in `chat-header.html` still says "Add an API key and model list".
- With no `DEFAULT_MODEL`, the default is the newest OpenAI model, today a `-healthcare` one. Production has
  `DEFAULT_MODEL=gpt-5.4-mini`, which is offered.
