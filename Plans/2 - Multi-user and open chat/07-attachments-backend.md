Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 7 — Attachments in open chat (backend)

**Depends on:** 6.

**Build**
1. `config.ts`: `CHAT_ATTACHMENT_MAX_MB`, `CHAT_ATTACHMENTS_MAX_FILES`, `CHAT_ATTACHMENTS_HISTORY_MAX_MB`.
   `/api/config/public` (in `src/app.ts`) adds the three A5 fields.
2. `src/files/file-types.ts`: `CHAT_ATTACHMENT_TYPES` (`.png .jpg .jpeg .webp .gif` → image,
   `.pdf` → pdf, with MIME types) and `assertChatAttachment(name)` (415 with the accepted list,
   same style as `assertSupported`).
3. Move the multer setup out of `files.routes.ts` into `src/files/upload.middleware.ts` as
   `createUploadMiddleware({ maxMb, maxFiles, assertName })` (keeps `translateMulterError`,
   `fixLatin1FileName`, `cleanFileName`). `files.routes.ts` uses it with its current values: no
   behaviour change, the existing `files.test.ts` must pass untouched.
4. `src/db/models/attachment.model.ts` (A4). `message.model.ts`: `attachments` sub-documents.
5. `src/chat/attachments.service.ts`:
   - `saveAttachments(email, conversation, stagedFiles)`: open chat only (`400 OPEN_CHAT_ONLY`); for
     each file `storage.moveIn(tmp, 'chat-' + conversationId, attachmentId, ext)` and create the document;
   - `deletePendingAttachment(email, conversationId, attachmentId)`;
   - `claimAttachments(email, conversationId, ids, messageId)`: all ids must belong to that
     conversation and user and have `messageId: null`, else `400 INVALID_ATTACHMENT`;
   - `getAttachmentForDownload(email, conversationId, attachmentId)`;
   - `removeConversationAttachments(conversationId)`: delete the documents and
     `storage.removeAgentDir('chat-' + conversationId)`;
   - `toContentBlocks(attachments, record, budgetBytes)`: read each file and return LangChain
     standard blocks — image: `{ type: 'image', source_type: 'base64', mime_type, data }`; PDF:
     `{ type: 'file', source_type: 'base64', mime_type: 'application/pdf', data, metadata: { filename } }`.
     Confirm the block shape in `node_modules/@langchain/core/dist/messages/content/data.d.ts`. An
     attachment the model cannot take (`record.input.image` / `.pdf` false) or that exceeds the
     remaining budget becomes a text block `[Attachment not sent: <name>]`.
6. `src/chat/attachments.routes.ts`, mounted in `app.ts` at `/api/conversations/:id/attachments`
   (`Router({ mergeParams: true })`, same pattern as `filesRouter`): upload, delete, download
   (download headers as in `files.routes.ts`: `contentDisposition(name, { type: 'inline' })`).
   Every route calls `getOwnConversation(email, id)` first.
7. `chat.service.ts`: `MessageBody.attachmentIds` (`z.array(objectId).max(CHAT_ATTACHMENTS_MAX_FILES)`).
   Agent conversation + ids → `400 OPEN_CHAT_ONLY`. For the **new** message, an attachment type the
   model does not accept → `400 ATTACHMENT_NOT_SUPPORTED` (before the stream opens). Claim the
   attachments, store `attachments` on the user message, build `userContent` as
   `[{ type: 'text', text }, ...blocks]`.
   History: extend `HistoryMessage` with optional `attachments`; `loadHistory` selects them; the
   open-chat runner converts history messages newest-first with one shared byte budget
   (`CHAT_ATTACHMENTS_HISTORY_MAX_MB`), then restores chronological order.
8. `conversations.service.ts` `deleteConversation`: also `removeConversationAttachments`.
9. Tests: `attachments.test.ts` (DB-backed; `jest.mock` nothing but the model): upload ok; wrong
   type 415; too large 413; too many 413; agent conversation 400; other user 404; delete pending
   ok, delete after claim 400; download bytes + UTF-8 Hebrew file name; conversation delete removes
   documents and directory. `chat.test.ts`: ids reach the runner as content blocks; unsupported
   model 400; an already claimed id 400; history re-sends within the budget and replaces the rest
   with the placeholder text.
10. Docs: backend README (API, data model, "Attachments" section), `db/README.md` (collection, backup
    note: `backend/data/uploads` now also holds `chat-*` folders), `AI_Context.md`.

**Acceptance**
- `./scripts/backend-test.sh` passes.
- Live via `curl`: upload `hebrew-english.png` and `sample.pdf` (from `backend/tests/fixtures`) to an
  open conversation and ask what they contain, once per provider with a model whose `input.image`
  and `input.pdf` are true: the answer quotes content from the file. A follow-up question without
  attachments is still answered from the file (history re-send).
- Deleting the conversation removes `backend/data/uploads/chat-<id>`. Rebuilt normal stack is healthy.
