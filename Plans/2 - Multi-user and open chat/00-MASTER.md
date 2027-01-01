# MyMultiRAG — Plan 2: per-user agents, live model catalog, reasoning levels, open chat

## Context

MyMultiRAG (Express 5 + LangChain backend, MongoDB 8, Angular 21 frontend; see `README.md` and
`AI_Context.md`) is live at `rag.erezserver.uk` with real data. The user wants five changes:

1. **Per-user data.** Each Google account has its own agents and its own chat history. Today
   conversations are private per email, but agents are shared by every allowed user.
2. **Live model list.** Models must not be hardcoded in `.env`. Fetch them from each provider on
   startup and once a day, keep only models that support tool calling, and show each model's price.
3. **Reasoning level.** Let the user choose the reasoning level on models that support one.
4. **Open chat.** Besides RAG agents, offer a plain chat with any OpenAI / Anthropic / Gemini
   model, with image/PDF attachments and the provider's built-in web search.
5. **Credit balance** — asked for "if possible". It is not possible with normal API keys (see
   Findings); the user decided to leave it out.

This plan is written for weaker models: one phase per fresh session, each phase self-contained.
Part A is the shared specification; Part B holds the phases.

### Decisions already made (do not re-litigate)

| Topic | Decision |
|---|---|
| Sign-in | Unchanged: Google sign-in, `ALLOWED_EMAILS` allow-list, user identity = lower-cased Google email. |
| Agents | Private per user (`ownerEmail`). No sharing. Agents that exist today go to the first `ALLOWED_EMAILS` entry. |
| API keys | Stay server-wide in `backend/.env`. No per-user keys. |
| Model source | Provider `GET /models` with the server key = which models exist. Public catalog `https://models.dev/api.json` = tool support, prices, reasoning options, input types. A model is offered only when both agree. |
| Model list UI | Show every tool-capable chat model, searchable, newest first; deprecated ones marked and last. `MODELS_EXCLUDE` in `.env` can hide patterns. |
| Credit balance / spend | **Left out** (user decision). Only prices per model are shown. Do not build usage or cost tracking. |
| Open chat scope | Text chat + image/PDF attachments + provider web search. Attachments and web search exist **only** in open chat, not in agent (RAG) chats. Reasoning level works in both. |
| OpenAI API | Use the Responses API on the official endpoint (required for reasoning + tools on current models). |

### Findings verified on this server (2026-12-31) — facts, not guesses

**Live system**
- The stack is running with real data: 1 agent ("House", 28 files, 1763 chunks), 4 conversations,
  1 user, 1 entry in `ALLOWED_EMAILS`. Index `name_1` (unique) exists on `agents`.
- Nothing is committed in git except the initial commit: there is no rollback point yet.
- Production bug A (backend log): every OpenAI `gpt-6.x` chat fails with
  `400 On this model, function tools conflict with the default 'reasoning_effort' in Chat Completions … check whether /v1/responses supports your model`. Fixed by Phase 3.
- Production bug B (backend log): vision transcription always falls back to Tesseract with
  `This model does not support images`. Cause: `@langchain/google-genai` decides by model **name**
  (`_isMultimodalModel`: only `gemini-1.5*`, `gemini-2*`, `gemini-3*`), so `gemini-4-*` is refused.
  Fixed by Phase 4.

**Provider model lists (called with the real keys)**
- OpenAI `GET https://api.openai.com/v1/models`, header `Authorization: Bearer <key>` →
  `{data:[{id, object, created, owned_by, shutdown_date}]}`. 95 models; no capability or price data.
- Anthropic `GET https://api.anthropic.com/v1/models?limit=1000`, headers `x-api-key`,
  `anthropic-version: 2023-06-01` → `{data:[…], has_more, first_id, last_id}`. Each model has
  `id, display_name, created_at, max_input_tokens, max_tokens, lifecycle ('active'|'deprecated'|'retired')`
  and `capabilities`: `effort.{supported, low, medium, high, xhigh, max}.supported`,
  `thinking.types.{enabled, adaptive, disabled}.supported`, `image_input`, `pdf_input`,
  `server_tools.web_search.supported`. 16 models.
