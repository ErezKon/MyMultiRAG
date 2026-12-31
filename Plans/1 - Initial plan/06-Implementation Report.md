## Phase 6 — Frontend: agent management (create/edit, uploads, Drive) — DONE, except the live Google Drive check (2026-12-20)

What passed:
- `ng build`: no errors and no warnings. The initial bundle is 455.6 kB.
- `ng test`: **10 files, 65 tests passed**.
- The stack was rebuilt and all three containers came up healthy.
- The full browser flow was run in headless Chrome against the rebuilt containers. Signed in with a dev session
  cookie, it covered: a Hebrew agent rendered RTL, a multi-type upload reaching `ready`, an error file with its
  tooltip, re-index, delete file, delete agent.

What was **not** verified:
- **Real Google sign-in and the Google Drive Picker.** `GOOGLE_CLIENT_ID`, `GOOGLE_PICKER_API_KEY`,
  `GOOGLE_APP_ID` and `ALLOWED_EMAILS` are still empty in `backend/.env`, so the stack ran with a placeholder
  override. The Drive button was confirmed visible (with placeholder picker values), but it was not clicked through
  to Google. The checklist for the user is at the end.
- **The check from a real desktop browser over an SSH tunnel.** Only headless Chrome 121 was used.

### Built
- **API layer.**
  - `AgentsApi.get/create/update` accept `RequestOptions` (`{context}`).
  - `importFromDrive()` now returns `DriveImportResponse {agent, failed:[{name, reason}]}`. That is what the
    backend actually returns (the Phase 2 API extension); Phase 5 had typed it as `Agent`.
  - New model types: `DriveImportFailure`, `DriveImportResponse`.
- **`quietErrors(...statuses)`** (`core/api/http-context.ts`) and the interceptor support for it.
  - It suppresses the global snackbar only for the listed statuses (0 = network failure).
  - Unlike `silentErrors()`, a 401 or revoked-session 403 still redirects to `/login`.
  - Used for: the agent load (400/404 shown inline), save (409 shown inline), and polling (transient
    0/404/5xx are silent; 404 stops polling).
- **Google** (`core/google/`):
  - **`GoogleApisService`** is still the only place that loads scripts.
    - New: `loadDrivePicker()`. It loads GIS and `https://apis.google.com/js/api.js` in parallel, then
      `gapi.load('picker', {callback, onerror, timeout, ontimeout})`.
    - It returns `{oauth2, picker}`. A failed load is forgotten, so the next call retries.
  - **`DrivePickerService.pick(config)`**:
    1. `google.accounts.oauth2.initTokenClient({client_id, scope: 'https://www.googleapis.com/auth/drive.file',
       callback, error_callback})`, then `requestAccessToken()`.
    2. `new PickerBuilder()` with `DocsView(ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false)`,
       `enableFeature(MULTISELECT_ENABLED)`, `setOAuthToken`, `setDeveloperKey(googlePickerApiKey)` and
       `setAppId(googleAppId)`.
    3. Resolves `{accessToken, files:[{id, name, mimeType}]}`, or `null` when the user closes the consent popup,
       denies access or cancels the Picker. A blocked popup → a clear error.

    The token is kept **in memory only**, and reused until 60 s before `expires_in`, which avoids a second popup.
    `preload()` starts loading the scripts when the files section appears, so the click → popup stays within the
    user gesture.
  - **`google-types.ts`**: minimal `oauth2` / `picker` / `gapi` typings, written after checking the official
    `@types/google.accounts@0.0.18` and `@types/google.picker@0.0.52` `.d.ts` files. Those packages were
    downloaded to `/tmp` for reading only and were not installed.
- **`shared/confirm-dialog`**: `confirm(dialog, {title, message, confirmLabel?, destructive?})` →
  `Observable<boolean>`. Text has `dir="auto"`; the destructive button uses the error colour.
- **`/agents`** (`agents-list-page/agents-list-page.{ts,html,scss,spec.ts}`):
  - A responsive card grid (`auto-fill, minmax(280px, 1fr)`).
  - Each card shows the name (`dir="auto"`), the description (3-line clamp, `dir="auto"`), the file count and a
    status summary ("3 ready · 1 processing", with a small spinner while busy).
  - Actions:
    - *Chat* → `/chat?agentId=<id>`;
    - *Edit* → `/agents/<id>`;
    - *Delete* opens a confirm dialog: "Its N documents and every conversation with this agent (for all users) are
      deleted too. This cannot be undone."
  - Loading, error (Retry) and empty states. The empty state shows "Create your first agent".
