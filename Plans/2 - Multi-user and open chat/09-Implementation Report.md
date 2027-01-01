## Phase 9 — Open chat, attachments, web search (frontend) — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

All 38 frontend spec files / 264 tests pass and `ng build` has no warnings (initial bundle 489 kB). The browser smoke
test passes on a throw-away stack with the real provider keys. **The last acceptance item ("rebuilt normal stack is
healthy") is open:** the host still cannot start normal containers, so the live stack was not rebuilt. It is healthy
and runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 9 together)
1. The steps of `08-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125.
2. In the browser: choose *Open chat*, attach an image, turn on web search, ask, then delete the conversation.

### Built
- As in the plan: types, `ConversationsApi`, the header option, `ChatPreferences`, `ChatPage`, history label and filter, composer,
  `features/chat/attachment-chips/`, `ChatSession`, web source chips.
- **Specs:** new `attachment-chips.spec.ts` and `conversations.api.spec.ts`; new cases in every changed unit.
- **Docs:** `frontend/README.md`, `AI_Context.md`.

### Deviations (with reason)
- **Composer input `extensions`** (not in the plan): the picker's `accept` is the server's `chatAttachmentExtensions`, filtered by what
  the model takes, so the list is not repeated in the frontend.
- **Retry has three cases, not two.** After a failed upload there are no ids yet, so the files are uploaded again.
- **Retry after `start` keeps the failed question visible** when it has attachments; otherwise the image would
  disappear from the view although the model still gets it.
- If a retry with the same ids is refused with `INVALID_ATTACHMENT` (the server had taken them, but its reply was lost), the
  next retry sends the text alone.

### Choices the plan left open
- `webSearch` is left out of the request bodies of agent chats.
- In an open chat the history filter is labelled "Only open chats".
- A stored conversation whose agent was deleted is not treated as an open chat. The agent select then shows the
  fallback selection, as before.
- Picked files are dropped when the user switches to an agent. After a switch to a model that does not take them, *Send* explains
  why and keeps the text and the files.
- A question is still required: files alone cannot be sent (the server needs `content`).
- `deleteAttachment` exists in the API client, but nothing calls it: files are uploaded only when the question is sent.
  After *Stop* during or right after the upload, the files stay on the server until the conversation is deleted.
- The site is not repeated on a chip when it equals the title (Gemini).

### Fixed on the way
- The conversation title was squashed in long conversations (`flex: none` in `chat-page.scss`). This was there before the phase.

### Verification
- `NODE_SH_DOCKER_ARGS="--pid host" ./scripts/node.sh frontend npx ng test --watch=false` → 264 passed.
- `NODE_SH_DOCKER_ARGS="--pid host" ./scripts/node.sh frontend npx ng build` → complete, no warnings.
- Browser: throw-away MongoDB and network, the current backend `src/` and `node_modules` mounted into the existing backend
  image, the new `dist/` in the existing frontend image, `backend/.env` with a throw-away user, session secret and upload
  directory, browserless Chrome, agent `zz-test-p9` with `notes.md`. Model: `claude-haiku-5-5`. No page errors.

| Check | Result |
|---|---|
| Choose *Open chat* | welcome text, both controls ([screenshot](screenshots/09/1-open-chat.png)) |
| Hebrew question | RTL bubble, Hebrew answer ([screenshot](screenshots/09/2-hebrew.png)) |
| `hebrew-english.png` | chip while pending ([screenshot](screenshots/09/3-pending.png)), then a thumbnail; the answer quotes `AB-12345` ([screenshot](screenshots/09/4-image.png)) |
| `sample.pdf` | link chip; the answer quotes `W-778899` |
| `locked.pdf` | "password-protected" with *Retry*; the next question works ([screenshot](screenshots/09/5-locked.png)) |
| Web search on | PATCH `{ webSearch: true }`, 10 page chips; the one link opened answered 200 ([screenshot](screenshots/09/6-web.png)) |
| Reload | messages, thumbnail, PDF chip, sources and web-search setting are kept ([screenshot](screenshots/09/7-reload.png)) |
| History | "Open chat" and "zz-test-p9" rows; the filter works |
| Agent chat | cites `notes.md`; no attach or web-search button ([screenshot](screenshots/09/8-agent.png)) |
| 390 px wide | fits ([screenshot](screenshots/09/9-narrow.png)) |

Not checked in the browser: OpenAI and Gemini models in this UI (their backend paths were checked in Phases 7 and 8), *Stop* during
an upload and the retry cases (covered by specs), dark mode, and more than one source link.
The throw-away containers, network and files were removed. Production was not touched.

### Notes for the next phase
- **Phase 10:** `README.md` does not mention open chat yet. Its acceptance needs a working `docker-compose up -d --build`, so the
  host problem has to be solved first.
