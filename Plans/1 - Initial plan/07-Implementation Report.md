## Phase 7 — Frontend: chat (agent/model pickers, streaming, history, search) — DONE, except checks that need real keys or Google sign-in (2026-12-20)

What passed:
- `ng build`: no errors and no warnings. The initial bundle is 475.7 kB, under the 500 kB budget (see Deviations).
- `ng test`: **31 files, 184 tests passed** (Phase 6 ended at 18 files / 95 tests).
- Every component is a folder with `.ts` + `.html` + `.scss` + `.spec.ts`. `grep -rn "template:\|styles:" frontend/src --include=*.ts`
  finds nothing.
- The stack was rebuilt and all three containers came up healthy.
- The browser acceptance flow ran in headless Chrome 121 against the rebuilt containers, with a **throw-away mock
  OpenAI-compatible model server** (see Verification). It covered:
  - picking the agent and model;
  - English and Hebrew questions;
  - streaming text, the tool status line, sources and citations;
  - Stop mid-answer;
  - a reload, then finding the conversation in history;
  - search (Hebrew and English words from old messages);
  - rename and delete;
  - switching models and providers, including a real provider error with Retry;
  - the narrow layout and dark mode.

What was **not** verified:
- **Real model providers.** `backend/.env` still has no `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GOOGLE_API_KEY`.
  "Switching provider models works for every configured key" was checked with two mock OpenAI models (`mock-a`,
  `mock-b`) plus a dummy Anthropic key. The dummy key exercised the real Anthropic `401` → "The Anthropic API key was
  rejected" path in the UI. Answer quality, citation behaviour and reply language of real models remain unobserved,
  as in Phase 4.
- **Real Google sign-in.** As in Phases 5–6, the browser used a dev session cookie (`scripts/dev-cookie.ts`) with the
  placeholder-Google override.
- A real desktop browser. Only headless Chrome 121 was used.

### Built
- **Routing (`app.routes.ts`).** `chat` and `chat/:conversationId` are now **one** route through `chatMatcher`
  (a `UrlMatcher`).
  - With two separate routes, `navigate(['/chat', id])` after the first message destroyed and re-created the page,
    which aborted the running stream.
  - With one route config, the router reuses `ChatPage` and only updates the `conversationId` input.
  - Tested in `app.routes.spec.ts`, and in `chat-page.spec.ts`, which asserts that the component instance is
    unchanged after the URL changes.
- **`shared/markdown/citations.ts`** with `linkCitations` / `linkCitationsInHtml`:
  - `[n]`, `[1, 2]` and `[1][3]` become `<sup class="citation"><a href="#source-n" data-cite="n">n</a></sup>`.
  - Only numbers that exist in the message's `sources` are linked. Text inside `code`, `pre` and existing links is
    not touched.
  - It runs on `marked` output inside an inert `<template>`, **before DOMPurify**, so the sanitiser is still last.
  - `renderMarkdown(source, {citations})` and `<app-markdown [citations]>` are new.
  - The DOMPurify hook no longer adds `target=_blank` to in-page `#…` links.