- **`/agents/new` and `/agents/:id`** (`agent-edit-page/agent-edit-page.{ts,html,scss,spec.ts}`): one component with a reactive,
  non-nullable form.

  | Field | Validation | Details |
  |---|---|---|
  | Name | required, `notBlank` (whitespace only = missing), max 80 | `dir="auto"` |
  | Description | max 2000 (backend limit) | autosizing textarea, 2–6 rows |
  | System prompt | max 20 000 | autosizing textarea (`cdkTextareaAutosize`, 8–30 rows), `dir="auto"`; the plan's helper text plus a live `n / 20000` counter |

  - Inline errors: required, max length, and a **409 → "Another agent already has this name"** on the name field.
  - *New*: `POST`, then `navigate(['/agents', id], {replaceUrl: true})`.
  - *Edit*: `PATCH` with the name and description trimmed, then the form is reset to the server copy and becomes
    pristine. *Save* is disabled while the form is pristine.
  - Unknown or invalid id → "This agent does not exist". The files card says "Create the agent first" until the
    agent exists.
- **Files section** (`agent-files/agent-files.{ts,html,scss,spec.ts}`):
  - **Drop zone and picker:**
    - drag-and-drop (highlighted on dragover);
    - a hidden `<input type=file multiple accept=…>`, whose `accept` comes from `acceptedExtensions`;
    - the Google Drive button, rendered only when `driveEnabled`;
    - a hint line with the accepted types and the size limit.
  - **Client-side checks** (`validateFiles`): extension (case-insensitive), empty file, and over `maxUploadMb`.
    Refused files are listed in a dismissable "Not uploaded" panel.
  - **Upload:** `FileUploadService.upload()` sends batches of `maxFilesPerUpload` one after another. The
    determinate `mat-progress-bar` shows the overall percentage, weighted by file size. When it finishes, a
    snackbar reports "Uploaded N files".
  - **Drive import:** also sent in batches of `maxFilesPerUpload`, because the backend caps files per import.
    Failed files are listed per file ("Not imported from Google Drive"), and successes go in a snackbar.
  - **Re-index and Delete:** Delete asks for confirmation. Actions on a row are disabled while its request is in
    flight, and Re-index is also disabled while the file is pending or processing.
- **File table** (`agent-files-table/agent-files-table.{ts,html,scss,spec.ts}`): a plain semantic table that scrolls horizontally on narrow
  screens. Columns:
  - an icon by type;
  - the name (`dir="auto"`, a link to `/api/agents/:id/files/:fileId/download` that opens in a new tab with
    `rel=noopener`);
  - the size (B/KB/MB);
  - the source (Upload / Drive);
  - the status chip:
    - `pending`;
    - `processing` with a spinner;
    - `ready`, plus a ⚠ icon with a tooltip when a ready file carries a warning (Phase 3: the OCR cap);
    - `error`, with the message in a tooltip;
  - the extraction method, or `—`;
  - the actions.
- **Polling:** `AgentPoller` (`agent-poller.ts`) is a small framework-free class.
  - `update(agent)` cancels any pending timer or request, then schedules a new `GET` after 3 s **only if** some
    file is `pending` or `processing`.
  - Requests never overlap.
  - A state change from elsewhere (an upload, a re-index or a delete) restarts the interval and drops a stale
    in-flight poll.
  - `stop()` runs on destroy.
  - In the page, an `effect` feeds every new `agent()` value into `update()`.
- **Tests** (34 new, all pass):

  | Spec | Tests | Covers |
  |---|---|---|
  | `agent-edit-page.spec.ts` | 11 | **Form validation through the DOM**: required; whitespace-only; >80 and >20 000; helper text, counter and `dir="auto"` on all three fields; files section disabled when new; create with a trimmed Hebrew name, then navigate; 409 inline error. **Polling with fake timers in the real component**: no poll when settled; polls every 3 s while processing and stops at ready; stops on destroy. Also checks the file table rendering (download link, `target=_blank`, `dir`). |
  | `agent-poller.spec.ts` | 5 | Fake timers: never polls without active files; 3 s cadence then stop; `stop()` cancels the timer and the in-flight request; restart on external state; transient error keeps polling; `onError → false` stops. |
  | `file-upload.service.spec.ts` | 7 | **`toUpdate` progress-event mapping** (Sent, UploadProgress with and without a total, capped at 100, Response, ignored events); multipart field `files` with a Hebrew name and `reportProgress`; sequential batches with size-weighted overall %; an error stops the remaining batches. |
  | `agent-files.util.spec.ts` | 6 | Summary, active files, validation, extension, batches, size and icon formatting. |
  | `drive-picker.service.spec.ts` | 4 | With fake GIS and Picker: scope and client id; builder calls (multiselect, token, developer key, app id); token reuse; popup closed or cancel → `null`; blocked popup → message; `pickedFiles` mapping. |
  | `auth.interceptor.spec.ts` | +1 | `quietErrors`. |

