## Phase 3 — Ingestion pipeline (parse, OCR/vision, chunk, embed) — DONE (2026-12-20)

Every acceptance item passes. Typecheck is clean. **16 suites / 126 tests pass** via `./scripts/backend-test.sh`
(inside the backend image, with the real compose Mongo), and `docker-compose run --rm rag-backend npx jest` passes
inside the image (14 suites / 98 tests; the 2 DB suites are skipped there because `TEST_MONGODB_URI` is not set).
All 7 fixture types reach `ready` in the running stack. A restart in the middle of ingestion resumes the file.
`/api/health` reports `embeddings: ready`.

**Not verified live:** the vision LLM path. `backend/.env` has no provider API keys, so in the stack every image
and scanned page went through Tesseract (`extraction: ocr`). Vision selection, the message shape and the
vision → Tesseract fallback are covered by unit tests with mocked models only.

### Built
- **Packages** (backend `dependencies`): `@langchain/core@1.5.6`, `@langchain/openai@1.9.0`,
  `@langchain/anthropic@1.6.10`, `@langchain/google-genai@2.3.11`, `@langchain/textsplitters@1.0.2`,
  `@huggingface/transformers@4.3.2` (pulls `onnxruntime-node@1.30.0`), `mammoth@1.13.1`, and
  `xlsx@0.20.3` from the SheetJS CDN tarball (A6). The `langchain` package itself is **not** installed yet
  (Phase 4 needs it for `createAgent`). `npm audit --omit=dev` → 0 vulnerabilities. All of these have CJS builds,
  so ts-jest works with them.
- **`src/llm/model-registry.ts`** (Phase 4 item 1): `listProviders(cfg?)` lists a provider only when its key is
  set **and** its list is non-empty. Order: OpenAI, Anthropic, Google; labels are the ids.
  `findModel(id)` → `{provider,id}|null`. `resolveModel(id)` → 400 `MODEL_NOT_AVAILABLE` for anything not listed.
  `defaultModel()` → `DEFAULT_MODEL` if it is available, else the first available model, else `null`. Every
  function takes an optional config object, for tests.
- **`src/llm/llm-provider.ts`**: `createChatModel(resolved, {maxTokens?})`.
  - `ChatAnthropic`: `anthropicApiKey`, `clientOptions.{timeout, baseURL}`, `streaming: true`.
  - `ChatOpenAI`: `apiKey`, `timeout`, `configuration.baseURL`.
  - `ChatGoogleGenerativeAI`: `apiKey`, `maxOutputTokens`.
  - All three: `maxRetries: 2`, `maxTokens` = `LLM_MAX_OUTPUT_TOKENS`, and no sampling parameters.
  - `models.routes.ts` / `GET /models` are **not** built here (Phase 4).
- **`src/utils/exec.ts`**: `run(cmd, args, {timeoutMs, maxBuffer})`. It uses `execFile` with an argument array.
  Failures become an `ExecError` with a short, one-line message: `<cmd> failed: <first stderr line>`,
  `<cmd> timed out`, or `<cmd> is not installed`.
- **`src/ingestion/parsers/`**: `types.ts` (`ParsedSegment = Segment & {needsOcr?, imagePath?, imageMimeType?}`,
  `Parser`, `cleanText`), `index.ts` (`PARSERS` keyed by the `FileKind` from `file-types.ts`), plus:
  - `pdf.parser.ts`: `pdfinfo` gives the page count; `pdftotext -layout -enc UTF-8 <file> -` is split on `\f`.
    Each page becomes `"Page N"`. A page with fewer than 30 non-space characters is rendered with
    `pdftoppm -png -singlefile -r $PDF_RENDER_DPI -f N -l N` into the work dir; at most `OCR_MAX_PAGES` pages
    are rendered. Later scanned pages keep `needsOcr` but get no image.
  - `docx.parser.ts`: `mammoth.extractRawText({path})` → one `"Document"` segment.
  - `spreadsheet.parser.ts`: one segment per non-empty sheet. The label is `"Sheet: <name>"`, and the text is
    `Sheet: <name>\n` followed by the sheet as CSV. `.csv` files are decoded as UTF-8 (BOM stripped) and read
    with `{type:'string', raw:true}`, which keeps Hebrew intact and stops values such as `12-345-67` from
    becoming dates. `.xlsx`/`.xls` are read from a buffer.
  - `text.parser.ts`: UTF-8, BOM stripped, CRLF → LF, one `"Document"` segment.
  - `image.parser.ts`: one empty `"Image"` segment, `needsOcr`, `imagePath` = the stored file, MIME type from
    the allow-list.
