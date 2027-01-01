## Phase 7 — Attachments in open chat (backend) — IMPLEMENTED AND TESTED, NOT DEPLOYED (2026-12-31)

Typecheck is clean and all 32 suites / 315 tests pass. The live checks pass on a throw-away stack with the real
provider keys. **The user asked not to deploy**, so the last acceptance item ("rebuilt normal stack is healthy") is
open, and the live stack still runs the code from before Phase 1.

### Deployment steps still to do (Phases 1 to 7 together)
1. The steps of `06-Implementation Report.md`. The blocker still exists: checked today,
   `docker run --rm --entrypoint true rag-rag-backend` exits with 125.
2. With a dev cookie, in an open chat: upload `backend/tests/fixtures/sample.pdf`, ask about it, delete the
   conversation, and check that `backend/data/uploads/chat-<id>` is gone.

No migration is needed. The new variables have defaults, so `backend/.env` can stay as it is.

### Built
- As in the plan: configuration, `CHAT_ATTACHMENT_TYPES`, `upload.middleware.ts`, `attachment.model.ts`,
  `attachments.service.ts`, `attachments.routes.ts`, the changes in `chat.service.ts` and `conversations.service.ts`.
- `src/files/send-file.ts` (not in the plan): the download code of `files.routes.ts`, now used by both downloads.
- `files.test.ts` passes untouched.

### Deviations (with reason)
- **Content blocks.** The plan's base64 blocks (`source_type`) match the `.d.ts`, but failed live:

  | Provider class | What happens to the plan's block |
  |---|---|
  | `ChatOpenAI` (Responses API) | The image becomes a Chat Completions block: `400 Invalid value: 'image_url'` |
  | `ChatAnthropic` | Every block is sent twice. The second image copy is declared `image/jpeg`, which gives a 400. A PDF would be paid for twice without an error |
  | `ChatGoogle` | Works |

  Now: images are `image_url` data URLs (as in `vision.ts`), PDFs for Anthropic are its native `document` block, and
  PDFs for OpenAI and Google are the plan's block.
- **Image type from the first bytes.** Anthropic refuses an image whose declared type is wrong, so a PNG saved as
  `.jpg` would fail.
- **Signatures.** `claimAttachments` also takes the model record, so nothing is claimed when the model refuses a type.
  `toContentBlocks` also takes the conversation id (for the path), and its budget is an object shared between messages.
- **`streamPlainAnswer`** takes `PlainMessage[]` (text or blocks) as history. `HistoryMessage.content` stays a string.

### Choices the plan left open
- The files of the new message do not count against `CHAT_ATTACHMENTS_HISTORY_MAX_MB`; only `CHAT_ATTACHMENT_MAX_MB`
  and `CHAT_ATTACHMENTS_MAX_FILES` limit them. With the defaults that is up to 50 MB, which a provider may refuse.
- A file missing on disk also becomes `[Attachment not sent: <name>]`.
- Deleting an attachment that was already sent is `400 INVALID_ATTACHMENT`.
- Files that are uploaded but never sent stay until the conversation is deleted.

### Added after the phase, at the user's request: PDF check at upload
A damaged PDF used to break its conversation: all three providers reject the request, and because the file is sent again
with the history, every later question failed too (seen live). `saveAttachments` now runs `pdfinfo` (`pdfPageCount`) on
each PDF before storing anything. Damaged files and files that need a password to open give `400 UNREADABLE_PDF` (new
code), and the other files of that upload are not stored either.
- New fixture `locked.pdf` (`make_locked_pdf` in the generator). Only this file was generated; the others are unchanged.
- `pdfinfo` also refuses a PDF with a cut-off end, which some viewers may still open.
- Images are not checked for damage: a damaged image can still block a conversation.

### Verification
- Tests: throw-away `mongo:8` as in `06-Implementation Report.md` (network and container `zz-p7-…`). First everything
  in one run; the final run was split into three commands at the same time (28 s): `npx tsc --noEmit`; `npx jest --runInBand` on the
  9 DB suites (100 tests); `npx jest -w 2` on the other 23 suites (215 tests).
- Live: the same MongoDB, the new `src/` mounted into the existing backend image, `backend/.env` with a throw-away
  user, session secret and upload directory. `hebrew-english.png` and `sample.pdf` in one message via `curl`.

| Check (`gpt-5.6-luna`, `claude-haiku-5-5`, `gemini-3.8-flash`) | Result |
|---|---|
| "What do these two files contain?" | all quote `AB-12345` (image) and `W-778899` (PDF) |
| Hebrew follow-up without attachments | all answer `12-345-67` (image) and אינסטלציה כהן (PDF) |
| The same attachment id again | `400 INVALID_ATTACHMENT` |
| PNG uploaded as `photo.jpg` | all read it |
| `locked.pdf`, truncated `sample.pdf` | `400 UNREADABLE_PDF`; the same conversation then answers normally |
| PDF with an owner password only (opens without one) | all read it |
| Deleting the 6 conversations of the first live run | all `chat-…` folders gone, no documents left |

Not checked live: the history budget and a model without PDF input (covered by tests), GIF and WebP images.
The throw-away containers, network and files were removed. Production was not touched.

### Notes for the next phases
- **Phase 8:** `runOpenTurn` builds the content; add `tools` there. If tools are combined with attachments, check it live
  for every provider.
- **Phase 9:** `GET /config/public` has the three new fields. A message with only files is refused: `content` is still
  required. After a failed answer, a text-only retry still includes the files, because they are in the history. Show the message of
  `UNREADABLE_PDF` to the user: it names the file and the reason.
