# Phase 6 — Frontend: agent management (create/edit, uploads, Drive)

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** 2, 3, 5.

**Build**
1. `/agents` — card grid: name, description, file count, a status summary ("3 ready · 1 processing"),
   actions *Chat*, *Edit*, *Delete* (confirm dialog that states documents and conversations are
   deleted too). Empty state with a "Create your first agent" button.
2. `/agents/new` and `/agents/:id` — one form component:
   - Name (required, `dir="auto"`), Description, **System prompt** (large autosizing textarea,
     `dir="auto"`, character counter, helper text: "Describe who this agent is, how it should
     behave and what its mission is. Hebrew or English.").
   - Files section (enabled after the agent exists; "new" saves first, then navigates to edit):
     drag-and-drop zone + file picker (`accept` from `acceptedExtensions`, multiple), client-side
     size/type validation, upload with a progress bar (`HttpClient` `reportProgress`).
   - File table: icon by type, name (`dir="auto"`, link to download in a new tab), size, source
     (upload / Drive), status chip (`pending`, `processing` with spinner, `ready`, `error` with the
     message in a tooltip), extraction method, actions *Re-index* / *Delete*.
   - Poll `GET /agents/:id` every 3 s **only while** any file is `pending`/`processing`; stop on
     destroy.
3. Google Drive button (hidden when `driveEnabled` is false): load `gapi` (`https://apis.google.com/js/api.js`,
   `gapi.load('picker')`) and GIS; `google.accounts.oauth2.initTokenClient({client_id, scope:
   'https://www.googleapis.com/auth/drive.file', callback})`; on token build a
   `google.picker.PickerBuilder` with `DocsView` (include folders navigation, multi-select
   enabled), `setOAuthToken`, `setDeveloperKey(googlePickerApiKey)`, `setAppId(googleAppId)`; on
   `picked` send `{accessToken, files}` to `POST /agents/:id/files/drive`; show per-file failures
   from the response. Keep all Google script loading in one `GoogleApisService`.
4. Tests: form validation, polling starts/stops correctly (fake timers), upload service maps
   progress events.

**Acceptance**
- `ng build` + `ng test` pass; stack rebuilt.
- Through the browser at `http://127.0.0.1:5240` via an SSH tunnel, or on the real hostname once
  Phase 8 is done: create an agent with a Hebrew name and Hebrew system prompt (renders RTL),
  upload several file types, watch statuses reach `ready`, re-index one, delete one, delete the
  agent. If no browser session is possible in the executing environment, say so and list exactly
  what remains to be checked by the user — do not claim it was verified.

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
