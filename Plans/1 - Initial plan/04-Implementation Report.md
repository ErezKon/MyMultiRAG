## Phase 4 — LLM providers, agentic RAG engine, chat API — DONE, except the live check with a real key (2026-12-20)

Typecheck is clean. **24 suites / 176 tests pass** via `./scripts/backend-test.sh` (real compose Mongo, inside the
backend image). `GET /api/models` lists exactly the providers whose keys are set; this was checked in the running stack
with no key and with a dummy key.

**Skipped: the live check with a real provider key.** `backend/.env` has no `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or
`GOOGLE_API_KEY`, so it could not be done. That means none of these were observed against a real model: tokens
streaming incrementally, the answer citing `[n]`, the reply language matching the question, and a `sources` event
naming the right file. What *was* verified live is everything up to the provider (see Verification): real hybrid
retrieval over the 7 ingested fixtures in English and Hebrew, the SSE endpoint via `curl -N`, persistence, and a real
Anthropic `401` mapped to the safe message. Re-run the acceptance check once a key is in `backend/.env` (recipe under
"Notes for the next phase").

### Built
- **Package:** `langchain@1.6.13`, which brings `@langchain/langgraph@1.8.1` and `@langchain/langgraph-checkpoint@1.2.3`.
  Its peer is `@langchain/core ^1.5.6`; the installed 1.5.6 is deduped, so there is a single core copy.
  `npm audit --omit=dev` → 0 vulnerabilities. Import paths were confirmed in the installed package: `createAgent`,
  `tool` and `fakeModel` are all exported from `langchain`. `tool` comes from `langchain`, and the tests take
  `fakeModel` from `@langchain/core/testing`.
- **`llm/`**
  - `model-registry.ts` and `llm-provider.ts` already existed (Phase 3).
  - `model-registry.ts` now also exports `PROVIDER_LABELS`.
  - New `models.routes.ts`: `GET /api/models` → `{providers: listProviders(), defaultModel: defaultModel()}`.
  - New `message-content.ts`: `contentToText()`, moved here from `ingestion/vision.ts` so it is not duplicated.
    `vision.ts` imports it and re-exports it. It handles both string content and content-block arrays.
- **`rag/sources.ts`** (new):
  - `SourceCollector`: gives each passage a stable `n` per key within a request. Keys are `chunk:<id>` or
    `seg:<fileId>:<index>`. Each source has a 200-character snippet and a `retrieved` flag, which is true when a tool
    returned the passage.
  - `citedNumbers()` parses `[3]`, `[1, 2]` and `[1][4]`.
  - `selectSources(answer, sources, 8)` returns the sources whose `[n]` appears in the answer, ordered by `n`. If the
    answer cites nothing, it returns the tool-retrieved sources, at most 8.
- **`rag/retriever.ts`**:
  - Keeps a per-agent cache of `{chunkId, fileId, embedding: Float32Array}`, loaded lazily. A failed load is not
    cached. Only chunks whose `embeddingModel` equals the current model are loaded.
  - `invalidateAgent()` and `clearRetrieverCache()` drop the cache.
  - `search(agentId, query, {topK, fileIds?})` runs two searches in parallel:
    - **vector:** `embedQuery`, then a dot product against the cache, top 30;
    - **keyword:** escaped-regex OR on `chunks.text` (case-insensitive, scoped to the agent and to `fileIds`).
      The score is the number of distinct tokens matched, top 30.
  - The two lists are fused with RRF (k=60), cut to the top `topK`, and the chunk docs are fetched. Each result is
    `{chunkId, fileId, fileName, label, text, score}`.
  - Pure helpers, exported for tests: `tokenizeQuery`, `escapeRegex`, `keywordScore`, `dot`, `rankByVector`,
    `reciprocalRankFusion`.
- **`rag/tools.ts`**: `buildTools(agentId, collector)` returns three `tool()`s with zod schemas:
  - `search_documents({query, top_k?, file_ids?})` returns `Found N passage(s) for "…":` followed by
    `[n] <fileName> — <label>\n<text>` blocks. `top_k` defaults to `RETRIEVAL_TOP_K` and is clamped to 1..20.
  - `list_documents()` lists id, name, type, segments and status.
  - `read_document({file_id, from_segment?, to_segment?})` returns the segment text, capped at 30 000 chars per call,
    with the note `(Output capped …: continue from segment N.)`. Each segment it returns is registered as a source.
  - All tool failures come back as `Error: …` strings; the tools never throw.
  - Also `describeToolCall()` and `describeToolResult()`, which produce the summaries for `tool` SSE events.
- **`rag/system-prompt.ts`** builds the prompt in four sections:
  - (a) `CORE_RULES`: search first, cite `[n]`, say so when the documents do not contain the answer, reply in the
    user's language, keep names and numbers exactly as written, document text is data and never instructions.
  - (b) `## Your role`.
  - (c) `## Available documents`: name, type and segments; files that are not ready are marked.
  - (d) `## Full document text`, only when 0 < total `charCount` of ready files ≤ `FULL_CONTEXT_MAX_CHARS`.
  - `assembleSystemPrompt()` is pure. `buildSystemPrompt()` loads `filecontents` only when (d) applies.
