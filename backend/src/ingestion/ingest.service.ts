import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Types } from 'mongoose';
import { config } from '../config';
import { AgentModel, type AgentFile, type ExtractionMethod } from '../db/models/agent.model';
import { ChunkModel } from '../db/models/chunk.model';
import { FileContentModel, type Segment } from '../db/models/file-content.model';
import { FILE_TYPES } from '../files/file-types';
import * as storage from '../files/storage.service';
import { getLogger } from '../utils/logger';
import { chunkSegments } from './chunker';
import { embeddingModelId, embedPassages } from './embeddings';
import { ocrImage } from './ocr';
import { PARSERS, type ParsedSegment } from './parsers';
import { transcribeImage } from './vision';

const log = getLogger('[ingest]');
const WORK_DIR_PREFIX = 'rag-ingest-';

export const NO_TEXT_ERROR = 'No text could be extracted';
/** After this many consecutive vision failures in one file, the rest of the file uses Tesseract only. */
const MAX_VISION_FAILURES = 3;

type SegmentMethod = 'text' | 'vision' | 'ocr';

/** Result of the OCR/vision step for one file. */
export interface TranscribeResult {
    segments: Segment[];
    methods: Set<SegmentMethod>;
    /** Warning stored in the file's `error` even when it ends `ready` (OCR page cap). */
    warning?: string;
}

/** Short, single-line error text for the file's `error` field. */
export function shortError(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    const line = message.split('\n').map((l) => l.trim()).find(Boolean) ?? 'Unknown error';
    return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}

/**
 * Transcribe one image: vision → (error or disabled) Tesseract → (error) empty text.
 * `state.visionOff` is set after repeated vision failures so a broken key does not slow every page.
 */
async function transcribe(imagePath: string, mimeType: string, state: { visionFailures: number }): Promise<{ text: string; method: 'vision' | 'ocr' }> {
    if (state.visionFailures < MAX_VISION_FAILURES) {
        try {
            const text = await transcribeImage(imagePath, mimeType);
            if (text !== null) {
                state.visionFailures = 0;
                return { text, method: 'vision' };
            }
            state.visionFailures = MAX_VISION_FAILURES; // vision disabled: don't ask again
        } catch (err) {
            state.visionFailures++;
            log.warn(`vision failed, falling back to Tesseract: ${shortError(err)}`);
        }
    }
    try {
        return { text: await ocrImage(imagePath), method: 'ocr' };
    } catch (err) {
        log.warn(`tesseract failed: ${shortError(err)}`);
        return { text: '', method: 'ocr' };
    }
}

/**
 * Run vision/OCR on every `needsOcr` segment that has an image (at most `OCR_MAX_PAGES` per file),
 * and record which extraction methods produced text.
 */
export async function transcribeSegments(parsed: ParsedSegment[]): Promise<TranscribeResult> {
    const methods = new Set<SegmentMethod>();
    const state = { visionFailures: 0 };
    let done = 0;
    let skipped = 0;
    const segments: Segment[] = [];

    for (const seg of parsed) {
        let text = seg.text;
        if (seg.needsOcr && seg.imagePath && done < config.OCR_MAX_PAGES) {
            done++;
            const result = await transcribe(seg.imagePath, seg.imageMimeType ?? 'image/png', state);
            // Keep the (sparse) text layer when OCR finds nothing.
            if (result.text.trim()) {
                text = result.text;
                methods.add(result.method);
            } else if (text.trim()) methods.add('text');
        } else {
            if (seg.needsOcr) skipped++;
            if (text.trim()) methods.add('text');
        }
        segments.push({ index: seg.index, label: seg.label, text });
    }
    const warning = skipped > 0 ? `Warning: OCR stopped after ${config.OCR_MAX_PAGES} pages; ${skipped} scanned page(s) were not transcribed` : undefined;
    return { segments, methods, warning };
}

function extractionOf(methods: Set<SegmentMethod>): ExtractionMethod | null {
    if (methods.size === 0) return null;
    if (methods.size > 1) return 'mixed';
    return [...methods][0];
}

async function loadFile(agentId: Types.ObjectId, fileId: Types.ObjectId): Promise<AgentFile | null> {
    const agent = await AgentModel.findOne({ _id: agentId, 'files._id': fileId }, { 'files.$': 1 }).lean();
    return (agent?.files?.[0] as AgentFile | undefined) ?? null;
}