- **`src/ingestion/ocr.ts`**: `ocrImage(path)` runs `tesseract <img> stdout -l $OCR_LANGS` (180 s timeout) and
  cleans the output: bidi marks and form feeds removed, whitespace collapsed. `isTesseractAvailable()`.
- **`src/ingestion/vision.ts`**:
  - `selectVisionModel(cfg?)`, which is pure:
    - `VISION_MODEL=none` → `null`;
    - `VISION_MODEL=<id>` → the listed provider for that id, or else a provider guessed from the name
      (`claude`→Anthropic, `gemini`→Google, otherwise OpenAI), but only if that provider has a key;
    - unset → the first id of the first available provider, in the order Gemini → Anthropic → OpenAI;
    - no key → `null`.
  - `getVisionModel()` caches the model.
  - `transcribeImage(path, mime)` sends one `HumanMessage`: the plan's prompt text part plus
    `{type:'image_url', image_url:{url:'data:<mime>;base64,…'}}`. It returns `null` when vision is disabled.
  - `contentToText()` handles both string content and arrays of content blocks.
- **`src/ingestion/chunker.ts`**: `chunkSegments(segments, {spreadsheet?, chunkSize?, chunkOverlap?})`.
  - Uses `RecursiveCharacterTextSplitter` with the plan's separators, one segment at a time, so each chunk keeps
    exactly one `segmentLabel`. Whitespace-only chunks are dropped.
  - Spreadsheet mode: `splitCsvRows` splits on newlines that are not inside quotes. Every chunk starts with
    `Sheet: <name>` and the header row, followed by as many whole rows as fit; there is no overlap between row
    groups. A row that is too long on its own is split with the recursive splitter, and each piece still gets
    the header. If the header takes more than half the chunk size, the sheet falls back to plain splitting.
- **`src/ingestion/embeddings.ts`** (replaces the Phase 1 stub):
  - A singleton `pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' })` (the 8-bit ONNX file,
    `onnx/model_quantized.onnx`), with `env.cacheDir = EMBEDDING_CACHE_DIR`.
  - `embedPassages` / `embedQuery` add the E5 `passage: ` / `query: ` prefixes. They run in batches of 16 with
    `pooling:'mean', normalize:true` and return `number[][]` / `number[]`.
  - `getEmbeddingStatus()` reports `loading` / `ready` / `error`; a failed load is retried on the next call.
  - `warmUpEmbeddings()` starts the load without blocking. `embeddingModelId()`.
- **`src/ingestion/ingest.service.ts`**: `processFile(agentId, fileId)` → `'ready' | 'error' | 'skipped'`.
  1. Load the file (gone → `skipped`) and set `processing`, clearing `error`.
  2. Create a temp work dir, run the parser, then `transcribeSegments`.
  3. All text empty → `"No text could be extracted"`.
  4. Re-check that the file still exists, then upsert `filecontents`, delete the old `chunks`, chunk, embed and
     `insertMany` the chunks. The chunk `index` is sequential per file, across segments.
  5. Re-check the file again; if it was deleted meanwhile, its new chunks and filecontents are removed.
  6. Set `ready` with `segmentCount`, `charCount` (sum of segment text lengths) and `extraction`. Extraction is
     `text` / `vision` / `ocr` when only one method produced text, and `mixed` otherwise.

  On any throw: status `error` with a short one-line message (≤300 chars), `segmentCount` and `charCount` reset
  to 0, `extraction` set to null, and that file's `filecontents` and `chunks` deleted. The work dir is always
  removed. `transcribeSegments` tries vision, then Tesseract (on error or `null`), then empty text (on error).
  After 3 vision failures in a row within one file, the rest of that file uses Tesseract only. If OCR finds
  nothing, the sparse text layer is kept. The OCR cap writes
  `"Warning: OCR stopped after N pages; M scanned page(s) were not transcribed"` into `error` while the status
  stays `ready`. `removeStaleWorkDirs()` deletes leftover `rag-ingest-*` dirs at startup.
