Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 5 — Frontend: searchable model picker with prices, reasoning level, Models page

**Depends on:** 2, 3 (4 recommended).

**Build**
1. `core/models/provider-models.model.ts`: `ModelOption` gets every `ModelRecord` field (A6);
   `ProviderModels.refreshedAt: string | null`. `conversation.model.ts`: `reasoning: string | null`
   on `Conversation`, `reasoning?` on create / update requests. `message.model.ts`: `reasoning?` on
   `Message` and `SendMessageRequest`.
2. `core/api/models.api.ts`: `refresh(): Observable<ProviderModels>` (`POST /api/models/refresh`).
3. New pure helpers `features/chat/model-format.ts` + spec: `formatPrice(pricing)` → `"$2 / $10"`
   (`"—"` when null; up to 3 significant decimals), `formatTokens(n)` → `"1M"`, `"200K"`,
   `levelLabel(level)` → `None, Minimal, Low, Medium, High, X-High, Max, Off`.
4. New component `features/chat/model-picker/` (4 files). Inputs: `providers`, `model`. Output:
   `modelChange`. Built with `MatAutocomplete`: an `<input matInput [matAutocomplete]>` inside a
   `mat-form-field` labelled "Model"; `mat-optgroup` per provider; each `mat-option` shows the label,
   the id in small text, the price (`formatPrice`, tooltip "USD per 1M tokens: input / output") and
   small badges: reasoning, image, PDF, web, beta, deprecated. Typing filters by label or id
   (case-insensitive substring); focusing clears the text to show everything; closing the panel
   without a choice restores the selected model's label. When there are no providers show the hint
   "No model is available. Check the provider API keys, then refresh on the Models page."
5. `features/chat/chat-header/`: replace the model `mat-select` with `<app-model-picker>`; add a
   "Reasoning" `mat-select` (inputs `reasoningLevels: string[]`, `reasoning: string | null`; output
   `reasoningChange`), rendered only when `reasoningLevels.length > 0`, options "Default" (`null`)
   then the levels with `levelLabel`.
6. `features/chat/chat-preferences.ts`: `reasoningFor(modelId)` / `setReasoning(modelId, level)`,
   stored as one JSON map under `rag.chat.reasoning`.
7. `features/chat/chat-page/`: `selectedModelInfo` (computed `ModelOption`), `selectedReasoning`
   (conversation value → remembered value, kept only if the selected model offers it, else `null`),
   `onReasoningChange` (save preference; `PATCH` the open conversation like `onModelChange` does).
   `send` / `retry` pass the level.
8. `features/chat/chat-session.ts`: `send(text, agentId, model, options: { reasoning: string | null })`;
   include `reasoning` in the create body and in the stream body.
9. `features/chat/chat-message/`: the footer shows the model label (fallback: id) and, when set,
   `· <levelLabel>`; pass a `modelLabels` map down from the page through `message-list`.
10. New page `features/models/models-page/` (4 files), route `/models` (title "Models · MyMultiRAG"),
    nav link "Models" (icon `memory`) in `layout/shell/shell.ts`. Content: "Last refreshed <relative
    time>", a "Refresh now" button (`ModelsApi.refresh()`, disabled while running, 429 shown through
    the existing error handling), a filter box, and per provider a `mat-table` with columns Model
    (label + id), Input $/1M, Output $/1M, Cached input, Context, Max output, Reasoning levels,
    Accepts (image / PDF / web), Status.
11. Specs: harness tests (`MatAutocompleteHarness`, `MatSelectHarness`) for the picker (grouping,
    filtering, selection, restore on close, empty state), header (reasoning select shown or hidden),
    chat page (level sent, reset when the new model lacks it, PATCH on change), preferences, models
    page (rows, refresh, filter), `model-format.spec.ts`. Update existing specs that used the old
    model select.
12. Docs: `frontend/README.md` (structure, state), `AI_Context.md`.

**Acceptance**
- `./scripts/node.sh frontend npx ng test --watch=false` and `npx ng build` pass.
- Browser smoke test with browserless (recipe in `AI_Context.md`), screenshots in the report: the
  picker lists three provider groups with prices; typing a fragment filters; choosing a reasoning
  model shows the level select; an answer streams and its footer shows model and level; `/models`
  shows the table and "Refresh now" updates the time.
- Rebuilt normal stack is healthy.
