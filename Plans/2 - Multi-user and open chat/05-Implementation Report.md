## Phase 5 — Model picker, reasoning level, Models page — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

All 36 frontend spec files / 232 tests pass and `ng build` has no warnings (initial bundle 489 kB of 500 kB).
The browser smoke test passes on a throw-away stack with the real provider keys. **The user asked to skip
deployment**, so the last acceptance item ("rebuilt normal stack is healthy") is open, and the live stack still
runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 5 together)
1. The steps of `04-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125. `docker-compose up -d --build` rebuilds the
   frontend image too.
2. In the browser: the model picker lists the provider groups with prices, and `/models` opens.

### Built
- **Models and API:** `ModelOption` has every `ModelRecord` field; `refreshedAt`; `reasoning` on conversations,
  messages and requests; `ModelsApi.refresh()`.
- **`features/chat/model-format.ts`:** `formatPrice`, `formatUsd`, `formatTokens`, `levelLabel`, `filterProviders`.
- **`features/chat/model-picker/`**, the *Reasoning* select in the header, and the level in `ChatPreferences`,
  `ChatPage`, `ChatSession` and the answer footer.
- **`features/models/models-page/`**, route `/models`, nav link *Models*.
- **`shared/relative-time.ts`**; `core/models/model-option.fixture.ts` (for specs).
- **Docs:** `frontend/README.md`, `README.md`, `AI_Context.md`.

### Deviations and choices the plan left open
- **Default in a conversation:** an open conversation with `reasoning: null` shows *Default*, even when a level is
  remembered for that model. The remembered level applies to blank chats and after a model change.
- Changing the model PATCHes `{ model, reasoning }`, not only `model`. Otherwise the server's answer would bring
  back the level of the previous model.
- The picker clears its text when the panel **opens**, which includes focusing. On a bare focus event the text
  would also vanish when the browser window gets the focus back while the panel stays closed.
- When nothing matches, the picker shows a disabled "No model matches …" option. Without any option Material treats
  the panel as closed and never reports the close, so the label would not come back.
- While text is typed, the first match is active, so Enter chooses it.
- `POST /refresh` answers 200 with the old `refreshedAt` when the refresh failed. The page then shows an error message.
- `formatTokens` keeps decimals: 1 048 576 is "1.05M", 8192 is "8.2K".

### Verification
- `NODE_SH_DOCKER_ARGS="--pid host" ./scripts/node.sh frontend npx ng test --watch=false` → 232 passed.
- `NODE_SH_DOCKER_ARGS="--pid host" ./scripts/node.sh frontend npx ng build` → complete, no warnings.
  The budgets in `frontend/angular.json` were raised tenfold during this session, not by this phase; that edit was
  left as it is. The final code was also built in a copy with the committed budgets (500 kB / 4 kB).
- Browser: an empty throw-away MongoDB and network, the new backend `src/` and `node_modules` mounted into the
  existing backend image, the new `dist/` mounted into the existing frontend image, the real `backend/.env`,
  browserless Chrome, agent `zz-test-p5` with `notes.md`. No page errors.

| Check | Result |
|---|---|
| Open the picker | text cleared; OpenAI 34, Anthropic 16, Google Gemini 22, with prices ([screenshot](screenshots/05/1-picker.png)) |
| Type `haiku` | 2 models left ([screenshot](screenshots/05/2-filter.png)); Escape restores "GPT-5.4 mini" |
| `gpt-4.1-mini` | no *Reasoning* select |
| `claude-haiku-5-5` | Default, Low, Medium, High, X-High, Max ([screenshot](screenshots/05/3-reasoning.png)) |
| Question with *High* | `reasoning: "high"` in both requests; footer "Claude Haiku 5.5 · High", also after a reload ([screenshot](screenshots/05/4-answer.png)) |
| Switch the open chat to `gpt-4.1-mini` | PATCH `{ model, reasoning: null }` |
| `/models` | three tables, 72 rows; *Refresh now* moved the time from 12:13:13 to 12:14:14 ([screenshot](screenshots/05/5-models.png)) |
| 390 px wide | header wraps, the panel fits ([screenshot](screenshots/05/6-narrow.png)); level *High* remembered |

Not checked live: the 429 message (covered by a spec) and dark mode.
The throw-away containers, network and files were removed. Production was not touched and is healthy.

### Notes for the next phases
- The initial bundle has 11 kB left before the committed 500 kB warning. `DatePipe` in a lazy page added 12.5 kB to it.
- **Phase 9:** `SendOptions` in `chat-session.ts` is the place for `webSearch` and attachments.
  `Conversation.agentId` is still a plain `string`.
- The newest OpenAI models are `-healthcare` variants and fill the top of the picker.
  `MODELS_EXCLUDE=*-healthcare,gemini-2.5-*` hides them and the Gemini models Google refuses for this key.
