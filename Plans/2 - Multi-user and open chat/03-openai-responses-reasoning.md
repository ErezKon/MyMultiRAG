Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 3 — OpenAI Responses API and reasoning levels (backend)

**Depends on:** 2.

**Build**
1. `src/config.ts`: `OPENAI_USE_RESPONSES_API` (`auto|true|false`, default `auto`),
   `LLM_MAX_OUTPUT_TOKENS_REASONING` (int, default 32000).
2. New `src/llm/reasoning.ts` (pure): `effectiveLevel(record, requested)` → the level or `null`;
   `reasoningFields(record, level)` and `outputCap(record, level)` per A7. Before coding, confirm
   the field names in `node_modules/@langchain/openai/dist/types.d.ts` (`reasoning`),
   `@langchain/anthropic/dist/chat_models.d.ts` (`thinking`, `outputConfig`) and
   `@langchain/google-genai/dist/types.d.ts` (`thinkingConfig`).
3. `src/llm/llm-provider.ts`: `createChatModel(model: ModelRecord, opts: { maxTokens?, reasoning?: string | null } = {})`.
   Spread `reasoningFields(...)` into each constructor; OpenAI gets `useResponsesApi` per A7. Callers
   that have only `{provider, id}` (an explicit `VISION_MODEL` not in the catalog) pass a minimal
   record: add a small `bareRecord(provider, id)` helper in `model-registry.ts`.
4. Data: `conversation.model.ts` add `reasoning: { type: String, default: null }`;
   `message.model.ts` add `reasoning: { type: String }`.
5. `conversations.service.ts`: `CreateBody` and `UpdateBody` accept `reasoning` (`z.string().trim().max(20).nullable().optional()`).
   `chat.service.ts`: `MessageBody.reasoning` same type; level = `effectiveLevel(record, body.reasoning ?? conversation.reasoning)`
   where an explicit `null` in the body means "default"; save it on the conversation and on the
   assistant message; pass it to `createChatModel`.
6. `safeErrorMessage`: add a branch for status 400 → `The <Provider> request was rejected; try another model or reasoning level`.
7. Tests: `reasoning.test.ts` (table over provider × kind × level, incl. stale level → `{}`, output
   cap rules); `llm-provider.test.ts` (construct each class without network and assert the instance
   fields: `useResponsesApi`, `reasoning`, `thinking`, `outputConfig`, `thinkingConfig`; `auto` with
   and without `OPENAI_BASE_URL`); `chat.test.ts`: the level is validated leniently, stored on the
   conversation and the assistant message, and reaches the mocked `createChatModel`.
8. Docs: backend README (API reference, new "Reasoning levels" section with the A7 table).

**Acceptance**
- `./scripts/backend-test.sh` passes.
- Live, via `curl -N` with the dev cookie (recipe in `AI_Context.md`), in a `zz-test` agent holding
  one fixture file: an OpenAI model that failed before (pick a `gpt-6.*` id from `/api/models`) now
  answers with a `search_documents` tool call and `[n]` citations (production bug A is gone).
- One reasoning model per provider answers with level `low` and with the highest offered level;
  no 400; the stored assistant message carries the level.
- A model without `reasoning` ignores a posted level.
- Rebuilt normal stack is healthy.