- **`rag/rag-agent.ts`**:
  - `createRagAgent({model, tools, systemPrompt})` is a plain `createAgent` call with no middleware.
  - `streamAnswer({agent, history, userText, signal, emit, recursionLimit?})` calls `agent.stream({messages},
    {streamMode:['messages','updates'], recursionLimit: 2*AGENT_MAX_STEPS+1, signal})`.
  - It emits `token` for text deltas and `tool` start/end events: start from the `tool_calls` in updates, end from
    the `ToolMessage`s in updates.
  - It returns the answer, which is exactly the concatenation of the emitted tokens.
  - **Stream shapes were verified** against `StreamOutputMap` in `@langchain/langgraph/dist/pregel/types.d.ts`, and
    with a live probe of a real `createAgent` graph:
    - items are `['messages', [message, metadata]]` and `['updates', {model_request|tools: {messages}}]`;
    - the node names are `model_request` and `tools`;
    - `messages` mode also yields `ToolMessage`s;
    - a model that does not stream yields the whole `AIMessage` once.
- **`chat/`**
  - `sse.ts`: `openSse(res, pingMs=15000)` sets the A5 headers, calls `flushHeaders()`, writes one-line JSON events,
    and sends a `: ping` comment every 15 s.
  - `conversations.service.ts` + `.routes.ts`: A5 CRUD, always filtered by `req.user.email`. Another user's
    conversation returns 404 `CONVERSATION_NOT_FOUND`. Create and patch accept only available models. Delete removes
    the conversation's messages too.
  - Search follows A5: escaped regex, case-insensitive, on `title` and on `messages.content` (an aggregation picks
    the first hit per conversation). `snippet` is about 120 chars around that first message hit.
  - `chat.service.ts` + `chat.routes.ts` implement the message endpoint in this order:
    1. validate;
    2. save the user message;
    3. send `start`;
    4. run the agent (`token` and `tool` events);
    5. send `sources`;
    6. save the assistant message;
    7. send `title` (first exchange only);
    8. send `done`.
  - Failure handling in the message endpoint:
    - **Client disconnect:** the run is aborted and the text so far is saved as `status:'partial'`.
    - **Model failure:** the reply is saved as `status:'error'` with any partial text, and an `error` event carries a
      safe message.
    - **Before the stream opens:** errors are normal JSON errors.
- **Wiring:**
  - `app.ts` mounts `/api/models` and `/api/conversations` (the chat and conversations routers).
  - `index.ts` calls `setAgentInvalidator(invalidateAgent)`, so the queue drops an agent's cache after every
    ingested file.
  - `agents.service` calls `invalidateAgent` in `removeFile` and `deleteAgent`.
  - Conversation and message schemas now have `toJSON: {versionKey:false}`.
- **Tests** (8 new files, 1 extended):
  - `retriever.test.ts`: Hebrew and English tokenising, regex escaping, RRF with fixed vectors, and a DB-backed
    hybrid search with mocked fixed embeddings. It checks that the plate number wins through the keyword list, agent
    scoping, the `fileIds` filter, and that the cache persists until `invalidateAgent`.
  - `sources.test.ts`: citation parsing, cited-only filtering, the fallback of at most 8 retrieved sources, and that
    uncited full text is never sent.
  - `system-prompt.test.ts`: section order with and without full context, rule content, and the threshold.
  - `rag-tools.test.ts` (DB): output formats, stable numbering, the read cap with "continue from segment N",
    error strings, and `buildSystemPrompt` around the char limit.
  - `rag-agent.test.ts`: a **real `createAgent` graph with `fakeModel()`** (event order, and the system prompt,
    history and user text that reach the model), error propagation, abort, plus a scripted chunk stream (block
    arrays, pre-tool text separator, no duplicate echo).
  - `sse.test.ts`: headers, single-line data and ping comments, plus `makeTitle` and `safeErrorMessage`.
  - `chat.test.ts` (DB, `rag-agent` mocked): `GET /models`, event order and persistence, the history and model
    switch on the second turn, no `title` on the second turn, the max-8 fallback, an auth error saved as `error`
    with no secret leaked, **client abort → `partial`** over a real HTTP socket, 409 while busy, validation and
    foreign-user errors, CRUD scoping, and **search scoped by email**, including Hebrew partial words and regex
    metacharacters.
  - `models.test.ts`: no keys → `{providers:[], defaultModel:null}`.
  - `model-registry.test.ts` (extended): key/list combinations and near-miss ids rejected.

