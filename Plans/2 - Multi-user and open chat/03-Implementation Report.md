## Phase 3 — OpenAI Responses API and reasoning levels — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 30 suites / 283 tests pass. The live provider checks pass on a throw-away stack
with the real provider keys. **The user asked to skip deployment**, so the last acceptance item ("rebuilt
normal stack is healthy") is open, and the live stack still runs the code from before Phase 1.

### Deployment steps still to do (Phases 1, 2 and 3 together)
1. The steps of `02-Implementation Report.md`. Its blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125 and `reactmap` is still restarting.
2. With a dev cookie, in a `zz-test-…` agent with one file: a `gpt-6.*` model answers with a
   `search_documents` call and a citation. Delete the agent afterwards.

### Built
- **Config:** `OPENAI_USE_RESPONSES_API`, `LLM_MAX_OUTPUT_TOKENS_REASONING`.
- **`src/llm/reasoning.ts`** (pure): `effectiveLevel`, `reasoningFields`, `outputCap`, `usesResponsesApi`.
  The field names match the installed `.d.ts` files of the three packages.
- **`createChatModel(record, { maxTokens?, reasoning? })`** takes a `ModelRecord`; `bareRecord()` in
  `model-registry.ts` serves an explicit `VISION_MODEL` that is not offered.
- **Data and API:** `reasoning` on conversations and assistant messages; accepted by create, update and
  post message.
- **`safeErrorMessage`:** status 400 has its own text.
- **Tests:** new `reasoning.test.ts` and `llm-provider.test.ts`; new cases in `chat`, `config`, `sse`,
  `catalog-build` and `vision`.
- **Docs:** `backend/README.md` ("Reasoning levels"), `README.md`, `db/README.md`, `.env.example`, `AI_Context.md`.

### Deviations and choices the plan left open
- `reasoningFields` and `outputCap` check the level themselves; `outputCap` gets the config as a third
  argument, so the file stays pure.
- `webSearch` of OpenAI models in `catalog/build.ts` now follows `usesResponsesApi`, as A6 requires.
- Create and update store the posted level as it is. Sending a message stores the **effective** level, so
  switching to a model without that level resets the conversation to `null`.
- Failed and partial answers also carry the level.

### Verification
- Tests: the steps of `./scripts/backend-test.sh` with `--pid host` added (that script is unchanged). With
  `TEST_MONGODB_URI` exported as the script does, and
  `NODE_SH_IMAGE=rag-rag-backend NODE_SH_DOCKER_ARGS="--pid host --network rag_rag_internal -e TEST_MONGODB_URI"`:
  `./scripts/node.sh backend sh -c 'npm run typecheck && npx jest --runInBand'` → exit 0.
- Live: an empty throw-away MongoDB and network, the new `src/` mounted into the existing backend image, the
  real `backend/.env`, `FULL_CONTEXT_MAX_CHARS=0` (so the model must search), agent `zz-test-p3` with
  `notes.md`. Every successful answer had a `search_documents` call and a citation, and the stored
  message carried the level.

| Model | Levels tried | Result |
|---|---|---|
| `gpt-6.1-sol` | default (two turns), `low`, `max` | answered |
| `gpt-6.1-sol`, `OPENAI_USE_RESPONSES_API=false` | default | bug A reproduced: 400, new error text |
| `gpt-6-luna` | `none`, `low`, `max` | answered |
| `gpt-5.4-mini` (production default) | default, `xhigh` | answered |
| `gpt-4.1-mini` (no levels) | `high` posted | answered, level ignored, `null` stored |
| `claude-haiku-5-5` (adaptive effort) | default, `low`, `max` | answered |
| `claude-sonnet-4-6` / `claude-opus-4-5-20251101` | `max` / `high` | answered |
| `claude-haiku-4-5-20251001` (budget) | `low`, `high` | answered |
| `gemini-3.8-flash`, `gemini-4-hydrogen` | `low`, `high` | answered |
| `gemini-2.5-flash-lite`, `gemini-2.5-flash`, `gemini-2.5-pro` | `off`, `low` or `high` | **404 from Google**, see below |

Not checked live: Google token budgets (only the 2.5 models use them) and a real gateway.
The throw-away containers, network and files were removed. Production was not touched and is healthy.

### Notes for the next phases
- **Gemini 2.5 cannot be used with this key:** Google answers "no longer available to new users", although
  its model list and the catalog still have these models. They are offered and always fail. Hide them with
  `MODELS_EXCLUDE=gemini-2.5-*`. This also rules out `gemini-2.5-flash-lite` as `VISION_MODEL`, which the
  Phase 2 report mentions as the cheapest priced Gemini model.
- **Phase 4:** `reasoningFields` (both `google` cases) and `SENDABLE_EFFORTS` in `build.ts` are the places to change.
- **Data retention:** the Responses API stores responses at OpenAI by default; Chat Completions did not go
  through that. LangChain's `zdrEnabled: true` sends `store: false`. The plan does not cover this, so the
  default is unchanged; it is the user's decision.
