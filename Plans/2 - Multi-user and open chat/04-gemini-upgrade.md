Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 4 — Gemini provider upgrade (`@langchain/google`)

**Depends on:** 3. Goal: fix production bug B (images on `gemini-4-*`), unlock Gemini reasoning
levels beyond low/medium/high and Google Search for Phase 8.

**Build — verify first, then choose path A or B**
1. `./scripts/node.sh backend npm install @langchain/google@^0.2 @langchain/core@^1.5.7`, then check
   `npm ls @langchain/core` shows a single deduped copy and `npm audit --omit=dev` is clean.
2. Read `node_modules/@langchain/google/dist/chat_models/types.d.ts` and `…/index.d.ts` and write
   down in the report: the constructor fields for API key, model, max output tokens, retries and
   timeout; the exact `reasoningEffort` / `thinkingLevel` value type; `thinkingBudget`; whether a
   tool object `{ googleSearch: {} }` is accepted by `bindTools` (search the `.d.ts` for `googleSearch`).
3. **Path A (expected):** in `llm-provider.ts` use `ChatGoogle` for provider `google`; map reasoning
   with the `ChatGoogle` column of A7; widen the Google sendable effort set in `catalog/build.ts` to
   the values the type accepts; set `webSearch: true` for Google ids starting with `gemini-` if
   `googleSearch` is supported. Remove `@langchain/google-genai` from `package.json` when
   `grep -rn "google-genai" src tests` is empty.
   **Path B (only if path A fails a live check that cannot be fixed with the smallest change):**
   uninstall `@langchain/google`, keep `ChatGoogleGenerativeAI` and add in `llm-provider.ts` a
   subclass whose getter `_isMultimodalModel` returns `record.input.image`; Google `webSearch` stays
   `false`. Record why.
4. Tests: update `llm-provider.test.ts` for the chosen class; `vision.test.ts` unchanged in meaning.
5. Docs: `AI_Context.md` (package facts), backend README provider notes, `open issues` note if path B.

**Acceptance**
- `./scripts/backend-test.sh` passes.
- Live: a Gemini `gemini-4-*` id from `/api/models` answers a RAG question with tools and streams.
- Live: upload `backend/tests/fixtures/hebrew-english.png` to a `zz-test` agent with `VISION_MODEL`
  empty; the file's `extraction` is `vision` (not `ocr`) and the log has no
  `This model does not support images`.
- Live: Gemini reasoning at the lowest and highest offered level both answer.
- Rebuilt normal stack is healthy.