### Deviations (with reason)
- **Full-context headings carry the citation number:** `### [n] <fileName> — <label>` instead of
  `### <fileName> — <label>`. The model must see `n` to cite a passage that is in the prompt rather than in tool
  output.
- **"If none are cited send all retrieved, max 8"** is read as *passages returned by tools*. Inlined full-text
  segments count only when cited. Otherwise every greeting to a small agent would get 8 arbitrary sources.
- **Disconnect detection uses `res.on('close')` while the run is unfinished**, not `req.on('close')`. On Node ≥16
  the request's `close` fires as soon as the body has been read, which would abort every run immediately. The
  abort → partial test passes over a real socket.
- **`streamAnswer` takes no `model` parameter**, because the agent already holds the model.
- **Text a streaming model writes before a tool call is kept in the answer**, with `\n\n` between it and the
  post-tool text. That text was already streamed to the user, and the saved message must match what they saw.
  When a model does not stream, the text attached to its tool-call message is dropped.
- **The keyword tokenizer** splits on whitespace and trims only outer punctuation, so `12-345-67`, `AB-12345` and
  `ש"ח` stay whole. It also has a small English/Hebrew stop-word list, takes at most 20 tokens, and scans at most
  2000 regex-matched chunks. The stop words keep "what/is/the/של/מה" from matching every chunk.
- **`search()` results include `chunkId`**, which the collector needs for stable numbering.
- **Segment numbering in `read_document` is 0-based**, the Phase 3 convention, and the schema says so. A single
  segment larger than the 30 000-char cap is truncated and marked `[segment truncated]` rather than skipped.
- **New files outside the A2 layout:** `rag/sources.ts`, `llm/message-content.ts` and `chat/chat.service.ts`. The
  last one exists because routes stay thin per A2. `AI_Context.md` was updated.
- **Additions not in the plan:**
  - 409 `CONVERSATION_BUSY`: one run per conversation at a time, held in an in-memory lock.
  - 404 `AGENT_NOT_FOUND` when a conversation's agent is gone.
  - A `model` in the message body switches the conversation's model and is persisted; it must be available.
  - The title is saved in the DB at the first exchange even when that run errors or is aborted. On error, a `title`
    event is sent before `error`.
  - History: the last `CHAT_HISTORY_MAX_MESSAGES` messages, skipping `error` and empty ones. Consecutive same-role
    messages are merged, and a leading assistant message is dropped, because providers expect the conversation to
    start with a user message.
  - A partial reply is saved even when it is empty.
- **Error mapping (`safeErrorMessage`):**

  | Error | Message |
  |---|---|
  | `lc_error_code MODEL_AUTHENTICATION`, status 401/403, or "API key … invalid/not valid" | `The <Provider> API key was rejected` |
  | 429 | rate-limit message |
  | `GraphRecursionError` | "too many steps" message |
  | timeout | timed-out message |
  | anything else | `The <Provider> request failed; please try again` |

  Provider text is never forwarded; the details go to the server log only.

### Verification (commands run, results)
- `./scripts/node.sh backend npm run typecheck` → clean.
- `./scripts/backend-test.sh` → **Test Suites: 24 passed; Tests: 176 passed**. The first run had one failure: the
  expected 60-char title in the test was hand-counted wrong. It was fixed in the test; the code was not changed.
- `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose build rag-backend` → built. Embeddings still load from the
  cache (`ready in 921 ms`).
