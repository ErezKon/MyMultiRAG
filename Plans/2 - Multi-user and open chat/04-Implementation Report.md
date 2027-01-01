## Phase 4 — Gemini provider upgrade (`@langchain/google`) — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

**Path A** was taken. Typecheck is clean and all 30 suites / 284 tests pass. The live checks pass on a
throw-away stack with the real provider keys; production bug B is fixed there. **The user asked to skip
deployment**, so the last acceptance item ("rebuilt normal stack is healthy") is open, and the live stack
still runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 4 together)
1. The steps of `03-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125. The image must be **rebuilt**, because
   the dependencies changed.
2. With a dev cookie, in a `zz-test-…` agent: upload `backend/tests/fixtures/hebrew-english.png`; its
   `extraction` is `vision`. A `gemini-4-*` model answers a question about it. Delete the agent afterwards.

### Package facts (`@langchain/google` 0.2.23, read from its `.d.ts` files and source)

| Topic | Finding |
|---|---|
| API key, model | `apiKey`, `model` |
| Output cap, retries | `maxOutputTokens`, `maxRetries` (from the LangChain base class) |
| Timeout | No constructor field. `LLM_REQUEST_TIMEOUT_MS` still does not apply to Gemini, as before |
| `reasoningEffort` (alias `thinkingLevel`) | `MINIMAL`, `LOW`, `MEDIUM`, `HIGH`, `XHIGH`, in upper or lower case. The type also accepts any other string |
| `thinkingBudget` | `number`, alias of `maxReasoningTokens`. Sent as a budget only for `gemini-2.5*` ids; for others the library turns it into a level |
| `{ googleSearch: {} }` in `bindTools` | Accepted and passed through; also checked live |

`npm ls @langchain/core` shows one deduped copy (1.5.7), and `npm audit --omit=dev` finds 0 vulnerabilities.

### Built
- **`llm-provider.ts`, `reasoning.ts`:** `ChatGoogle` with `reasoningEffort` / `thinkingBudget`.
- **`catalog/build.ts`:** Google levels `minimal, low, medium, high, xhigh`; `webSearch` is `true` for ids
  starting with `gemini-`.
- **`package.json`:** `@langchain/google` added, `@langchain/core` raised to `^1.5.7`, `@langchain/google-genai` removed.
- **Tests:** new or changed cases in `llm-provider`, `reasoning`, `catalog-build`, `sse` and `vision`.
- **Docs:** `backend/README.md`, `AI_Context.md`.

### Changes the plan did not mention (with reason)
- **`message-content.ts`:** with a reasoning level, `ChatGoogle` asks for the thoughts and returns them as `text`
  blocks marked `thought: true`. `contentToText` would have shown and stored them. It now skips them.
- **`safeErrorMessage`:** `ChatGoogle` errors carry `statusCode` instead of `status`. Both are read now; otherwise
  Gemini rate limits and rejected requests would get the generic text.
- **`jest.config.js`:** `@langchain/google` needs `eventsource-parser` and `jose`, which are ESM-only. Jest could not
  load them (10 suites failed), so these two packages are transformed.

### Verification
- Tests: the steps of `./scripts/backend-test.sh` with `--pid host` added (that script is unchanged). With
  `TEST_MONGODB_URI` exported as the script does, and
  `NODE_SH_IMAGE=rag-rag-backend NODE_SH_DOCKER_ARGS="--pid host --network rag_rag_internal -e TEST_MONGODB_URI"`,
  three commands through `./scripts/node.sh backend`, in parallel (28 s in total): `npx tsc --noEmit`; `npx jest` on
  the 22 suites without a DB (207 tests); `npx jest --runInBand` on the 8 DB suites (77 tests).
- Live: an empty throw-away MongoDB and network, the new `src/` and `node_modules` mounted into the existing
  backend image, the real `backend/.env` (`VISION_MODEL` empty), `FULL_CONTEXT_MAX_CHARS=0` (so the model must
  search), agent `zz-test-p4` with `notes.md` and `hebrew-english.png`.

| Check | Result |
|---|---|
| Upload of `hebrew-english.png` | `extraction: vision` (by `gemma-4-26b-a4b-it`); no `does not support images` in the log |
| `gemini-4-hydrogen`: default, `low`, `xhigh` | answered with a tool call and a citation, streamed |
| `gemini-4-hydrogen` `high`: two turns, Hebrew then English | answered from the transcribed image |
| `gemini-4-neon` `xhigh`, `gemini-4-carbon` `high` | answered |
| `gemini-helium` `minimal` and `xhigh`; `gemini-3.8-flash` `low` and `high` | answered |
| `gemini-3.6-flash`, `gemini-3.1-flash-lite` `minimal`; `gemma-4-31b-it` default | answered |
| `gemini-2.5-flash-lite` `low` | **refused by Google** ("no longer available to new users"), as in Phase 3 |
| Thoughts (`high`, called directly) | one `thought` block received, not in the shown text |
| `{ googleSearch: {} }` | answered, with a search query and 3 sources in `response_metadata.groundingMetadata` |
| Wrong key | "The Google Gemini API key was rejected" |

Not checked live: token budgets (only the refused 2.5 models use them).
The throw-away containers, network and files were removed. Production was not touched and is healthy.

### Notes for the next phases
- **Vision model:** the automatic choice is `gemma-4-26b-a4b-it`, because its catalog price is 0. On the fixture its
  Hebrew was correct, but it took 16 to 21 s per image. One run each on the same image:

  | Model | Time | Hebrew |
  |---|---|---|
  | `gemma-4-26b-a4b-it` | 21 s | correct |
  | `gemini-4-hydrogen` | 4 s | correct |
  | `gemini-3.1-flash-lite` | 2 s | the words of one line came out in the wrong order |

  For long scanned PDFs, `VISION_MODEL=gemini-4-hydrogen` is the faster choice, but it is paid. The rule itself is
  unchanged; it is the user's decision.
- **Existing scans** in "House" keep their Tesseract text until they are re-indexed.
- **Phase 8:** Google Search works with `bindTools([{ googleSearch: {} }])`. In the non-streamed answer the sources
  are in `response_metadata.groundingMetadata.groundingChunks`. When streaming, the library puts
  `groundingMetadata` in the chunk's `generationInfo`, not in the message (read in the source, not tried).
- `MODELS_EXCLUDE=gemini-2.5-*` is still advisable.