- **`features/chat/` non-component code:**
  - **`sse-parser.ts`** (`SseParser`):
    - one streaming `TextDecoder('utf-8')` with `decode(chunk, {stream:true})`;
    - buffers until `\n\n`, and normalises CRLF, including a CR and LF split across chunks;
    - multi-line `data:` is joined;
    - comments (`: ping`), unknown types and bad JSON are ignored;
    - `end()` flushes the decoder and parses a last event that has no blank line after it.
  - **`chat-stream.service.ts`** (`ChatStreamService.stream(id, body)` → `Observable<ChatEvent>`):
    - `fetch` POST with `credentials:'same-origin'` and an `AbortController`. **Unsubscribe = abort**; that is how
      Stop works.
    - When the response is not OK, or is not `text/event-stream`, the A5 JSON message becomes a `ChatStreamError`
      (`status`, `code`).
    - **401, and 403 `EMAIL_NOT_ALLOWED`, → `auth.clear()` + `/login?returnUrl=…`**, the same as the HTTP
      interceptor.
    - A 502–504 or network failure gets a readable message, and so does a mid-stream disconnect ("The connection
      was interrupted.").
  - **`chat-session.ts`** (`ChatSession`, provided per page) holds the open conversation: `conversation`,
    `messages` (a view model with a client `key` and a client-only `streaming` status), `state`
    (`blank|loading|ready|not-found|error`), `streaming` and `toolStatus`.
    - `send()` in a blank chat calls `POST /conversations` and then streams. Both steps sit under one parent
      subscription, so Stop also cancels a pending create.
    - Events, as applied to the view:

      | Event | Effect |
      |---|---|
      | `start` | sets the user message id |
      | `token` | appends to the answer and clears the tool line |
      | `tool` | sets the tool line to its `summary` |
      | `sources` | attaches the sources |
      | `title` | updates the conversation and the history row |
      | `done` | marks the answer `complete` |
      | `error` | marks it `error` with the message and the question to retry |

      A stream that ends without `done` or `error` is also an error ("connection closed").
    - `stop()` → `partial`.
    - `retry()` removes the failed pair from the view and sends the question again, with the currently selected
      model.
    - `load(id)` is a no-op when that conversation is already open, which matters right after the create → URL
      change. 404 or 400 → `not-found`.
  - **`chat-history.store.ts`** (`ChatHistoryStore`, provided per page):
    - The list (`limit=100`) is loaded through `switchMap`.
    - Search input is debounced **300 ms** → `?search=`.
    - "Only this agent" → `?agentId=`, and it follows agent changes.
    - Local updates: `upsert` (a new conversation at the top; skipped when it is hidden by the search or filter),
      `setTitle`, `touch` (an answered conversation moves to the top), and `rename` / `remove` (API, then local).
  - **`history-grouping.ts`**:
    - `groupConversations()` puts conversations in *Today / Yesterday / Previous 7 days / Older* by **local
      calendar day** (DST-safe through `new Date(y, m, d+offset)`). It sorts newest first and leaves out empty
      groups. Future timestamps count as Today.
    - `relativeTime()`: "just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", "12 Mar", "12 Mar 2025".
  - **`chat-preferences.ts`**: the last agent and model in `localStorage` (`rag.chat.agentId`, `rag.chat.model`).
    Storage errors are ignored.
- **Components** (each `<name>.{ts,html,scss,spec.ts}`):

  | Component | What it does |
  |---|---|
  | `chat-page/` (replaced the placeholder in place) | Layout: history panel on the left (300 px); under 900 px it becomes an overlay with a scrim, opened from a header button. On the right: header, conversation title (`dir=auto`), message list and composer. Loads agents, models and history. **Agent:** explicit choice → `?agentId=` → remembered → first. **Model:** conversation/explicit → remembered → `defaultModel` → first available. An opened conversation dictates its agent and model. **Changing the agent** in a conversation starts a new chat. **Changing the model** `PATCH`es the open conversation. Also shows a "Conversation not found" state, a load-error state, and a welcome block (agent name + description). |
  | `chat-header/` | Agent `mat-select`: name (`dir=auto`) · "N files". Model `mat-select` with one `mat-optgroup` per provider; disabled with "No model provider is configured. Add an API key and model list to backend/.env." when `providers` is empty. *New chat*. On narrow screens: the history toggle, and an icon-only *New chat* so the header fits on one row. |
  | `chat-history/` | Search field (`dir=auto`, clear button), "Only this agent" checkbox, indeterminate progress bar, groups. Rows show the title (`dir=auto`), agent name (`dir=auto`), relative time (refreshed every minute) and, when searching, a 2-line snippet (`dir=auto`). The active row is highlighted (`aria-current`). The row menu has *Rename* (dialog) and *Delete* (confirm). Empty, no-match and failed (Retry) states. |
  | `message-list/` | The scroll container. Auto-scroll follows new text while within 48 px of the bottom. **Only user-caused scrolls pause it**: wheel (wheel-up pauses at once), touch, scroll keys, or a scrollbar drag. Reflow scrolls re-pin it, as does a `ResizeObserver` while pinned. `overflow-anchor: none`. A *Jump to latest* button appears while paused. |
  | `chat-message/` | **User:** a right-aligned bubble, `dir=auto`, `pre-wrap` plain text. **Assistant:** full-width `<app-markdown>` with citations; a status line with a spinner ("Thinking…" or the tool summary) while streaming; markers for *partial* ("Stopped — this answer is incomplete.") and *error* (the message, plus *Retry* when the question can be retried). Source chips show `n`, file name (`dir=auto`) and label; they link to the download URL in a new tab, with the snippet as `matTooltip`. Clicking a `[n]` citation scrolls to its chip and highlights it for 1.6 s. Copy button (CDK `Clipboard`) and the model id. |
  | `chat-composer/` | `cdkTextareaAutosize` textarea (1–8 rows, `dir=auto`). **Enter sends; Shift+Enter, or Enter during IME composition, does not.** *Stop* replaces *Send* while streaming. A **warning** line does not block sending: "“X” has no ready documents yet — it can only answer from its instructions." A **disabled reason** blocks the input: no agents, or no model. |
  | `rename-dialog/` | Reactive form: required, not blank, ≤ 200 characters (the backend limit), `dir=auto`. `renameConversation()` emits only a changed, non-empty title. |

- **Small changes elsewhere:**
  - `ConversationsApi.create/get/update` accept `RequestOptions`, so the session uses `quietErrors(…)` for errors it
    shows inline.
  - `NARROW_QUERY` moved to `layout/breakpoints.ts`. `shell.ts` re-exports it, and the shell spec still imports it
    from there.

### Deviations (with reason)
- **One route with a `UrlMatcher` instead of two paths**, as explained in Built.
- **The composer is not disabled** when the agent has no ready files. It shows a warning instead, as the plan's
  parenthesis asks ("still allow sending"). It *is* disabled when there are no agents or no available model, because
  there is nothing to send to.
- **Retry re-sends the question.** It does not regenerate the stored answer, because the API has no regenerate
  endpoint. The backend already saved the failed pair, so after a reload the history shows the failed pair followed
  by the retried one.
- **Errors loaded from history show a generic "The answer could not be generated."** The backend stores no error
  text on `status:'error'` messages.
- **The message body always carries `model`** in addition to the `PATCH` on model change. The backend switches and
  persists the model when it differs (a Phase 4 addition). This also covers opening a conversation whose model is no
  longer configured: the page falls back to the default, and the first message moves the conversation to it.
- **Initial bundle 455.6 → 475.7 kB.** No chat code is in `main`: the static closure of `main` is only Angular,
  CDK and Material modules, checked with `ng build --stats-json`. esbuild includes each module in one chunk with every
  export that *any* entry uses, so the selects, menus and overlays used by the lazy chat page enlarge the
  overlay/a11y/button modules that `main` already shares through the snackbar. It is still under the 500 kB warning
  budget, with no warning.
- **Additions not in the plan:**
  - the narrow-screen history overlay;
  - *Jump to latest*;
  - the welcome block;
  - "Conversation not found";
  - history `limit=100`;
  - the model id shown under each answer.

### Verification (commands run, results)
- `./scripts/node.sh frontend npx ng build` → `Application bundle generation complete`, no warnings. Initial bundle:
  475.71 kB raw / 112.93 kB transfer. Lazy `chat-page` chunk: 213 kB raw / 54.5 kB transfer.
- `./scripts/node.sh frontend npx ng test --watch=false` → **Test Files 31 passed, Tests 184 passed**, run after the
  last code change. No console errors in the run.
  - Two failures along the way were fixed in the code. Neither was a wrong expectation in a test.
    1. `rename-dialog`: a `<form (ngSubmit)>` without `[formGroup]` never submits, and a native submit would reload
       the page.
    2. A `JSDoc` text containing `*/` broke the build once.
- New tests (89):

  | Spec | Tests | Covers |
  |---|---|---|
  | `sse-parser.spec.ts` | 10 | Events split across chunks, including between the two `\n`; **Hebrew split mid-character** (cut inside 2-byte sequences, and one byte per chunk; no U+FFFD); **several events in one chunk**; **`: ping` ignored** (also inside an event); CRLF split across chunks; last event without a blank line; unknown, empty and bad-JSON blocks; multi-line data. |
  | `chat-stream.service.spec.ts` | 6 | POST, `credentials: same-origin`, JSON body and incremental events; unsubscribe aborts the fetch; a 409 JSON error; **401 → `auth.clear()` + `/login`**; a 502 page and a network failure; a mid-stream break. |
  | `chat-session.spec.ts` | 9 | Create then stream, and every event type; later turns go straight to the stream; stop → partial + abort; error + retry; 409 and stream-without-done; a failed create; load with partial/error, no reload of the same id, 404; reset; `toView`. |
  | `chat-history.store.spec.ts` | 6 | List; **300 ms debounce** with a Hebrew term; agent filter; failure keeps the list; upsert, title, touch, rename, remove; filtered upsert. |
  | `history-grouping.spec.ts` | 5 | **Day boundaries** (midnight, 23:59, 7 days, future); order and empty groups; a month/year boundary; relative times. |
  | `citations.spec.ts` | 7 | **Linking** `[n]`, `[1, 2]`, `[1][3]` in Hebrew text; unknown numbers left alone; no sources → nothing; code, `pre` and links untouched; **DOMPurify still strips `<script>`/`onerror`** around citations. |
  | `app.routes.spec.ts` | 3 | `chatMatcher`. |
  | `chat-page.spec.ts` (replaced) | 11 | Through the real router with `chatMatcher`, plus the real session and store; the stream is mocked. Default selections; `?agentId=` + the no-ready-files warning; localStorage; no provider → disabled; **create → URL `/chat/c1` on the same instance, without a reload** → tool line, tokens, citation, chip href, title in the header and the history; Stop; opening `/chat/:id` selects its agent and model, and a model change → `PATCH`; agent change → `/chat`; not found; narrow overlay; history limit. |
  | `chat-header.spec.ts` | 4 | Material select harnesses: agent options with file counts; model optgroups; disabled with the message; New chat and the toggle. |
  | `chat-history.spec.ts` | 7 | Groups and row content with `dir`; active row; debounced search and snippet; the agent filter; Rename and Delete through the `MatMenuHarness`. |
  | `message-list.spec.ts` | 8 | Rendering; follows when at the bottom; **wheel-up pauses, Jump resumes**; returning to the bottom resumes; a reflow scroll keeps it pinned; a scrollbar drag counts as the user's; the `ResizeObserver` re-pin; retry forwarding. |
  | `chat-message.spec.ts` | 6 | Bubble; markdown, citation, chip href/target/tooltip, model; citation click → highlight; streaming states; partial/error/Retry; copy. |
  | `chat-composer.spec.ts` | 6 | `dir`/autosize; Enter sends trimmed text; Shift+Enter and IME; Send button; Stop while streaming; warning vs disabled reason. |
  | `rename-dialog.spec.ts` | 3 | Prefill, trimmed save; blank refused; `renameConversation()` filtering. |

- **Layout check:** a script finds every `@Component` file in a folder of the same name with its `.html`, `.scss`
  and `.spec.ts`, and `grep -rn "template:\|styles:" frontend/src --include=*.ts` finds nothing. The largest new file
  is `chat-session.ts` at 244 lines.
- **Stack.**
  - The override `/tmp/rag-docker-config/verify-override-p7.yml` is outside the repo. It sets:
    - placeholder Google settings, as in Phase 6;
    - `OPENAI_API_KEY=sk-mock…`, `OPENAI_BASE_URL=http://rag-mock-llm:8080/v1`, `OPENAI_MODELS=mock-a,mock-b`,
      `DEFAULT_MODEL=mock-a`;
    - `ANTHROPIC_API_KEY=sk-ant-dummy…`.
  - `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose -f docker-compose.yml -f …/verify-override-p7.yml up -d --build`
    → `rag-mongo`, `rag-backend` and `rag-frontend` are **Up (healthy)**. `/api/health` →
    `{"status":"ok","mongo":"up","embeddings":"ready"}`.
  - **Mock model server.** `/tmp/rag-p7/mock-llm/server.js` is about 90 lines of plain Node, run as container
    `rag-mock-llm` on `rag_rag_internal`. It implements `POST /v1/chat/completions`, streaming and non-streaming:
    - Turn 1 returns a `search_documents` tool call with the user's question.
    - After the tool result, it streams an answer word by word (90 ms per word) that quotes the first `[n]` passage
      of the tool output and cites it. Hebrew questions get a Hebrew answer.

    It is test scaffolding only; nothing in the repo refers to it.
  - `GET /api/models` → OpenAI `mock-a`, `mock-b` and Anthropic `claude-*-5-5`, with `defaultModel: "mock-a"`.
  - Agents were created over the API: **House** (Hebrew system prompt; `sample.pdf`, `hebrew.docx`, `notes.md`) and
    **Car** (`hebrew-english.png`, `two-sheets.xlsx`). All files were `ready` within 12 s.
  - `curl -N` through nginx (`127.0.0.1:5240`) → `start`, `tool start "Searching documents: When was the boiler
    serviced?"`, `tool end "Found 4 passage(s)…"`, then incremental `token` events.
- **Browser (browserless/chrome = Chrome 121 on `rag_rag_internal`, dev cookie through the JSON `context`).**
  Screenshots were checked visually. **Zero console errors in all runs.**
  1. `/chat?agentId=<House>` → header "House · 3 files" / "mock-a", and the welcome block.
  2. Asked "When was the boiler serviced?" with Enter.
     - The URL became `/chat/<id>` 150 ms after sending, without a reload.
     - The status line showed "Thinking…", then "Searching documents: …". This was captured with 60 ms sampling in
       run 2.
     - **Streaming was incremental**: the answer length went 0 → 25 → 52 → 91 → 119 → 149 → 185 → 193 characters
       over 3.7 s, and the Stop button was visible the whole time.
     - At the end: title "When was the boiler serviced?" in the header and the history row (group *Today*, "House ·
       just now"); citation `#source-5`; the chip "5 sample.pdf Page 1" linking to
       `/api/agents/<id>/files/<fileId>/download` with `target=_blank`.
  3. Clicking the citation highlighted the chip (`.flash`). *Copy* → snackbar "Copied to clipboard".
  4. Asked "מתי עבר הדוד טיפול?". Both the bubble and the answer paragraph computed `direction: rtl`, and the answer
     is in Hebrew with its chip.
  5. **Stop** after 68 characters: the text stayed at 68 characters, with the "Stopped — this answer is incomplete."
     marker. The mock logged `client closed mid-answer`, so the abort reached the provider call.
  6. **Reload**, then clicked the history row → 6 messages, 1 partial marker, 3 chips, and the header restored to
     House / mock-a.
  7. **Search** for terms that appear only in message bodies:
     - `deliberately` → the conversation with the snippet "…This answer is deliberately a little longer…";
     - `הזרימה` → the conversation with a Hebrew snippet;
     - `zzzqqq` → "No conversation matches.".
  8. **Model and provider switching:**
     - Picked `claude-haiku-5-5` (the dummy key) and asked → inline "The Anthropic API key was rejected" with
       *Retry*.
     - Picked `mock-b`, then *Retry* → answered by `mock-b`, citing `notes.md`.
  9. **Rename** through the row menu to "שיחה על הדוד" → the row updated and renders RTL.
  10. **Agent switch** to Car → `/chat`, empty, welcome "Car". Asked "What is the car policy number?" with `mock-a`
      → it cited only `hebrew-english.png` (Car's file). The history lists both conversations with their agents.
      "Only this agent" → only the Car row.
  11. **Delete** through the row menu → the dialog "“What is the car policy number?” and all its messages are
      deleted…" → *Delete* → the row is gone and the page is back at `/chat`.
  12. **Narrow (420 px).**
      - The first run showed two problems:
        1. The header took three rows.
        2. After the resize, the list was 158 px above the bottom with *Jump to latest* showing.
      - Instrumenting the second problem showed Chrome's **scroll anchoring** moving `scrollTop` during the reflow.
        The scroll handler took that for the user scrolling up and turned auto-scroll off.
      - Fixed with the user-intent rule, `overflow-anchor: none` and the `ResizeObserver` described in Built. After
        the fix: the header is one row (81 px), the list is at the bottom (0 px), and the history overlay opens over
        a scrim.
  13. **Dark mode** (emulated `prefers-color-scheme: dark`) renders correctly.
  14. **Scroll-up during a live stream.**
      - At the bottom, it followed the text.
      - After a mouse wheel of −500, the view stayed at `scrollTop` 292 while the answer grew from 161 to 306
        characters, and *Jump to latest* was visible.
      - Clicking *Jump to latest* → at the bottom and following again (0 px from the bottom while the text grew to
        474 characters).

### Notes for the next phase (8 — docs and deploy)
- At the end of Phase 7 the verification stack was left up (p7 override, `rag-mock-llm`, `rag-p7-chrome`, and the
  House/Car test agents). Phase 8 reused it, then deleted the test agents and took everything down.
- **README content for the chat flow:** SSE client (`sse-parser.ts` + `chat-stream.service.ts`), the `chatMatcher`
  reason, the citation pipeline (marked → citations → DOMPurify), and the auto-scroll rule.
- **The mock-LLM approach** is a useful way to check the UI without keys. Do not ship it; describe it at most as a
  testing tip.
- **Still needed from the user** in `backend/.env`:
  - `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`;
  - provider keys + model lists (OpenAI/Gemini ids verified at that time);
  - `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`.

  Then repeat steps 2–8 above in a real browser with a real model from every configured provider.
