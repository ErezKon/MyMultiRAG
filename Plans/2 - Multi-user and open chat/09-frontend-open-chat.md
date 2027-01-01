Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 9 — Frontend: open chat, attachments, web search

**Depends on:** 5, 6, 7, 8.

**Build**
1. Types: `Conversation.agentId: string | null`, `webSearch: boolean`; `Source.kind?`, `Source.url?`,
   `Source.fileId?`; `Attachment { _id, name, mimeType, size }`; `Message.attachments?`;
   `SendMessageRequest.webSearch?`, `.attachmentIds?`; `PublicConfig` + the three attachment fields.
2. `core/api/conversations.api.ts`: `uploadAttachments(conversationId, files): Observable<Attachment[]>`
   (FormData field `files`), `deleteAttachment(conversationId, id)`, `attachmentUrl(conversationId, id)`;
   `list({ agentId: 'none' })` support.
3. Agent selector (`chat-header`): first option "Open chat" with the hint "no documents", value
   `null`. The agent select is enabled even with zero agents. `chat-preferences.ts` stores the
   literal `open` for it.
4. `chat-page`: `selectedAgentId` may be `null` = open chat (explicit choice → remembered → first
   agent → open chat when there are no agents). `disabledReason` no longer requires an agent.
   Welcome text for open chat: the model label and "Chat with the model directly. Attach images or
   PDFs, or turn on web search." Placeholder "Message <model label>…". Switching between an agent
   and open chat starts a new chat (existing `onAgentChange` behaviour). The "Only this agent"
   history filter sends `agentId=none` in open chat; `chat-history.store.ts` treats `null` as a value.
5. `chat-history`: rows of open chats show "Open chat" where the agent name was.
6. `chat-composer`: new inputs `attachmentsAllowed: { image: boolean; pdf: boolean } | null`,
   `maxFiles`, `maxMb`, `webSearchAvailable: boolean`, `webSearch: boolean`; outputs
   `send: { text: string; files: File[] }` (was `string` — update `chat-page` and specs) and
   `webSearchChange`. UI: a paperclip `mat-icon-button` opening a hidden `<input type="file" multiple>`
   whose `accept` is built from the allowed types; a web-search `mat-icon-button` toggle (icon
   `travel_explore`, `aria-pressed`). Client-side checks (type, size, count) report through
   `NotifyService`. Both controls render only in open chat.
7. New component `features/chat/attachment-chips/` (4 files): shows pending files (name, size,
   remove button) in the composer, and stored attachments in a user message (image → thumbnail
   `<img>` from `attachmentUrl`, PDF → link chip that opens in a new tab). `dir="auto"` on names.
8. `chat-session.ts` `send(text, agentId, model, options: { reasoning, webSearch, files })`: create
   the conversation if needed (`agentId` may be `null`) → if there are files, `uploadAttachments`
   → stream with `attachmentIds`. A failed upload fails the answer through the existing `fail(...)`
   path; `stop()` cancels any step. The optimistic user message shows the file names; after `start`
   it has the stored attachments. `retry` re-sends the same attachment ids only if the failed
   message never reached the server; otherwise it re-sends the text alone.
9. `chat-message`: `sourceUrl(s)` returns `s.url` for `kind === 'web'` (chip shows title and
   hostname); user bubbles render `<app-attachment-chips>`.
10. Web-search state in `chat-page`: `selectedWebSearch` (conversation value → remembered preference),
    available only when open chat and `selectedModelInfo().webSearch`; a change is saved to
    preferences and PATCHed to the open conversation.
11. Specs for every changed and new unit: open-chat selection and preference, composer (file
    picking with a fake `File`, limits, toggle), session flow with `HttpTestingController` (create →
    upload → stream body), attachment chips, web source chips, history label and filter.
12. Docs: `frontend/README.md`, `AI_Context.md`.

**Acceptance**
- `ng test --watch=false` and `ng build` pass.
- Browser smoke test (browserless, real backend, screenshots in the report): choose "Open chat",
  send a Hebrew text message (RTL bubble, streamed answer); attach the PNG fixture and ask about it
  (thumbnail in the bubble, answer uses the image); turn on web search and ask about something
  recent (web source chips with working links); the history shows "Open chat"; reload keeps
  everything; an agent chat still cites documents and shows no attach / web controls.
- Rebuilt normal stack is healthy.