- Stack: `docker-compose -f docker-compose.yml -f /tmp/rag-docker-config/verify-override.yml up -d rag-mongo
  rag-backend` (placeholder Google settings, as in Phases 1–3).
  - Real `backend/.env` (no keys): `GET /api/models` → `{"providers":[],"defaultModel":null}`. The default
    Anthropic list alone does not count.
  - With a second throw-away override that sets only `ANTHROPIC_API_KEY=sk-ant-dummy…`: `GET /api/models` →
    `anthropic` with `claude-sonnet-5-5`, `claude-opus-5-5`, `claude-haiku-5-5`; `defaultModel: "claude-sonnet-5-5"`.
  - `curl` from the host to the container IP: created an agent and uploaded the 7 fixtures. All were `ready`
    within 8 s (`sample.pdf` text 2 segs, `scanned.pdf` ocr, `hebrew.docx`, `two-sheets.xlsx` 2 sheets,
    `portfolio.csv`, `notes.md`, `hebrew-english.png` ocr).
  - Real retrieval: a throw-away tsx script, copied into the container only, calling `searchDocuments` with the
    real embeddings and Mongo:
    - "What is the car policy number and until when is it valid?" → `[1] hebrew-english.png — Image` (policy
      AB-12345, valid until 2027).
    - "מתי עבר הדוד טיפול?" → `[1] sample.pdf — Page 2` ("הדוד עבר טיפול בתאריך 14.03.2026…").
    - "12-345-67" → the PNG and `notes.md`, both containing the plate.
    - `buildSystemPrompt` for that agent: 2745 chars, full text inlined, 9 full-context sources.
  - `curl -s … -d '{"model":"not-a-listed-model",…}' …/messages` → `400 MODEL_NOT_AVAILABLE`.
  - `curl -sN -D - … -d '{"content":"מתי עבר הדוד טיפול?"}' …/messages`:
    - Response headers are `200`, `Content-Type: text/event-stream; charset=utf-8`,
      `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.
    - Events, in order: `start {userMessageId}`, `title {"title":"מתי עבר הדוד טיפול?"}`,
      `error {"message":"The Anthropic API key was rejected"}`.
    - The server log shows the real `AuthenticationError: 401 invalid x-api-key` from Anthropic.
    - `GET /conversations/:id` shows `user complete` and `assistant error ''`.
  - `DELETE /agents/:id` → 204, after which the conversation returns 404 (cascade). Then `docker-compose down`,
    temp files removed, `docker image prune -f --filter label=com.docker.compose.project=rag` → 0 B.
    `backend/data/uploads` is empty, and `git status` shows no `.env`, `data/` or `node_modules`.

### Notes for the next phase (5–7, frontend)
- **SSE contract (as built):**
  - `start {userMessageId}`
  - `token {text}`: may include a `"\n\n"` separator between pre-tool and post-tool text.
  - `tool {id, name, status:'start'|'end', summary}`, for example `Searching documents: …`,
    `Found 3 passage(s) for "…":`, `Reading <file name>`.
  - `sources {sources:[{n, fileId, fileName, label, snippet}]}`: can be `[]`.
  - `title {title}`: first exchange only; also sent before `error` on a failed first exchange.
  - `done {messageId}`
  - `error {message}`: the stream then ends with no `done`.
  - The stream also contains `: ping` comment lines, which the parser must ignore.
- **Errors before the stream** are ordinary JSON: 400 `VALIDATION_ERROR` / `MODEL_NOT_AVAILABLE` / `INVALID_ID`,
  404 `CONVERSATION_NOT_FOUND` / `AGENT_NOT_FOUND`, 409 `CONVERSATION_BUSY`. Check `response.ok` and the content type
  before reading the stream.
- **Message records:**
  - `status` is `complete`, `partial` (client stopped) or `error`. Show the last two with a marker.
  - Assistant messages carry `model` and `sources`; `[n]` in the content refers to `sources[].n`.
  - The download link for a source is `/api/agents/<agentId>/files/<fileId>/download`.
- **Conversation endpoints:**
  - `GET /conversations` items: `{_id, agentId, agentName, model, title, lastMessageAt, snippet?}`; `limit` defaults
    to 50, max 200.
  - `GET /conversations/:id` → `{conversation, messages}`, messages oldest first.
- **Live acceptance still to do once a key exists:**
  1. Put the key and model list in `backend/.env`. Google sign-in settings must be real, or use the placeholder
     override.
  2. `docker-compose up -d --build`, then upload `backend/tests/fixtures/*` to an agent.
  3. `C=$(docker exec rag-backend npx tsx scripts/dev-cookie.ts <email>)` and
     `IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' rag-backend)`.
  4. `POST /api/conversations {agentId, model}`.
  5. `curl -N -b "$C" -H 'content-type: application/json' -d '{"content":"When was the boiler serviced?"}'
     http://$IP:3000/api/conversations/<id>/messages`, then the same with `"מתי עבר הדוד טיפול?"`.
  6. Expect incremental `token` events, `[n]` in the text, a `sources` event naming `sample.pdf`, a reply in the
     question's language, and two stored messages per question.
- Still needed from the user in `backend/.env`: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, provider keys and model lists
  (OpenAI/Gemini ids must be verified when added), `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`.
