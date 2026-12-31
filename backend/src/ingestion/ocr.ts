import { config } from '../config';
import { run } from '../utils/exec';
import { cleanText } from './parsers/types';

/**
 * Tesseract OCR of one image: `tesseract <img> stdout -l $OCR_LANGS` (argument array, timeout).
 * @returns the recognised text (trimmed, bidi marks removed, possibly empty)
 * @throws ExecError when tesseract is missing, fails or times out
 */
export async function ocrImage(imagePath: string): Promise<string> {
    const out = await run('tesseract', [imagePath, 'stdout', '-l', config.OCR_LANGS], { timeoutMs: 180_000 });
    return cleanText(out).replace(/\f/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** True when the `tesseract` binary can be executed (tests use it to skip OCR checks). */
export async function isTesseractAvailable(): Promise<boolean> {
    try {
        await run('tesseract', ['--version'], { timeoutMs: 10_000 });
        return true;
    } catch {
        return false;
    }
}
