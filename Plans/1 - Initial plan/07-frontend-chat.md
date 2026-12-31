# Phase 7 — Frontend: chat (agent/model pickers, streaming, history, search)

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** 4, 5 (6 recommended).

**Component file layout (applies to every component this phase creates):** one folder per component
named after it, holding `<name>.ts`, `<name>.html`, `<name>.scss`, `<name>.spec.ts` — no inline
templates or styles, also not in spec test hosts (see `Plans/00-MASTER.md` A7). Services/helpers stay
in the feature folder beside the component folders.

**Build**
1. Layout: left panel = history; main = conversation.
   - Header: **agent select** (all agents; shows file count), **model select** (grouped by provider
     from `GET /models`; disabled with an explanatory message when no provider is configured),
     "New chat" button. Last-used agent and model are remembered in `localStorage`.
     Changing the agent starts a new conversation; changing the model `PATCH`es the current one.
   - History panel: search box (debounced 300 ms → `?search=`), conversations grouped *Today /
     Yesterday / Previous 7 days / Older*, each row = title (`dir="auto"`), agent name, relative
     time, search snippet when searching; row menu *Rename* / *Delete*. Optional filter "only this
     agent".
2. Conversation view: message list (user right-aligned bubble, assistant full-width markdown),
   `dir="auto"` per message, auto-scroll that pauses when the user scrolls up, copy-message button.
   Composer: autosizing textarea (`dir="auto"`), Enter sends, Shift+Enter newline, *Stop* button
   while streaming (aborts the fetch). Disabled with a hint if the agent has no `ready` files
   (still allow sending — the agent may answer from its prompt alone — but show the warning).
3. `ChatStreamService`: `fetch('/api/conversations/:id/messages', {method:'POST',
   credentials:'same-origin', signal})`, incremental SSE parser per A7, exposes an
   `Observable<ChatEvent>`/signal. A first message in a blank chat creates the conversation
   (`POST /conversations`) and then streams; the URL becomes `/chat/:id` without reloading.
   Handle `tool` events as a subtle status line ("Searching documents…"), `sources` as chips under
   the answer (file name + label; click opens the download URL in a new tab; tooltip = snippet),
   `title` updates the history row, `error` shows an inline retry affordance, HTTP 401 → login.
   Render `[n]` citations in the answer as small superscript links to the matching source chip.
4. Messages with `status:'partial'`/`'error'` loaded from history are marked as such.
5. Tests: SSE parser (events split across chunks, multi-byte Hebrew split across chunks, multiple
   events in one chunk, `: ping` comments ignored), history grouping, citation linking — plus a
   `<name>.spec.ts` for every new component (and replace the placeholder
   `features/chat/chat-page/chat-page.{ts,html,scss,spec.ts}` in place).

**Acceptance**
- `ng build` + `ng test` pass; stack rebuilt.
- Every component follows the folder layout: `.ts` + `.html` + `.scss` + `.spec.ts`, no inline
  `template:`/`styles:` anywhere under `frontend/src` (check with `grep -rn "template:\|styles:" frontend/src --include=*.ts`).
- In a browser (same caveat as Phase 6): pick agent + model, ask in English and in Hebrew, see
  streaming text, tool status, sources; stop mid-answer; reload and find the conversation in
  history; search finds a word from an old message (Hebrew and English); rename and delete work;
  switching provider models works for every configured key.

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
