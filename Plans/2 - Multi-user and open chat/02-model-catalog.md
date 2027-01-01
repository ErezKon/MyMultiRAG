Read `AI_Context.md`, `00-MASTER.md` and the implementation reports in this folder first. Create implementation report for the plan after execution.

## Phase 2 — Live model catalog (backend)

**Depends on:** 1.

**Build**
1. `src/config.ts`: remove the three `*_MODELS` variables; add `MODELS_REFRESH_HOURS`,
   `MODELS_FETCH_TIMEOUT_MS`, `MODEL_CATALOG_URL` (URL), `MODELS_EXCLUDE`, `MODELS_INCLUDE` (use the
   existing `csvList()` helper). Update `.env.example`, `tests/config.test.ts`.
2. `src/utils/http-json.ts`: `getJson<T>(url, { headers?, timeoutMs })` using global `fetch` with
   `AbortSignal.timeout`; non-2xx → `Error` carrying `status`; never log headers or the URL query.
3. `src/llm/catalog/models-dev.ts`: `fetchCatalog()` → `Record<ProviderId, Record<string, CatalogEntry>>`.
   Parse with zod, loosely (`z.looseObject`, every field optional except `id`) so new catalog fields
   never break parsing; keep only `openai`, `anthropic`, `google`.
4. `src/llm/catalog/provider-lists.ts`: `fetchProviderList(provider)` → `ListedModel[]`
   (`{ id, displayName?, contextWindow?, maxOutputTokens?, lifecycle?, capabilities? }`) with the
   three endpoints and headers from Findings. OpenAI base = `OPENAI_BASE_URL ?? 'https://api.openai.com/v1'`;
   Anthropic base = `ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'`. Paginate Anthropic with
   `after_id` while `has_more`, Gemini with `pageToken` while `nextPageToken`. Gemini: keep models
   whose `supportedGenerationMethods` contains `generateContent`; id = `name` without `models/`.
5. `src/llm/catalog/build.ts` (pure, no I/O): `matchesPattern(id, pattern)` (`*` wildcard),
   `reasoningSpec(provider, entry, listed)`, `toModelRecord(...)`, `buildProviderModels(provider, listed, catalogForProvider, cfg)`
   implementing A6 exactly, including the sort order.
6. `src/db/models/model-snapshot.model.ts` (A4).
7. `src/llm/catalog/catalog.service.ts`: in-memory snapshot; `getSnapshot()`,
   `setModelSnapshot(providers)` (tests and internal), `initModelCatalog()`, `refreshModels()`
   (one run at a time: concurrent callers share the same promise), `startModelRefreshTimer()` /
   `stopModelRefreshTimer()` (`setTimeout` chain, `.unref()`), `onModelsChanged(listener)`. Behaviour
   per A6 "Refresh". Log one line per refresh: counts per provider and ids present in a provider
   list but unknown to the catalog (count only at `info`, ids at `debug`).
8. `src/llm/model-registry.ts`: keep the exported names `ProviderId`, `PROVIDER_LABELS`,
   `listProviders()`, `findModel(id)`, `resolveModel(id)`, `defaultModel()`, now reading
   `getSnapshot()` (no config parameter). `findModel` / `resolveModel` return the `ModelRecord`
   (it has `provider` and `id`, so existing callers keep compiling). `ModelInfo` becomes `ModelRecord`.
9. `src/llm/models.routes.ts`: `GET /` → `{ providers, defaultModel, refreshedAt }`;
   `POST /refresh` with `express-rate-limit` (pattern: `loginLimiter` in `src/auth/auth.routes.ts`).
10. `src/index.ts`: after `runMigrations()`: `await initModelCatalog()`, `startModelRefreshTimer()`;
    stop the timer in `shutdown`.
11. `src/ingestion/vision.ts`: `selectVisionModel()` no longer takes model lists. `VISION_MODEL=none`
    → `null`; an explicit id → `findModel(id)`, else the existing guess by name; unset → provider
    order google, anthropic, openai, and inside the first available provider the cheapest
    (`pricing.input + pricing.output`) non-deprecated model with `input.image`. Call
    `resetVisionModel()` from an `onModelsChanged` listener registered in `index.ts`.
12. Tests (no network): fixture `tests/fixtures/models-dev.sample.json` (6–8 entries per provider
    copied from the real shapes in Findings: effort, toggle + budget, no reasoning, embedding,
    image-output, deprecated, with and without `cost`), written by hand with made-up ids.
    - `catalog-build.test.ts`: every eligibility rule, `MODELS_EXCLUDE` / `MODELS_INCLUDE`, status
      mapping, each reasoning-spec branch (incl. Anthropic capabilities and Google `off`), sort order.
    - `provider-lists.test.ts` with mocked `fetch`: headers sent, pagination, Gemini filtering,
      an HTTP error becomes a thrown error without the key in its message.
    - `catalog-service.test.ts` (DB-backed, mocked fetch): first refresh stores the snapshot; a
      catalog failure keeps the old snapshot; one provider failing keeps only that provider's old
      models; a provider without a key is absent; `initModelCatalog` loads from Mongo without fetching.
    - Rewrite `model-registry.test.ts` and `vision.test.ts` on `setModelSnapshot`; `models.test.ts`
      (empty snapshot → `{ providers: [], defaultModel: null, refreshedAt: null }`, refresh route,
      429); in `chat.test.ts` replace `import './chat-env'` by a `setModelSnapshot` call in
      `beforeAll` (two Anthropic models `claude-test-1`, `claude-test-2`) and delete `tests/chat-env.ts`.
13. Docs: `AI_Context.md` (layout, test helper), backend README ("Environment variables", rewrite
    "Adding a provider or model" as "Model catalog").

**Acceptance**
- `./scripts/backend-test.sh` passes.
- After the rebuild: the log shows one refresh line with three providers; `GET /api/models` returns
  only models with `tool_call` true in the catalog, every model has `pricing` (or `null`), reasoning
  models have `reasoning.levels`, and `refreshedAt` is set. `db.modelsnapshots.countDocuments()` is 1.
- Restarting the backend with outbound network blocked is not required; instead show in a test
  that the snapshot is served from Mongo (covered by `catalog-service.test.ts`).
- `POST /api/models/refresh` returns 200 and a newer `refreshedAt`.
- The existing chat UI still lists models and an Anthropic answer still streams end to end.
- `MODELS_EXCLUDE=*-healthcare` (throw-away override) removes those ids.