- Gemini `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000`, header
  `x-goog-api-key` → `{models:[{name:'models/<id>', displayName, description, inputTokenLimit,
  outputTokenLimit, supportedGenerationMethods, thinking?}], nextPageToken?}`. 75 models.
- No provider returns prices. No provider returns a credit balance for a normal API key (OpenAI
  and Anthropic only have spend reports behind separate Admin keys; Gemini has nothing).

**Catalog `https://models.dev/api.json`** (public, no key, ~330 providers; we use `openai`,
`anthropic`, `google`)
- Shape: `{ <provider>: { id, name, models: { <modelId>: Entry } } }`. Model ids equal the
  provider's API ids.
- `Entry` fields used: `id`, `name`, `description`, `tool_call: boolean`, `reasoning: boolean`,
  `reasoning_options?: Array<{type:'effort', values:string[]} | {type:'toggle'} | {type:'budget_tokens', min?:number, max?:number}>`,
  `modalities: {input: string[], output: string[]}`, `limit: {context, output, input?}`,
  `cost?: {input, output, cache_read?, cache_write?, tiers?, …}` (USD per 1M tokens),
  `release_date: 'YYYY-MM-DD'`, `status?: 'deprecated'|'beta'|'alpha'`,
  `type?: 'embedding'|'image'|'speech'|'realtime'` (absent on chat models).
- Effort values seen: `none, minimal, low, medium, high, xhigh, max`.
- Joining provider list × catalog with the eligibility rule in A6 gives 34 OpenAI, 16 Anthropic
  and 22 Gemini models today.

**Installed LangChain packages** (`backend/node_modules`): `langchain` 1.6.13,
`@langchain/core` 1.5.6, `@langchain/openai` 1.9.0, `@langchain/anthropic` 1.6.10,
`@langchain/google-genai` 2.3.11.
- `ChatOpenAI` fields: `reasoning?: { effort }` (effort type: `none|minimal|low|medium|high|xhigh|max`),
  `useResponsesApi?: boolean` (when undefined, only names containing `gpt-5.2-pro`, `gpt-5.4-pro`,
  `gpt-5.5-pro`, `gpt-5.6`, `codex` go to Responses). Built-in tool: `tools.webSearch(options?)`
  exported from `@langchain/openai`.
- `ChatAnthropic` fields: `thinking?: {type:'adaptive'} | {type:'enabled', budget_tokens} | {type:'disabled'}`
  and `outputConfig?: { effort: 'low'|'medium'|'high'|'xhigh'|'max' }`. `thinking` is sent only when
  passed explicitly. The library throws for `type:'enabled'`/`budget_tokens` on adaptive-only models.
  Built-in tool: `tools.webSearch_20250305({ maxUses })` exported from `@langchain/anthropic`.
- `ChatGoogleGenerativeAI` fields: `thinkingConfig?: { thinkingBudget?, thinkingLevel?: 'LOW'|'MEDIUM'|'HIGH' }`.
  It has **no** Google Search tool (only legacy `googleSearchRetrieval`) and the image bug above.
- `@langchain/google` 0.2.23 exists on npm (not installed): class `ChatGoogle`, fields
  `maxOutputTokens`, `thinkingBudget`, `reasoningEffort` / `thinkingLevel`; peer `@langchain/core ^1.5.7`.
- All three chat classes accept LangChain standard data content blocks (image / file).
- `storage.service.ts` accepts any directory key matching `/^[A-Za-z0-9_-]{1,64}$/`, so
  `chat-<conversationId>` is a valid key for `pathFor`, `moveIn`, `remove`, `removeAgentDir`.

---

## How to execute this plan

0. **Phase 0 is done by the planning session right after approval** (see Part B). Later sessions
   start at Phase 1.
1. Plan folder: `Plans/2 - Multi-user and open chat/`. Every session reads, in this order:
   `AI_Context.md`, `Plans/2 - Multi-user and open chat/00-MASTER.md`, every
   `NN-Implementation Report.md` already in that folder, then its own phase file. For the current
   API, SSE and data model read `backend/README.md`; for the UI read `frontend/README.md`.
2. One phase per fresh session, in order. Each phase lists its dependencies.
3. At the end of a phase write `Plans/2 - Multi-user and open chat/NN-Implementation Report.md`
   (same style as `Plans/1 - Initial plan/04-Implementation Report.md`): what was built,
   deviations with the reason, the exact verification commands and their results, notes for the
   next phase. Then update `AI_Context.md` (layout, tooling, "Current state").
