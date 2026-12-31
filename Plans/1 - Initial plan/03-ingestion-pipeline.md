# Phase 3 — Ingestion pipeline (parse, OCR/vision, chunk, embed)

Read `Plans/00-MASTER.md` and the imoplementation reports first.


**Depends on:** 2. **Needs** `llm/llm-provider.ts` + `model-registry.ts` for vision: build those two
files here exactly as specified in Phase 4 item 1 (Phase 4 then reuses them).

**Build**
1. Parsers in `ingestion/parsers/`, each `(filePath) => Promise<Segment[]>` where
   `Segment = {index, label, text, needsOcr?: boolean, imagePath?: string}`; behaviour per A6.
   Add a `tests/fixtures/` set: small text PDF, a scanned (image-only) PDF, a Hebrew `.docx`, a
   2-sheet `.xlsx`, `.csv`, `.md`, a `.png` containing Hebrew and English text. Generate them with
   scripts where possible (e.g. render text to PNG, wrap PNG into a PDF) and commit the fixtures.
2. `ocr.ts`: `tesseract <img> stdout -l $OCR_LANGS` via `execFile`.
   `vision.ts`: pick the vision model — `VISION_MODEL` if set; else the first available of
   Gemini → Anthropic → OpenAI using the first id in that provider's list; `none`/no key → null.
   Send one `HumanMessage` with a text part ("Transcribe all text exactly, keeping the original
   language (Hebrew/English) and table structure as Markdown; then add one short paragraph
   describing non-text content. Output only the transcription and description.") and an
   `image_url` data-URL part. Verify the multimodal content shape against the installed
   `@langchain/core` types.
   Order per image/scanned page: vision → on error or null → Tesseract → on error empty text.
   Stop OCR after `OCR_MAX_PAGES` pages and record that in the file's `error` as a warning text.
3. `chunker.ts`: `RecursiveCharacterTextSplitter` (`@langchain/textsplitters`) with
   `CHUNK_SIZE`/`CHUNK_OVERLAP`, separators `["\n\n","\n",". ","? ","! "," ",""]`; chunk each
   segment separately so every chunk keeps one `segmentLabel`; drop whitespace-only chunks.
   Spreadsheet segments: split on row boundaries and repeat the header row at the top of each chunk.
4. `embeddings.ts`: singleton `pipeline('feature-extraction', EMBEDDING_MODEL)` (check the v4 docs
   for the quantisation option, prefer the 8-bit ONNX variant), `embedPassages(texts)`,
   `embedQuery(text)` with the E5 prefixes, status getter used by `/health`, warm-up at startup
   (non-blocking).
5. `ingest.service.ts`: `processFile(agentId, fileId)` — set `processing` → parse → OCR/vision →
   upsert `filecontents` → delete old chunks → chunk → embed → insert chunks → set `ready` with
   `segmentCount`, `charCount`, `extraction`. Any throw → `status:'error'`, `error` = short message.
   A file whose total extracted text is empty ends as `error: "No text could be extracted"`.
6. `queue.ts`: in-process FIFO, concurrency 1, dedupes `(agentId,fileId)`; on startup re-enqueue
   every file left `pending`/`processing`. Invalidate the retriever cache for the agent (Phase 4
   exports `invalidateAgent(agentId)`; until then keep a no-op hook).
7. Tests: each parser against its fixture (Hebrew text survives round-trip); chunker (sizes,
   overlap, labels, spreadsheet header repeat); OCR on the PNG fixture (runs only when the
   `tesseract` binary exists — tests run inside the backend image for this:
   `docker-compose run --rm rag-backend npx jest`); vision selection logic with models mocked;
   `processFile` happy path and failure path with embeddings mocked.

**Acceptance**
- typecheck passes; tests pass inside the backend image.
- With the stack up: upload each fixture type → every file reaches `ready`; `chunks` and
  `filecontents` hold sensible Hebrew/English text (check with `mongosh` via
  `docker exec rag-mongo`); the scanned PDF and the PNG report `extraction` `ocr` or `vision`.
- Restarting `rag-backend` mid-ingestion resumes the pending file. `/api/health` reports
  `embeddings: ready` after warm-up, and the model cache persists in `backend/data/models`.

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