- **`src/ingestion/queue.ts`** (replaces the stub; `ingestQueue.enqueue(agentId, fileId)` is unchanged):
  - `IngestQueue` is a FIFO with concurrency 1. It de-duplicates **waiting** `(agentId,fileId)` jobs; a file
    re-enqueued while it is being processed runs again afterwards, so a reindex is not lost.
  - A processor crash is logged and the queue keeps going. After each job it calls an invalidation hook
    (a no-op by default; `setAgentInvalidator(fn)` sets it).
  - `onIdle()` (tests) and `recoverPendingFiles()` (re-enqueues every `pending`/`processing` file).
- **`src/index.ts`**: `warmUpEmbeddings()` (non-blocking) → `connectWithRetry` → `removeStaleWorkDirs()` →
  `recoverPendingFiles()` → listen.
- **Fixtures** (`backend/tests/fixtures/`, to be committed):
  - `sample.pdf`: 2 pages, English plus a Hebrew page, embedded DejaVu font.
  - `scanned.pdf`: image only, English + Hebrew.
  - `hebrew.docx`.
  - `two-sheets.xlsx`: sheets `Expenses` (Hebrew header) and `Income`.
  - `portfolio.csv`: UTF-8 with a BOM, Hebrew, and a quoted multi-line cell.
  - `notes.md`.
  - `hebrew-english.png`.

  They are generated by `tests/fixtures/generator/generate_fixtures.py` through
  **`./scripts/generate-fixtures.sh`** (throw-away `python:3.11-slim` with Pillow+raqm, fpdf2+uharfbuzz,
  python-docx, openpyxl and DejaVu fonts).
- **Tests** (new): `parsers.test.ts`, `chunker.test.ts`, `ocr.test.ts`, `vision.test.ts`,
  `model-registry.test.ts`, `queue.test.ts`, `ingest.test.ts`. Coverage:
  - parsers: each one against its fixture, Hebrew round-trip, PDF render to PNG, a non-PDF rejected;
  - chunker: size, overlap, labels, whitespace dropping, spreadsheet header repeat, quoted multi-line rows,
    over-long rows;
  - OCR: real Tesseract on the PNG, English + Hebrew, no bidi marks;
  - vision: selection matrix, `HumanMessage` + `image_url` data-URL shape, error propagation;
  - queue: FIFO, concurrency 1, de-duplication, re-run, invalidator, crash tolerance;
  - `processFile` against the real Mongo, with embeddings, vision and OCR mocked: happy paths (md, xlsx, png via
    vision, png via the OCR fallback), reindex replaces chunks, failure paths (no text, embedding error after an
    earlier success, missing bytes), skip when gone, no chunks left for a file deleted mid-run, and recovery
    enqueuing only `pending`/`processing` files.

### Deviations (with reason)
- **Parser signature is `(filePath, workDir) => Promise<ParsedSegment[]>`.** The caller creates a temp work dir
  and always removes it. That gives the PDF page PNGs a cleanup owner (A7 "clean temp dirs in `finally`").
  Parsers that need no work dir simply ignore the second argument.
- **`Segment.index` is 0-based; labels are 1-based** (`index 0` ↔ `"Page 1"`). Phase 4's
  `read_document(from_segment)` must use the same convention.
- **Bidi control characters are stripped.** `pdftotext` wraps Hebrew runs in U+202A–U+202C, and Tesseract emits
  U+200E/U+200F. `cleanText` removes these (plus the BOM) from every parser's output and from OCR output, so
  that Phase 4's keyword search matches.
- **`image_url` content block.** The plan asked for it. In `@langchain/core` 1.5.6 it is typed as the legacy
  `MessageContentImageUrl` (marked `@deprecated` in favour of `{type:'image', data|url, mimeType}`). It is still
  part of the `ContentBlock` union, and all three provider packages convert `image_url` data URLs; I checked
  `@langchain/anthropic/dist/utils/message_inputs.js` and `@langchain/google-genai/dist/utils/common.js`.
  Kept as the plan says.