4. **Do not commit or push** unless the user says so. Real secrets go only in `backend/.env`.
5. If the plan and reality disagree, read the installed `.d.ts` files or official docs, apply the
   smallest fix and record it. Never invent an API. Never invent a model id: tests use made-up ids
   such as `gpt-test-a`; live checks take ids from `GET /api/models`.
6. A phase is done only when every Acceptance item passes. If one cannot pass, say so plainly in
   the report and in the final message.
7. **The system is live with real data.** Rules for every phase:
   - Never delete or modify the agent "House" or its conversations. Manual tests create agents
     named `zz-test-…` and delete them afterwards.
   - Automated tests use the database `rag_test` only (`./scripts/backend-test.sh`).
   - Throw-away compose override files live outside the repo (e.g. under `/tmp/rag-docker-config/`).
   - Every phase ends with the normal stack rebuilt and healthy:
     `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build`, then
     `curl -s http://127.0.0.1:5240/api/health`, with **no** override file.
8. Tooling is unchanged (see `AI_Context.md`): `./scripts/node.sh`, `./scripts/backend-test.sh`,
   `docker-compose` (standalone), `export DOCKER_CONFIG=/tmp/rag-docker-config`,
   `docker exec rag-backend npx tsx scripts/dev-cookie.ts [email]` for a session cookie.

---

# PART A — Shared specification (changes relative to the current system)

## A1. Architecture changes

- New outbound calls from the backend: each provider's model-list endpoint and
  `https://models.dev/api.json`, on startup and every `MODELS_REFRESH_HOURS`.
- A chat turn now has two paths:
  - **agent chat** (conversation has `agentId`): unchanged RAG path (`createAgent` + retrieval tools);
  - **open chat** (`agentId` is `null`): a direct model stream with no retrieval tools, optional
    attachments and optional provider web search.
- New on-disk data: chat attachments under `<UPLOAD_DIR>/chat-<conversationId>/<attachmentId><ext>`.

## A2. New and changed files

```
backend/src/
├── db/migrations.ts                       NEW  idempotent startup migrations (Phase 1)
├── db/models/model-snapshot.model.ts      NEW  cached model list (Phase 2)
├── db/models/attachment.model.ts          NEW  chat attachments (Phase 7)
├── utils/http-json.ts                     NEW  GET JSON with timeout (Phase 2)
├── llm/catalog/models-dev.ts              NEW  fetch + parse the public catalog
├── llm/catalog/provider-lists.ts          NEW  fetch each provider's model list
├── llm/catalog/build.ts                   NEW  pure: join lists × catalog → ModelRecord[]
├── llm/catalog/catalog.service.ts         NEW  snapshot in memory + Mongo, refresh, timer
├── llm/model-registry.ts                  CHANGED reads the snapshot (same exported names)
├── llm/reasoning.ts                       NEW  pure: level → provider constructor fields (Phase 3)
├── llm/llm-provider.ts                    CHANGED options: reasoning, Responses API, Gemini class
├── llm/web-search.ts                      NEW  provider web-search tool + source extraction (Phase 8)
├── files/upload.middleware.ts             NEW  multer factory shared by agent files and attachments
├── chat/open-chat.ts                      NEW  open-chat system prompt (Phase 6)
├── chat/plain-stream.ts                   NEW  direct model stream for open chat (Phase 6)
├── chat/attachments.service.ts, attachments.routes.ts   NEW (Phase 7)
frontend/src/app/
├── features/chat/model-picker/            NEW component (Phase 5)
├── features/chat/model-format.ts          NEW pure helpers: price, token count, level labels
├── features/models/models-page/           NEW component, route /models (Phase 5)
├── features/chat/attachment-chips/        NEW component (Phase 9)
Plans/2 - Multi-user and open chat/        00-MASTER.md, 01..10-*.md, NN-Implementation Report.md
```

Rules stay: no source file above ~400 lines; routes thin, logic in `*.service.ts`; no duplicated
helpers; one folder with four files per Angular component.

## A3. Environment variables

Every variable goes through `src/config.ts` + `backend/.env.example` + the backend README table.

