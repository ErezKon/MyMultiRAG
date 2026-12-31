import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { config } from '../config';
import type { Segment } from '../db/models/file-content.model';

/** One chunk of text; it always belongs to exactly one segment. */
export interface TextChunk {
    segmentIndex: number;
    segmentLabel: string;
    text: string;
}

export interface ChunkOptions {
    /** Segments are spreadsheet sheets (`Sheet: <name>` + CSV): split on rows, repeat the header. */
    spreadsheet?: boolean;
    chunkSize?: number;
    chunkOverlap?: number;
}

export const SEPARATORS = ['\n\n', '\n', '. ', '? ', '! ', ' ', ''];

function makeSplitter(chunkSize: number, chunkOverlap: number): RecursiveCharacterTextSplitter {
    return new RecursiveCharacterTextSplitter({ chunkSize, chunkOverlap, separators: SEPARATORS });
}

/**
 * Split CSV text into rows on newlines that are not inside a quoted field (SheetJS quotes cells
 * that contain newlines, so a row can span several lines).
 */
export function splitCsvRows(csv: string): string[] {
    const rows: string[] = [];
    let start = 0;
    let inQuotes = false;
    for (let i = 0; i < csv.length; i++) {
        const ch = csv[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === '\n' && !inQuotes) {
            rows.push(csv.slice(start, i));
            start = i + 1;
        }
    }
    rows.push(csv.slice(start));
    return rows.filter((r) => r.trim() !== '');
}

/**
 * Chunk one sheet: every chunk starts with `Sheet: <name>` and the header row, followed by as
 * many whole data rows as fit in `chunkSize`. A row that alone is too long is split with the
 * recursive splitter (each piece still gets the header). No overlap between row groups.
 */
async function chunkSheet(text: string, chunkSize: number, chunkOverlap: number): Promise<string[]> {
    const lines = splitCsvRows(text);
    const [title, header, ...rows] = lines;
    const prefix = header === undefined ? title : `${title}\n${header}`;
    // A huge header would leave no room for data: fall back to plain splitting.
    if (prefix.length > chunkSize / 2) return makeSplitter(chunkSize, chunkOverlap).splitText(text);
    if (rows.length === 0) return [prefix];

    const room = chunkSize - prefix.length - 1;
    const chunks: string[] = [];
    let current: string[] = [];
    let currentLen = 0;
    const flush = () => {
        if (current.length) chunks.push(`${prefix}\n${current.join('\n')}`);
        current = [];
        currentLen = 0;
    };
    for (const row of rows) {
        if (row.length > room) {
            flush();
            for (const piece of await makeSplitter(room, Math.min(chunkOverlap, Math.floor(room / 2))).splitText(row)) chunks.push(`${prefix}\n${piece}`);
            continue;
        }
        const added = currentLen === 0 ? row.length : currentLen + 1 + row.length;
        if (added > room) flush();
        current.push(row);
        currentLen = currentLen === 0 ? row.length : currentLen + 1 + row.length;
    }
    flush();
    return chunks;
}

/**
 * Chunk segments with `RecursiveCharacterTextSplitter` (`CHUNK_SIZE`/`CHUNK_OVERLAP`), one segment
 * at a time so every chunk keeps a single `segmentLabel`. Whitespace-only chunks are dropped.
 */
export async function chunkSegments(segments: Segment[], opts: ChunkOptions = {}): Promise<TextChunk[]> {
    const chunkSize = opts.chunkSize ?? config.CHUNK_SIZE;
    const chunkOverlap = opts.chunkOverlap ?? config.CHUNK_OVERLAP;
    const splitter = makeSplitter(chunkSize, chunkOverlap);

    const out: TextChunk[] = [];
    for (const segment of segments) {
        if (!segment.text.trim()) continue;
        const pieces = opts.spreadsheet ? await chunkSheet(segment.text, chunkSize, chunkOverlap) : await splitter.splitText(segment.text);
        for (const piece of pieces) {
            const text = piece.trim();
            if (text) out.push({ segmentIndex: segment.index, segmentLabel: segment.label, text });
        }
    }
    return out;
}