### Deviations (with reason)
- **Report location:** `Plans/06-Implementation Report.md`. This follows the per-phase convention in `AI_Context.md`,
  not the plan's `Plans/1 - Implementation Report.md`.
- **`MAT_FORM_FIELD_DEFAULT_OPTIONS` moved from `app.config.ts` to the lazy `Shell` component's `providers`.**
  - Once a lazy page used `MatFormField`, esbuild put the whole form-field module (~60 kB) into a shared chunk
    that `main` imported for the token.
  - The initial bundle grew from 447 kB to 515 kB, which exceeded the 500 kB warning budget.
  - With the provider in `Shell`, it is back to 455.6 kB with no warnings. Every page that uses form fields is
    routed inside the shell, so behaviour is unchanged.
- **Drive response type corrected** to `{agent, failed}`, which matches the backend.
- **The client also rejects empty files**, not only wrong types and sizes. They would only fail later in
  ingestion.
- **Batching.** Uploads and Drive imports with more files than `maxFilesPerUpload` are split into consecutive
  requests instead of being refused.
- **`quietErrors()` added.** It is next to `silentErrors()`; see Built for what it does.
- **A plain HTML table instead of `mat-table`**, and **custom status chips instead of `mat-chip`.** Both are
  lighter, and they keep each component's styles under the 4 kB budget. They are styled with `--mat-sys-*`
  tokens, so light and dark mode both work.
- **No unsaved-changes guard** when leaving the form. The plan does not ask for one.
- **Bug found and fixed in testing.** With a synchronous source, `AgentPoller` stored an already-closed
  subscription as "in flight", so `active` stayed `true`. It now stores the subscription only if it is still open.
  `HttpClient` is asynchronous, so the app itself was never affected.

### Verification (commands run, results)
- **Build:** `./scripts/node.sh frontend npx ng build`, run after the last code change, → `Application bundle
  generation complete`, no warnings.
  - Initial bundle: 455.55 kB raw / 112.25 kB transfer.
  - Lazy chunks: `agent-edit-page` 52 kB and `agents-list-page` 5.5 kB.
- **Tests:** `./scripts/node.sh frontend npx ng test --watch=false` → **Test Files 10 passed, Tests 65 passed**. No
  console errors or warnings in the run.
  - The first run had 4 failures: two expectations of mine that left out the `Sent` event, and the poller bug
    above. All are fixed.