**Removed:** `OPENAI_MODELS`, `ANTHROPIC_MODELS`, `GEMINI_MODELS`. If they are still in a user's
`.env` they are ignored (the zod schema ignores unknown keys).

| Variable | Default | Meaning | Phase |
|---|---|---|---|
| `LEGACY_AGENTS_OWNER` | empty → first `ALLOWED_EMAILS` entry | Owner given to agents created before per-user agents | 1 |
| `MODELS_REFRESH_HOURS` | `24` | Interval of the periodic model refresh | 2 |
| `MODELS_FETCH_TIMEOUT_MS` | `20000` | Timeout of each model-list / catalog request | 2 |
| `MODEL_CATALOG_URL` | `https://models.dev/api.json` | Public catalog (tool support, prices, reasoning options) | 2 |
| `MODELS_EXCLUDE` | empty | Comma list of model-id patterns to hide; `*` is a wildcard, e.g. `*-healthcare,gpt-4o*` | 2 |
| `MODELS_INCLUDE` | empty | Comma list of `provider:id` to offer although the catalog does not know them (no price shown) | 2 |
| `OPENAI_USE_RESPONSES_API` | `auto` | `auto` = Responses API unless `OPENAI_BASE_URL` is set; `true` / `false` force it | 3 |
| `LLM_MAX_OUTPUT_TOKENS_REASONING` | `32000` | Output cap used instead of `LLM_MAX_OUTPUT_TOKENS` when a reasoning level is active | 3 |
| `CHAT_ATTACHMENT_MAX_MB` | `10` | Per attachment | 7 |
| `CHAT_ATTACHMENTS_MAX_FILES` | `5` | Per message | 7 |
| `CHAT_ATTACHMENTS_HISTORY_MAX_MB` | `20` | Total attachment bytes re-sent to the model per request | 7 |
| `WEB_SEARCH_MAX_USES` | `5` | Max searches per answer (Anthropic `maxUses`) | 8 |

`DEFAULT_MODEL` and `VISION_MODEL` keep their meaning.

## A4. Data model changes

- **`agents`**: add `ownerEmail: string` (required, lower-case, indexed). `name` is no longer
  globally unique; unique compound index `{ownerEmail: 1, name: 1}`.
- **`conversations`**: `agentId: ObjectId | null` (`null` = open chat); `agentName` is `''` for
  open chat; add `reasoning: string | null` (default `null`) and `webSearch: boolean` (default `false`).
- **`messages`**: add `reasoning?: string` (level actually used, assistant messages),
  `attachments?: [{ _id, name, mimeType, size }]` (user messages). `sources[]` items: `fileId`
  becomes optional; add `kind: 'file' | 'web'` (default `'file'`) and `url?: string`.
- **`modelsnapshots`** (new, one document `_id: 'current'`):
  `{ providers: [{ id, label, models: ModelRecord[] }], fetchedAt: Date, errors: string[] }`.
- **`attachments`** (new): `{ _id, conversationId (indexed), userEmail, originalName, ext,
  mimeType, size, messageId: ObjectId | null, createdAt }`. `messageId` is `null` until the
  attachment is sent with a message.

Cascades: deleting a conversation deletes its messages, its `attachments` documents and the
directory `chat-<conversationId>`. Deleting an agent is unchanged.

## A5. API changes (all under `/api`, session cookie required)

