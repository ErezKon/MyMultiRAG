import path from 'node:path';
import { isTesseractAvailable, ocrImage } from '../src/ingestion/ocr';

/**
 * Real Tesseract OCR of the Hebrew+English PNG fixture. Runs only where the `tesseract` binary
 * exists, i.e. inside the backend image: `docker-compose run --rm rag-backend npx jest`.
 */
describe('ocrImage (tesseract heb+eng)', () => {
    let available = false;
    beforeAll(async () => {
        available = await isTesseractAvailable();
        if (!available) console.warn('tesseract not installed: skipping OCR test (run inside the backend image)');
    });

    it('reads English and Hebrew lines from the PNG fixture', async () => {
        if (!available) return;
        const text = await ocrImage(path.join(__dirname, 'fixtures', 'hebrew-english.png'));
        expect(text).toContain('Car insurance policy');
        expect(text).toContain('AB-12345');
        expect(text).toContain('ביטוח');
        expect(text).toMatch(/פוליס/);
        expect(text).not.toMatch(/[\u200E\u200F\u202A-\u202E]/);
    }, 60_000);

    it('rejects with a short error for a missing image', async () => {
        if (!available) return;
        await expect(ocrImage('/nonexistent/image.png')).rejects.toThrow(/tesseract failed/);
    });
});