- **An unlisted `VISION_MODEL` id is accepted.** Its provider is guessed from the name and it must have a key.
  This is an operator setting, not client input, so the registry rule ("only listed ids") is not violated.
- **Vision circuit breaker** (3 consecutive failures per file → Tesseract only) and **sparse text kept when OCR
  returns nothing**: small robustness additions.
- **On failure, that file's `filecontents` and `chunks` are removed**, and `segmentCount`/`charCount`/`extraction`
  are reset, so no partial or stale data remains.
- **No overlap between spreadsheet row groups.** Rows are atomic; the repeated header gives each chunk its context.
- **Empty sheets are skipped.** A CSV's single sheet is labelled `Sheet: Sheet1` (SheetJS's name).
- **Dockerfile:** after `npm ci`, the onnxruntime-node binaries for darwin/win32 and the CUDA/TensorRT provider
  libraries are deleted (≈500 MB). The image is now 809 MB (it was 452 MB in Phase 2; it would be about 1.3 GB
  without the pruning). The CPU `libonnxruntime.so.1` and `libonnxruntime_providers_shared.so` are kept.
  `tests/` and `jest.config.js` are now copied into the image, and `tests` was removed from `.dockerignore`, so
  that the plan's command `docker-compose run --rm rag-backend npx jest` works.
- **`scripts/backend-test.sh` now runs inside the backend image** (`NODE_SH_IMAGE=rag-rag-backend`, built if
  missing) with `./backend` mounted, so a single command runs the DB, PDF and OCR suites. `scripts/node.sh` gained
  the `NODE_SH_IMAGE` override.
- **`files.test.ts` and `agents.test.ts` mock `ingest.service`** (`processFile` is a no-op). Without that, the real
  queue now parses and embeds uploads in the background after those API tests finish. One early run before this
  fix loaded the real model, which downloaded `Xenova/multilingual-e5-small` into `backend/data/models`
  (the same bind-mount path). That run is how the cache was first filled.
- **`ChatGoogleGenerativeAI` gets no request timeout.** No `timeout` constructor field was found in the installed
  types (only `apiKey`, `baseUrl`, `apiVersion`, `maxOutputTokens`, …). `LLM_REQUEST_TIMEOUT_MS` therefore applies
  to OpenAI and Anthropic only.

### Known limitation
- With `-layout`, `pdftotext` places numbers inside RTL lines slightly wrong. Fixture page 2 comes out as
  `הדוד עבר טיפול בתאריך  14.03.2026על ידי…`: all words are present, but one space sits in the wrong place.
  A6 mandates the flags, so they were left unchanged.

### Verification (commands run, results)
- `./scripts/node.sh backend npm run typecheck` → clean.
- `./scripts/backend-test.sh` → `tsc --noEmit` clean; **Test Suites: 16 passed; Tests: 126 passed** (in image
  `rag-rag-backend`, against `rag_test`).
- `DOCKER_CONFIG=/tmp/rag-docker-config docker-compose run --rm --no-deps rag-backend npx jest` → 14 passed,
  2 skipped (DB suites, because `TEST_MONGODB_URI` is unset); **98 passed, 28 skipped**. The PDF and OCR suites
  ran: no "skipping" warning for poppler or tesseract.
- `./scripts/node.sh backend npx jest` (plain node image) → all non-DB suites pass. The PDF tests are skipped
  with a warning, and the OCR test returns early.
