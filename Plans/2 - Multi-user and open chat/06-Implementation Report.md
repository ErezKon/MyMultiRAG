## Phase 6 — Open chat (backend) — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 31 suites / 296 tests pass. The live checks pass on a throw-away stack with the real
provider keys. **The user asked to skip deployment**, so the last acceptance item ("rebuilt normal stack is
healthy") is open, and the live stack still runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 6 together)
1. The steps of `05-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125.
2. With a dev cookie: `POST /api/conversations {"model": "<id>"}`, then a message; the answer streams without
   `tool` events. Delete the conversation afterwards.

### Built
- **`conversation.model.ts`, `conversations.service.ts`:** `agentId` may be `null`; optional in create;
  `?agentId=none` lists open chats.
- **`src/chat/open-chat.ts`:** `buildOpenChatPrompt`. **`src/chat/plain-stream.ts`:** `streamPlainAnswer`.
- **`chat.service.ts`** (about 220 lines, so no `turn-runners.ts`): `runAgentTurn` and `runOpenTurn`; everything
  around them is shared.
- **Tests:** new `plain-stream.test.ts`; an "open chat" group in `chat.test.ts`. The disconnect test's HTTP code
  became the helper `disconnectAfterToken`, used by both kinds of chat.
- **Docs:** `backend/README.md`, `db/README.md`, `AI_Context.md`.

### Choices the plan left open
- The prompt has one line that depends on `webSearch`. Phase 6 always passes `false`: the model is told that it
  cannot search and should say when its information may be out of date.
- "Today" is the UTC date.
- `streamPlainAnswer` rejects when the signal fired, even if the model ends its stream quietly. It throws when tools
  are given to a model without `bindTools`.

### Verification
- Tests, on an empty throw-away MongoDB instead of `./scripts/backend-test.sh`. That script cannot start containers
  on this host now, and running its steps by hand with the live MongoDB's credentials was refused by the session's
  permission check. From the repo root:
  ```
  docker network create zz-p6-net
  docker run -d --rm --name zz-p6-mongo --network zz-p6-net --pid host --tmpfs /data/db mongo:8
  NODE_SH_IMAGE=rag-rag-backend NODE_SH_DOCKER_ARGS="--pid host --network zz-p6-net -e TEST_MONGODB_URI=mongodb://zz-p6-mongo:27017/rag" \
    ./scripts/node.sh backend sh -c 'npm run typecheck && npx jest --runInBand'
  ```
- Live: the same MongoDB, the new `src/` and `node_modules` mounted into the existing backend image, `backend/.env`
  with a throw-away user and session secret. Two turns per model: English with a "lucky number", then a Hebrew
  question about that number.

| Check | Result |
|---|---|
| `gpt-5.4-mini`, `claude-haiku-5-5`, `gemini-3.8-flash` | both turns answered in the language of the question; the number was remembered |
| Events | `start, token…, sources([]), title, done`; no `title` on the second turn; no `tool` events |
| Stored | `agentId: null`, four messages per conversation, all `complete` |
| `GET /conversations?agentId=none` / without a filter | 3 / 4 conversations |
| Agent chat (`zz-test-p6`, `notes.md`, `gpt-5.4-mini`) | tool call, answer with a citation, source listed |

Not checked: the existing UI in a browser (the frontend is unchanged; its agent-chat API was checked with `curl`),
and stopping an open chat against a real provider (covered by tests).
The throw-away containers, network and files were removed. Production was not touched.

### Notes for the next phases
- Gemini streams few, large chunks (2 to 3 per short answer).
- **Phase 7:** `streamPlainAnswer` takes `userContent` as text or content blocks, but `HistoryMessage.content` is
  still a string, so attachments in earlier turns need a change there.
- **Phase 8:** pass `tools` in `runOpenTurn` and set `webSearch` in the prompt; the returned `message` is the merged
  one (metadata included). `runOpenTurn` returns only the text today, and `sources` is fixed to `[]` in `postMessage`.
- **Phase 9:** the frontend type `Conversation.agentId` is still `string`; it must become `string | null`.