- **Stack rebuild.** The override is `/tmp/rag-docker-config/verify-override-p6.yml`, outside the repo; it holds
  placeholder `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, `GOOGLE_PICKER_API_KEY` and `GOOGLE_APP_ID`.
  - Command: `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose -f docker-compose.yml -f
    /tmp/rag-docker-config/verify-override-p6.yml up -d --build`.
  - Result: `rag-mongo`, `rag-backend` and `rag-frontend` are all **Up (healthy)**.
- **Browser check.** `browserless/chrome` (Chrome 121) ran on `rag_rag_internal` with fixture copies mounted. It
  opened `http://rag-frontend/` with the cookie from `scripts/dev-cookie.ts`, sent in the JSON `context`.
  Screenshots were checked visually.
  1. `/agents` with no agents → the "No agents yet" empty state with "Create your first agent". Clicking it → `/agents/new`.
  2. Typed a Hebrew name (`בית ומשכנתא`), a Hebrew description, and a Hebrew system prompt with an English line.
     - All three fields have `dir=auto`, computed `direction: rtl`, and match `:dir(rtl)`. The screenshot shows
       right-aligned Hebrew.
     - The counter showed `111 / 20000`, and the helper text is shown.
  3. *Create agent* → navigated to `/agents/<id>`. The `h1` (agent name) is computed RTL, and the files section
     appears. The `accept` attribute is `.pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,.gif`.
  4. Uploaded 8 files in one pick: `sample.pdf`, `hebrew.docx`, `portfolio.csv`, `two-sheets.xlsx`, `notes.md`,
     `hebrew-english.png`, `חשבון חשמל.pdf` and `bad.exe`.
     - The progress bar appeared.
     - `bad.exe` was refused on the client ("Not uploaded … Unsupported type. Accepted: …").
     - All 7 others showed `pending`, then reached **`ready`**. Extraction was `text`, except the PNG, which was `ocr`.
     - Polling: one `GET /api/agents/:id` 3.08 s after the upload; it returned everything ready, then **0 polls in
       the next 8 s**. The Hebrew file name renders RTL, and every name links to `/api/agents/<id>/files/<fileId>/download`.
  5. Uploaded a corrupt `broken.pdf` → the **`error`** chip. Its tooltip shows the backend message `pdfinfo failed:
     Syntax Error (342): Illegal character ')'`. This was confirmed in a separate short run, because the first
     hover was hidden by the snackbar.
  6. **Re-index** of `hebrew-english.png` → `ready → pending → ready` in about 3 s, with 1 poll, then 0 polls in the
     next 7 s.
  7. **Delete file** `broken.pdf` → a confirm dialog ("Delete this file? “broken.pdf” and its indexed text are
     removed from the agent.") → 7 rows remain.
  8. `/agents` card: "בית ומשכנתא · 7 files · <Hebrew description> · 7 ready · Chat Edit Delete". The title is RTL.
  9. **Delete agent** → the dialog said "Its 7 documents and every conversation with this agent (for all users)
     are deleted too. This cannot be undone." → *Delete agent* → back to the empty state, and a snackbar
     "Deleted …". The narrow layout at 420 px renders correctly.
  10. `backend/data/uploads/` afterwards contains only `.tmp`, so the cascade removed the agent folders.
  11. The probe recorded every browser `console.error` during all three runs, and there were none.
- **Clean-up:**
  - the probe container stopped;
  - the files holding the dev cookie were removed from `/tmp/rag-p6`;
  - `docker-compose … down`;
  - `docker image prune -f --filter label=com.docker.compose.project=rag` → 0 B;
  - `git status` shows no `dist/`, `node_modules` or `.angular`;
  - every new source file is ≤ 194 lines.
- Docs: `frontend/README.md` layout section (agents feature, Drive, `quietErrors`, form-field provider note) and
  `AI_Context.md` (layout and browser-probe recipe additions) were updated.

### Still to be checked by the user (needs real Google settings)
1. Fill in `backend/.env`:
   - `GOOGLE_CLIENT_ID`, with its JavaScript origins including the URL you use, for example
     `http://localhost:5240` over a tunnel. Over plain http also set `COOKIE_SECURE=false`.
   - `ALLOWED_EMAILS`.
   - `GOOGLE_PICKER_API_KEY`: a browser key restricted to the Picker API and your origins.
   - `GOOGLE_APP_ID`: the project **number**.
   - Enable the **Google Drive API** and the **Google Picker API** in that Cloud project.
2. `docker-compose up -d --build`, then sign in through the browser
   (`ssh -L 5240:127.0.0.1:5240 <server>` → `http://localhost:5240`).
3. Repeat the flow above in a real browser, then **Google Drive**:
   1. Click *Google Drive*. Expect a consent popup for "See, edit, create and delete only the specific Google Drive
      files you use with this app".
   2. The Picker shows your Drive with folders. Select several files, including one Google Doc and one Sheet.
   3. Expect them in the table with source *Drive* (Docs → `.docx`, Sheets → `.xlsx`), reaching `ready`.
   4. Pick an unsupported file, for example a `.zip`. It should be listed under "Not imported from Google Drive"
      with the server's reason.

### Notes for the next phase (7 — chat UI)
- The agent card and the edit header link to **`/chat?agentId=<id>`**. The chat page should read the `agentId`
  query parameter to preselect the agent. With `withComponentInputBinding()` it can be an `input()` named
  `agentId`.
- `quietErrors(...)` is available for requests whose errors the page shows itself; see Built. Use `silentErrors()`
  only where a 401 must not redirect.
- Reusable pieces:
  - `shared/confirm-dialog` `confirm()` (for example, deleting a conversation);
  - `formatBytes`, `fileIcon` and `statusSummary` from `features/agents/agent-files.util.ts`. Move them to
    `shared/` if chat needs them;
  - `AgentsApi.downloadUrl(agentId, fileId)` for source links.
- Keep `MAT_FORM_FIELD_DEFAULT_OPTIONS` in `Shell` and **do not import Material modules into `app.config.ts`**,
  to keep the initial bundle under budget. It is 455.6 kB of 500 kB now.
- Still needed from the user in `backend/.env`:
  - `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS`;
  - provider keys and model lists;
  - `GOOGLE_PICKER_API_KEY` and `GOOGLE_APP_ID`.

### Follow-up (same day): one folder per component, no inline templates or styles

The user asked for this rule. It is now in `Plans/00-MASTER.md` A7, `AI_Context.md`, `Plans/07-frontend-chat.md`
(build step and acceptance check), `Plans/08-docs-and-deploy.md` (README item) and `frontend/README.md`.

**The rule:** every Angular component lives in a folder named after it (kebab-case). The folder holds
`<name>.ts`, `<name>.html`, `<name>.scss` and `<name>.spec.ts`, using `templateUrl` + `styleUrl`. There is no
inline `template:` or `styles:` anywhere, including test-host components in specs. Services and helpers stay
in the feature folder.

**Moves** (file names now match the folder, as the Angular style guide does):

| Old | New |
|---|---|
| `features/login/login.page.ts` (+ spec) | `features/login/login-page/login-page.*` |
| `features/chat/chat.page.ts` | `features/chat/chat-page/chat-page.*` |
| `features/agents/agents-list.page.*` | `features/agents/agents-list-page/agents-list-page.*` |
| `features/agents/agent-edit.page.*` | `features/agents/agent-edit-page/agent-edit-page.*` |
| `features/agents/agent-files.*` | `features/agents/agent-files/agent-files.*` |
| `features/agents/agent-files-table.*` | `features/agents/agent-files-table/agent-files-table.*` |

- `app.routes.ts` `loadComponent` paths and all relative imports were updated. `agent-files.util.ts`,
  `agent-poller.ts` and `file-upload.service.ts` (with their specs) stay in `features/agents/`.
- `app`, `layout/shell` and `shared/{markdown,placeholder,confirm-dialog}` were already in their own folders.
- The root `App` stays in `src/app/`, which is already a folder named `app`.

**Inline templates and styles extracted** to `.html` / `.scss` (dedented, content unchanged):

| Component | Extracted |
|---|---|
| `App` | template; plus a comment-only `.scss` |
| `ChatPage` | template; plus a comment-only `.scss` |
| `LoginPage` | template and styles |
| `ConfirmDialog` | template and styles |
| `Placeholder` | template and styles |
| `MarkdownComponent` | template (it already had `markdown.scss`) |

**New specs** (30 new tests in total; `login-page.spec.ts` grew from 5 tests to 9):

| Spec | Tests | Covers |
|---|---|---|
| `app.spec.ts` | 1 | Renders only the router outlet. |
| `shell.spec.ts` | 4 | Wide nav links and initials avatar; narrow drawer; picture or no user; the account menu shows name and email, and *Sign out* calls `logout`. |
| `chat-page.spec.ts` | 2 | Placeholder text, and the `conversationId` input. |
| `placeholder.spec.ts` | 2 | Projected content (via `createComponent(…, {projectableNodes})`, no inline host), and the defaults. |
| `confirm-dialog.spec.ts` | 3 | Title, message and label; destructive class; `confirm()` emits `true` only on `true`. |
| `agents-list-page.spec.ts` | 5 | Empty state; cards with count, summary, spinner and links; delete dialog text → `DELETE` → card removed; cancel sends nothing; error → Retry. |
| `agent-files.spec.ts` | 6 | `accept`/`multiple`; client refusal and upload with the progress bar → `agentChange`; all refused → nothing sent; Drive preload, import and per-file failures; cancelled Picker; re-index, and delete after confirmation. |
| `agent-files-table.spec.ts` | 3 | Cells, link attributes and icons; the chip variants; outputs and disabled states. |
| `login-page.spec.ts` | +4 | Component tests: not configured; script blocked; button rendered → sign-in → sanitised `returnUrl`; absolute `returnUrl` ignored, and the 403 message. |

**Verification:**
- `./scripts/node.sh frontend npx ng build` → complete with no warnings. The initial bundle is unchanged at
  455.55 kB.
- `./scripts/node.sh frontend npx ng test --watch=false` → **Test Files 18 passed, Tests 95 passed**, with no
  console warnings.
- A script check finds every `@Component` file next to its `.html`, `.scss` and `.spec.ts`, and
  `grep -rn "template:\|styles:" frontend/src --include=*.ts` finds nothing.
- The stack was rebuilt with the placeholder override: all three containers healthy, `/agents/new` → `<app-root>`,
  `/api/health` OK, and the main bundle → 200. Then `down` and a prune.
- The browser flow was **not** repeated after the move. The templates and styles are byte-identical apart from
  indentation, the component tests cover the same behaviour, and the build resolves every route import.
