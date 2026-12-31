import path from 'node:path';
import { config } from '../../config';
import { run } from '../../utils/exec';
import { cleanText, type ParsedSegment } from './types';

/** Pages with fewer non-space characters than this are treated as scanned (A6). */
export const MIN_TEXT_CHARS = 30;

/** Number of pages, from `pdfinfo`. */
export async function pdfPageCount(filePath: string): Promise<number> {
    const info = await run('pdfinfo', [filePath], { timeoutMs: 30_000 });
    const match = /^Pages:\s+(\d+)/m.exec(info);
    if (!match) throw new Error('pdfinfo did not report a page count');
    return Number(match[1]);
}

/**
 * Render one page (1-based) to `<outDir>/page-<n>.png` at `PDF_RENDER_DPI`.
 * @returns the PNG path
 */
export async function renderPdfPage(filePath: string, page: number, outDir: string): Promise<string> {
    const prefix = path.join(outDir, `page-${page}`);
    await run('pdftoppm', ['-png', '-singlefile', '-r', String(config.PDF_RENDER_DPI), '-f', String(page), '-l', String(page), filePath, prefix], {
        timeoutMs: 120_000,
    });
    return `${prefix}.png`;
}

/**
 * PDF → one segment per page (`"Page N"`, index N-1), text from `pdftotext -layout`.
 * Pages with almost no text are rendered to PNG for vision/OCR; at most `OCR_MAX_PAGES` are
 * rendered — later scanned pages keep `needsOcr` without an image (the caller records a warning).
 */
export async function parsePdf(filePath: string, workDir: string): Promise<ParsedSegment[]> {
    const pages = await pdfPageCount(filePath);
    const raw = await run('pdftotext', ['-layout', '-enc', 'UTF-8', filePath, '-'], { timeoutMs: 300_000 });
    const texts = raw.split('\f');

    const segments: ParsedSegment[] = [];
    let rendered = 0;
    for (let i = 0; i < pages; i++) {
        const text = cleanText(texts[i] ?? '').replace(/[ \t]+$/gm, '').trim();
        const segment: ParsedSegment = { index: i, label: `Page ${i + 1}`, text };
        if (text.replace(/\s/g, '').length < MIN_TEXT_CHARS) {
            segment.needsOcr = true;
            if (rendered < config.OCR_MAX_PAGES) {
                segment.imagePath = await renderPdfPage(filePath, i + 1, workDir);
                segment.imageMimeType = 'image/png';
                rendered++;
            }
        }
        segments.push(segment);
    }
    return segments;
}