| Method & path | Change |
|---|---|
| `GET /models` | Response becomes `{ providers: [{ id, label, models: ModelRecord[] }], defaultModel, refreshedAt }` (A6). `id` and `label` keep their meaning, so the current frontend keeps working. |
| `POST /models/refresh` | NEW. Runs a refresh now and returns the same body as `GET /models`. Rate limit: 6 per hour per IP → 429 `RATE_LIMITED`. |
| `/agents*`, `/agents/:id/files*` | Only the caller's agents. Another user's agent is `404 AGENT_NOT_FOUND`. Names are unique per user (`409 DUPLICATE_NAME`). |
| `GET /conversations?agentId=` | `agentId` is an id, or the literal `none` for open chats. |
| `POST /conversations` | Body `{ agentId?: string \| null, model, reasoning?: string \| null, webSearch?: boolean }`. Without `agentId` → open chat. |
| `PATCH /conversations/:id` | Body may also hold `reasoning` (string or `null`) and `webSearch`. |
| `POST /conversations/:id/messages` | Body `{ content, model?, reasoning?: string \| null, webSearch?: boolean, attachmentIds?: string[] }`. `attachmentIds` and `webSearch: true` are accepted only in open chat (`400 OPEN_CHAT_ONLY` otherwise). |
| `POST /conversations/:id/attachments` | NEW. Multipart, field `files` → `201 Attachment[]` (`{ _id, name, mimeType, size }`). Open chat only. |
| `DELETE /conversations/:id/attachments/:attachmentId` | NEW. Only while `messageId` is `null` → 204. |
| `GET /conversations/:id/attachments/:attachmentId/download` | NEW. File bytes, `Content-Disposition: inline`. |
| `GET /config/public` | Adds `chatAttachmentMaxMb`, `chatAttachmentsMaxFiles`, `chatAttachmentExtensions`. |

SSE: no new event types. `sources` items gain `kind` and `url`. With web search on, the server
sends one `tool` event `{ id: 'web', name: 'web_search', status: 'start', summary: 'Searching the web…' }`
right after `start`.

New error codes: `OPEN_CHAT_ONLY` (400), `ATTACHMENT_NOT_SUPPORTED` (400, the model does not
accept that file type), `INVALID_ATTACHMENT` (400), `ATTACHMENT_NOT_FOUND` (404).

## A6. Model catalog rules

```ts
export interface ModelRecord {
    id: string;                       // provider API id
    provider: 'openai' | 'anthropic' | 'google';
    label: string;                    // catalog name, else provider display name, else id
    description: string;
    status: 'active' | 'beta' | 'deprecated';
    releaseDate: string | null;       // 'YYYY-MM-DD'
    contextWindow: number | null;
    maxOutputTokens: number | null;
    /** USD per 1M tokens; null when unknown. */
    pricing: { input: number; output: number; cacheRead?: number; cacheWrite?: number } | null;
    /** null = no selectable reasoning level. */
    reasoning: { kind: 'effort' | 'budget'; levels: string[]; adaptive?: boolean; budgets?: Record<string, number> } | null;
    input: { image: boolean; pdf: boolean };
    webSearch: boolean;
}
```

**Eligibility** (a listed model is offered when all hold):
1. the provider's API key is set and the provider's list contains the id;
2. the catalog has an entry for `<provider>/<id>` with `tool_call === true`, no `type` field, and
   `modalities.output` exactly `['text']` — or the id is in `MODELS_INCLUDE`;
3. Anthropic only: `lifecycle !== 'retired'`;
4. the id matches no `MODELS_EXCLUDE` pattern.

When `OPENAI_BASE_URL` is set (a gateway), rule 2 still applies to the `openai` catalog entries;
gateway-only ids must be listed in `MODELS_INCLUDE`.

**Field mapping:** `status`: catalog `deprecated` or Anthropic lifecycle `deprecated` → `deprecated`;
catalog `beta`/`alpha` → `beta`; else `active`. `pricing` from `cost.input/output/cache_read/cache_write`
(ignore `tiers`). `contextWindow` = `limit.context`, `maxOutputTokens` = `limit.output` (Anthropic:
prefer `max_input_tokens` / `max_tokens` from the provider). `input.image` / `input.pdf` =
`modalities.input` contains `image` / `pdf`. `webSearch`: anthropic →
`capabilities.server_tools.web_search.supported`; openai → `true` when the Responses API is in use
(A7), else `false`; google → `false` until Phase 4 turns it on.

**Reasoning spec** (`reasoning` field), from `reasoning_options` (`opts`):
1. Anthropic with provider `capabilities`: if `effort.supported` → `kind:'effort'`, `levels` = those
   of `low, medium, high, xhigh, max` whose `.supported` is true, `adaptive` =
   `thinking.types.adaptive.supported`. Else if `thinking.types.enabled.supported` → budget rule (3)
   with `min = 1024`.
2. Else if `opts` has `{type:'effort', values}` → `kind:'effort'`, `levels` = `values` filtered to
   the provider's sendable set, original order kept. Sendable sets: openai
   `none, minimal, low, medium, high, xhigh, max`; anthropic `low, medium, high, xhigh, max`;
   google `low, medium, high` (Phase 4 may widen it). Empty result → `null`.
