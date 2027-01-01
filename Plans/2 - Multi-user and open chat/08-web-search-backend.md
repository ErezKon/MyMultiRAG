Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 8 — Web search in open chat (backend)

**Depends on:** 6 (and 4 for Gemini).

**Build**
1. `config.ts`: `WEB_SEARCH_MAX_USES`. `conversation.model.ts`: `webSearch: { type: Boolean, default: false }`.
   `message.model.ts` `SourceSchema`: `fileId` optional, `kind` (`'file' | 'web'`, default `'file'`), `url`.
2. New `src/llm/web-search.ts`:
   - `webSearchTool(provider)`: openai → `tools.webSearch()` from `@langchain/openai`; anthropic →
     `tools.webSearch_20250305({ maxUses: config.WEB_SEARCH_MAX_USES })` from `@langchain/anthropic`;
     google → `{ googleSearch: {} }` only if Phase 4 recorded that it is supported, else `null`.
     Confirm the helper names in the installed `dist/tools/index.d.ts` of both packages.
   - `extractWebSources(message)` (pure) → `{ url, title, snippet }[]`, unique by URL, max 10, in
     order of first appearance. Read: OpenAI text blocks' `annotations` (`url_citation`: `url`,
     `title`); Anthropic text blocks' `citations` (`url`, `title`, `cited_text`) and
     `web_search_tool_result` blocks (`url`, `title`); Gemini
     `response_metadata.groundingMetadata.groundingChunks[].web` (`uri`, `title`). Before coding,
     capture one real final message per provider (log it at `debug` in a throw-away script, never
     commit the script) and save trimmed copies as fixtures `tests/fixtures/web-*.json`.
3. `conversations.service.ts` create / update and `chat.service.ts` `MessageBody`: `webSearch?: boolean`.
   Effective = requested (body, else conversation) **and** open chat **and** `record.webSearch`.
   A request with `webSearch: true` on an agent conversation → `400 OPEN_CHAT_ONLY`; a model without
   support silently runs without search. Save the effective value on the conversation.
4. Open-chat runner: when effective, pass `tools: [webSearchTool(provider)]` to `streamPlainAnswer`,
   build the prompt with `webSearch: true`, send the synthetic `tool` event (A5) after `start`, and
   after the stream map `extractWebSources(message)` to sources
   `{ n, kind: 'web', url, fileName: title || hostname, label: hostname, snippet }` for the `sources`
   event and the stored message.
5. `safeErrorMessage`: a 400 whose message mentions web search / the search tool →
   `This model cannot use web search; turn it off or pick another model`.
6. Tests: `web-search.test.ts` (extraction for the three fixtures, de-duplication, cap, a message
   with no citations → `[]`, the tool per provider); `chat.test.ts`: tool passed only when effective,
   the synthetic event, web sources stored, 400 on an agent conversation.
7. Docs: backend README ("Web search": per-provider tool, that providers bill each search, known
   limit: a very long Anthropic search turn can end with `pause_turn` and a shortened answer),
   `AI_Context.md`.

**Acceptance**
- `./scripts/backend-test.sh` passes.
- Live via `curl -N`, one model per provider with `webSearch: true`: a question about something
  recent is answered; the `sources` event has `kind: 'web'` items with real URLs; the same question
  with `webSearch: false` has no web sources. If Gemini has no search tool (Phase 4 path B), say so.
- Rebuilt normal stack is healthy.
