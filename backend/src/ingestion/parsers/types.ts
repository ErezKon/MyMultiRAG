import type { Segment } from '../../db/models/file-content.model';

/**
 * A segment as produced by a parser: the stored `Segment` (`index`, `label`, `text`) plus
 * hints for the OCR/vision step. `needsOcr` segments carry an `imagePath` to transcribe (a PDF
 * page beyond the `OCR_MAX_PAGES` cap has `needsOcr` but no image).
 */
export interface ParsedSegment extends Segment {
    needsOcr?: boolean;
    imagePath?: string;
    /** MIME type of `imagePath` (for the vision data URL). */
    imageMimeType?: string;
}

/**
 * A file parser. `workDir` is an empty temp directory owned by the caller (deleted afterwards);
 * parsers that render images (PDF pages) write them there.
 */
export type Parser = (filePath: string, workDir: string) => Promise<ParsedSegment[]>;

/** Remove BOM and Unicode bidi control characters (pdftotext wraps Hebrew runs in U+202A–U+202E). */
export function cleanText(text: string): string {
    return text.replace(/^\uFEFF/, '').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
}