3. Else if `opts` has `{type:'budget_tokens', min, max}` → `kind:'budget'`, `levels` =
   `['low','medium','high']`, `budgets` = `{ low: 2048, medium: 8192, high: 16384 }`, each clamped
   to `[max(min ?? 1024, 1024), max ?? 32000]`. Google only: when `min === 0` or `opts` also has
   `{type:'toggle'}`, prepend level `off` with budget `0`.
4. Else → `null`.

**Order:** providers `openai`, `anthropic`, `google`. Inside a provider: non-deprecated first, then
`releaseDate` descending, then `id` ascending.

**Refresh:** on startup load the snapshot from Mongo into memory; if there is none, refresh and
wait for it; otherwise refresh in the background. Repeat every `MODELS_REFRESH_HOURS`. If the
catalog request fails, keep the whole previous snapshot. If one provider's list request fails,
keep that provider's previous models. After any failure retry in 15 minutes. Never log keys.

## A7. Provider parameter mapping (`llm/reasoning.ts`, pure)

`reasoningFields(record, level)` returns extra constructor fields. `level` is ignored (returns `{}`)
when it is `null` or not in `record.reasoning.levels`: the server is lenient, it never rejects a
stale level.

| Provider | `kind` | Fields |
|---|---|---|
| openai | effort | `{ reasoning: { effort: level } }` |
| anthropic | effort | `{ outputConfig: { effort: level } }` plus `{ thinking: { type: 'adaptive' } }` when `record.reasoning.adaptive` |
| anthropic | budget | `{ thinking: { type: 'enabled', budget_tokens: budgets[level] } }` |
| google | effort | `ChatGoogleGenerativeAI`: `{ thinkingConfig: { thinkingLevel: level.toUpperCase() } }`; `ChatGoogle` (after Phase 4): `{ reasoningEffort: level }` |
| google | budget | `ChatGoogleGenerativeAI`: `{ thinkingConfig: { thinkingBudget: budgets[level] } }`; `ChatGoogle`: `{ thinkingBudget: budgets[level] }` |

Output cap: when an effective level other than `none` / `off` is active, use
`min(record.maxOutputTokens ?? ∞, LLM_MAX_OUTPUT_TOKENS_REASONING)`; for Anthropic budget also make
sure it is at least `budgets[level] + 4096`. Otherwise `LLM_MAX_OUTPUT_TOKENS` as today.

OpenAI: `useResponsesApi` = `true` when `OPENAI_USE_RESPONSES_API` is `true`, or `auto` and
`OPENAI_BASE_URL` is empty; `false` when the variable is `false` or (`auto` and a base URL is set).

## A8. New conventions and traps

- `contentToText` (`llm/message-content.ts`) already ignores thinking / tool blocks: keep using it
  for every provider. Never show or store reasoning text.
- Do not set `temperature` / `topP` (unchanged rule).
- Attachment bytes and web pages are untrusted data: the open-chat prompt must say so.
- Attachments are stored as `<UPLOAD_DIR>/chat-<conversationId>/<attachmentId><ext>` through
  `storage.service.ts`; never use a user-supplied name in a path.
- Tests never call a provider or models.dev: mock `globalThis.fetch` or the service module.
- Backend tests that need models call `setModelSnapshot(...)` (Phase 2) instead of setting
  `*_MODELS` environment variables.

---

## Things only the user can do

- **Before Phase 1: commit the current working tree** (everything is untracked today, so there is
  no rollback point) and keep the Phase 1 database backup.
- Remove `OPENAI_MODELS`, `ANTHROPIC_MODELS`, `GEMINI_MODELS` from `backend/.env` after Phase 2
  (harmless if left).
- Add further Google accounts to `ALLOWED_EMAILS` and as OAuth test users to try multi-user for real.
- Commit / push when satisfied.

## Out of scope

- Credit balance, spend or token-usage tracking (providers expose no balance to normal keys; user decision).
- Sharing agents between users; per-user API keys; an admin role.
- Attachments or web search inside agent (RAG) chats; non-image / non-PDF attachments.
- Showing the model's reasoning text; comparing several models side by side.
