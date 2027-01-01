## Phase 8 — Web search in open chat (backend) — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 33 suites / 330 tests pass. The live checks pass on a throw-away stack with the real
provider keys, for all three providers. **The user asked not to deploy**, so the last acceptance item ("rebuilt normal
stack is healthy") is open, and the live stack still runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 8 together)
1. The steps of `07-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125.
2. With a dev cookie: create an open chat, send a question about something recent with `"webSearch": true`; the `sources`
   event has `kind: 'web'` items. Delete the conversation afterwards.

### Built
- **`src/llm/web-search.ts`:** `webSearchTool`, `extractWebSources` (pure), `toMessageSources`.
- **`config.ts`, `.env.example`:** `WEB_SEARCH_MAX_USES` (5).
- **Models:** `conversations.webSearch`; `messages.sources[]` has `kind` and `url`, and `fileId` is optional.
- **`conversations.service.ts`, `chat.service.ts`:** `webSearch` in create, update and message; the synthetic `tool` event;
  web sources sent and stored; the new error text. `webSearch: true` with an agent is `400 OPEN_CHAT_ONLY` in all three.
- **`sources.ts`:** file sources also carry `kind: 'file'`.
- **Tests:** new `web-search.test.ts` with three fixtures (trimmed real answers); a "web search in open chat" group in
  `chat.test.ts`; cases in `plain-stream`, `sse`, `config` and `sources`.
- **Docs:** `backend/README.md` ("Web search"), `db/README.md`, `AI_Context.md`.

### Deviations (with reason)
- **Order of sources.** The plan says first appearance, max 10. One Anthropic search returns 10 results before the text, so
  they fill the list and a page cited from a later search would be lost. Cited pages now come first, then the other results.
- **Site label for Gemini.** Its links are redirects on `vertexaisearch.cloud.google.com`; `label` is then the title, which
  is the real domain.
- **Only `http(s)` links** are kept, because the UI turns them into links.
- **OpenAI annotations** arrive from LangChain as `type: 'citation'`, not `url_citation`. The code reads `url` and `title`
  whatever the type.

### Added (not in the plan)
- **`streamPlainAnswer`** puts a blank line between text before and after a provider's search, as the agent chat does. Live,
  "…then Go.The newest…" ran together. Gemini gives no marker for a search, so there it can still happen.

### Verification
- Tests: throw-away `mongo:8` as in `06-Implementation Report.md` (`zz-p8-…`), three commands at the same time (29 s):
  `npx tsc --noEmit`; `npx jest --runInBand` on the 9 DB suites (105 tests); `npx jest -w 2` on the other 24 (225 tests).
- Live: `backend/` mounted read-only into the existing backend image, the same MongoDB, `backend/.env` with a throw-away
  user, session secret and upload directory; `curl -N`.

| Check | `gpt-5.6-luna` | `claude-haiku-5-5` | `gemini-3.8-flash` |
|---|---|---|---|
| Latest Node.js, `webSearch: true` | 26.15.1, 1 source | 26.15.1, 10 sources | 26.15.1, 2 sources |
| The same, `webSearch: false` | cannot verify, `[]` | outdated, `[]` | outdated, `[]` |
| Hebrew question + image + search (setting kept from turn 1) | image read, 1 source | image read, 9 sources | image read, 2 sources |
| Events | `start, tool, token…, sources, title, done` | same | same |

13 older models that the catalog marks as searchable: 11 answered. `gemini-2.5-flash` and `-flash-lite` are refused by Google
("no longer available to new users"), as in Phase 3; that is not about search.

Not checked live:
- The text "This model cannot use web search…": no offered model refused the tool. Its pattern was written without a real
  example and is covered by made-up messages only.
- `pause_turn`, and whether the links open in a browser.

The throw-away containers, network and files were removed. Production was not touched.

### Notes for the next phases
- **Phase 9:** the `tool` event `web` has no `end`; stop its indicator at the first `token` or at `sources`. Old messages have
  no `kind`: treat that as `file`. The value saved after a message is the effective one, so a model without search turns
  the setting off on the conversation.
- **Sources can be empty with search on:** 5 of the 7 older OpenAI models answered without citing a page.
- **OpenAI drafts:** asked to narrate its steps, `gpt-5.6-luna` once wrote a draft with raw citation marks and then the final
  answer, and once stopped after its first sentence (4 such runs; not seen with normal questions). Its drafts are marked
  `phase: 'commentary'` in the stream; they could be filtered if it bothers.
- Claude Haiku sometimes copies quotes from the pages into its sentences. The text comes like that from the API.