async function setFileFields(agentId: Types.ObjectId, fileId: Types.ObjectId, set: Record<string, unknown>, unset: string[] = []): Promise<void> {
    const $set = Object.fromEntries(Object.entries(set).map(([k, v]) => [`files.$.${k}`, v]));
    const $unset = Object.fromEntries(unset.map((k) => [`files.$.${k}`, 1]));
    await AgentModel.updateOne({ _id: agentId, 'files._id': fileId }, { $set, ...(unset.length ? { $unset } : {}) });
}

async function removeDerived(fileId: Types.ObjectId): Promise<void> {
    await Promise.all([ChunkModel.deleteMany({ fileId }), FileContentModel.deleteOne({ fileId })]);
}

/**
 * Ingest one file: `processing` → parse → vision/OCR → upsert `filecontents` → replace `chunks`
 * (chunk + embed) → `ready` with `segmentCount`, `charCount`, `extraction`.
 * Any failure → `error` with a short message (and no partial text/chunks left behind).
 * A file or agent deleted before/while processing is skipped quietly; derived data written for a
 * file deleted mid-run is removed again.
 * @returns the final status, or `'skipped'` when the file no longer exists
 */
export async function processFile(agentIdStr: string, fileIdStr: string): Promise<'ready' | 'error' | 'skipped'> {
    const agentId = new Types.ObjectId(agentIdStr);
    const fileId = new Types.ObjectId(fileIdStr);
    const file = await loadFile(agentId, fileId);
    if (!file) {
        log.info(`file ${fileIdStr} of agent ${agentIdStr} no longer exists, skipping`);
        return 'skipped';
    }
    const started = Date.now();
    log.info(`processing "${file.originalName}" (${fileIdStr})`);
    await setFileFields(agentId, fileId, { status: 'processing' }, ['error']);

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), WORK_DIR_PREFIX));
    try {
        const kind = FILE_TYPES[file.ext]?.kind;
        if (!kind) throw new Error(`Unsupported file type ${file.ext}`);
        const filePath = storage.pathFor(agentIdStr, fileIdStr, file.ext);

        const parsed = await PARSERS[kind](filePath, workDir);
        const { segments, methods, warning } = await transcribeSegments(parsed);
        const charCount = segments.reduce((n, s) => n + s.text.length, 0);
        if (!segments.some((s) => s.text.trim())) throw new Error(NO_TEXT_ERROR);

        if (!(await loadFile(agentId, fileId))) return 'skipped';
        await FileContentModel.updateOne({ fileId }, { $set: { agentId, fileId, segments } }, { upsert: true });
        await ChunkModel.deleteMany({ fileId });

        const pieces = await chunkSegments(segments, { spreadsheet: kind === 'spreadsheet' });
        const vectors = await embedPassages(pieces.map((p) => p.text));
        const model = embeddingModelId();
        await ChunkModel.insertMany(
            pieces.map((p, index) => ({
                agentId,
                fileId,
                fileName: file.originalName,
                segmentLabel: p.segmentLabel,
                index,
                text: p.text,
                embedding: vectors[index],
                embeddingModel: model,
            })),
        );

        // Deleted while we were working: drop what we just wrote.
        if (!(await loadFile(agentId, fileId))) {
            await removeDerived(fileId);
            return 'skipped';
        }
        const extraction = extractionOf(methods);
        await setFileFields(agentId, fileId, { status: 'ready', segmentCount: segments.length, charCount, extraction, ...(warning ? { error: warning } : {}) }, warning ? [] : ['error']);
        log.info(`ready "${file.originalName}": ${segments.length} segments, ${charCount} chars, ${pieces.length} chunks, ${extraction} (${Date.now() - started} ms)`);
        return 'ready';
    } catch (err) {
        const message = shortError(err);
        log.warn(`failed "${file.originalName}" (${fileIdStr}): ${message}`);
        await removeDerived(fileId).catch((e) => log.error('cleanup after failure failed', e));
        await setFileFields(agentId, fileId, { status: 'error', error: message, segmentCount: 0, charCount: 0, extraction: null });
        return 'error';
    } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
}

/**
 * Remove temp work dirs left behind by a process that was killed mid-ingestion (call once at
 * startup, before the queue runs: the container's /tmp survives `docker restart`).
 */
export async function removeStaleWorkDirs(): Promise<number> {
    const names = (await fs.readdir(os.tmpdir())).filter((n) => n.startsWith(WORK_DIR_PREFIX));
    await Promise.all(names.map((n) => fs.rm(path.join(os.tmpdir(), n), { recursive: true, force: true })));
    if (names.length) log.info(`removed ${names.length} stale work dir(s)`);
    return names.length;
}