- Stack: `docker-compose -f docker-compose.yml -f /tmp/rag-docker-config/verify-override.yml up -d --build rag-mongo
  rag-backend` (placeholder `GOOGLE_CLIENT_ID`/`ALLOWED_EMAILS`, as in Phases 1–2).
  - Log: `[embeddings] model Xenova/multilingual-e5-small ready in 1023 ms`, loaded from the cache in
    `backend/data/models` (130 MB: `Xenova/multilingual-e5-small/{config,tokenizer,tokenizer_config}.json`,
    `onnx/model_quantized.onnx`). After restarts and recreations it loaded in ~850 ms, also from the cache.
  - `docker exec rag-backend wget -qO- http://localhost:3000/api/health` →
    `{"status":"ok","mongo":"up","embeddings":"ready"}`.
  - Uploaded all 7 fixtures in one multipart request (cookie from `scripts/dev-cookie.ts`, requests made with
    `node` fetch inside the container). All 7 were `ready` within 2 s:
    `sample.pdf text segs=2`, `scanned.pdf ocr segs=1`, `hebrew.docx text`, `two-sheets.xlsx text segs=2`,
    `portfolio.csv text`, `notes.md text`, `hebrew-english.png ocr`.
    Log: `vision disabled (no provider or VISION_MODEL=none): Tesseract only`.
  - `docker exec rag-mongo mongosh … rag`: the `filecontents` segments contain the exact Hebrew/English text.
    Examples: `חוזה שכירות…5,400 ש"ח`; sheet `תאריך,תיאור,סכום / 2026-02-03,ארנונה,960`; CSV `TEVA,טבע,120`
    with the quoted multi-line cell intact; the OCR of the PNG reads `פוליסת ביטוח רכב`,
    `Policy number AB-12345 valid until 2027`, `מספר רכב 12-345-67 בתוקף עד 31.12.2027`; the scanned PDF reads
    `קבלה על תשלום`, `סכום כולל 1,250 שקלים`. There are 9 chunks, each with the right `fileName`/`segmentLabel`,
    `embeddingModel: Xenova/multilingual-e5-small`, 384 dimensions and an L2 norm of 1.0000 ± 2e-7.
  - Restart in the middle of ingestion:
    1. Built a 60-page scanned PDF with `pdfunite` and uploaded it as `סריקה גדולה.pdf`.
    2. 6 s later (34 pages rendered), ran `docker restart rag-backend`.
    3. Log: `[queue] recovered 1 unfinished file(s)` → `processing "סריקה גדולה.pdf"` →
       `ready "סריקה גדולה.pdf": 60 segments, 5280 chars, 60 chunks, ocr (29701 ms)`.
    4. Repeated after adding the cleanup. Log: `[ingest] removed 1 stale work dir(s)`, then
       `recovered 1 unfinished file(s)`, then `ready "scan2.pdf"` (60 segments).
  - Reindex of the PNG → 202, then `ready … 118 chars`, down from 120: the two bidi marks are gone.
  - Deleted the check agent (204), so `backend/data/uploads` is empty. `docker-compose down`.
    `docker image prune -f --filter label=com.docker.compose.project=rag` → 0 B.
- `./scripts/node.sh backend npm audit --omit=dev` → `found 0 vulnerabilities`.
- `git status --short -uall`: no `.env`, `data/` or `node_modules`. The fixtures and
  `scripts/generate-fixtures.sh` are untracked and **not** ignored, so they are ready to be committed when the user
  says so.

### Notes for the next phase (4 — LLM, RAG, chat)
- **Retriever cache invalidation:** call `setAgentInvalidator(invalidateAgent)` from `ingestion/queue.ts` once at
  startup (or from `rag/retriever.ts`). The queue calls it after every processed file. Removing a file
  (`agents.service.removeFile`) or deleting an agent does **not** go through the queue: invalidate there as well.
- Embeddings: `embedQuery(text)` returns an L2-normalised `number[]` of length 384, so cosine similarity = dot
  product. Chunks hold `embedding: number[]` and `embeddingModel`. The chunk `index` is sequential per file.
- `llm/model-registry.ts` and `llm/llm-provider.ts` already exist (API above); Phase 4 adds
  `llm/models.routes.ts` (`GET /models` = `{providers: listProviders(), defaultModel: defaultModel()}`). Phase 4
  must install `langchain` (for `createAgent`) at a version compatible with `@langchain/core@1.5.6`.
- `vision.ts` exports `contentToText(content)`, which flattens string or content-block-array message content. It
  can be reused for streamed chunk text, or moved to `llm/`.
- `filecontents.segments[i].index` is 0-based and `label` is human-readable. `file.charCount` = the sum of the
  segment text lengths (use it for the `FULL_CONTEXT_MAX_CHARS` check).
- A file whose status is `ready` can still carry an `error` (the OCR-cap warning). The UI should show it as a
  warning.
- Test suites that create an app and upload files must mock `../src/ingestion/ingest.service` (see `files.test.ts`).
- Still needed from the user in `backend/.env`: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAILS`, provider keys and model
  lists (vision becomes active automatically once a key is present), `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID`.
