import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseDocx } from '../src/ingestion/parsers/docx.parser';
import { parseImage } from '../src/ingestion/parsers/image.parser';
import { parsePdf } from '../src/ingestion/parsers/pdf.parser';
import { parseSpreadsheet } from '../src/ingestion/parsers/spreadsheet.parser';
import { parseText } from '../src/ingestion/parsers/text.parser';
import { cleanText } from '../src/ingestion/parsers/types';

const FIXTURES = path.join(__dirname, 'fixtures');
const fixture = (name: string) => path.join(FIXTURES, name);

function hasBinary(cmd: string): boolean {
    try {
        execFileSync(cmd, ['-v'], { stdio: 'ignore' });
        return true;
    } catch (err) {
        // pdfinfo -v exits 0 or 99 depending on the version; only ENOENT means "missing".
        return (err as NodeJS.ErrnoException).code !== 'ENOENT';
    }
}
const HAS_POPPLER = hasBinary('pdfinfo') && hasBinary('pdftotext') && hasBinary('pdftoppm');
if (!HAS_POPPLER) console.warn('poppler not installed: skipping PDF parser tests (run inside the backend image)');
const describePdf = HAS_POPPLER ? describe : describe.skip;

describe('cleanText', () => {
    it('strips the BOM and bidi control characters but keeps Hebrew', () => {
        expect(cleanText('\uFEFF\u202Bשלום\u202C world\u200F')).toBe('שלום world');
    });
});

describe('text parser', () => {
    it('reads Markdown as one "Document" segment with Hebrew intact', async () => {
        const segments = await parseText(fixture('notes.md'));
        expect(segments).toHaveLength(1);
        expect(segments[0]).toMatchObject({ index: 0, label: 'Document' });
        expect(segments[0].text).toContain('# הערות רכב');
        expect(segments[0].text).toContain('License plate 12-345-67');
    });

    it('strips a UTF-8 BOM and normalises CRLF', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-text-'));
        const file = path.join(dir, 'a.txt');
        fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('שורה אחת\r\nline two\r\n', 'utf8')]));
        const [seg] = await parseText(file);
        expect(seg.text).toBe('שורה אחת\nline two');
        fs.rmSync(dir, { recursive: true, force: true });
    });
});

describe('docx parser', () => {
    it('extracts Hebrew and English paragraphs as one "Document" segment', async () => {
        const segments = await parseDocx(fixture('hebrew.docx'));
        expect(segments).toHaveLength(1);
        expect(segments[0].label).toBe('Document');
        expect(segments[0].text).toContain('חוזה שכירות');
        expect(segments[0].text).toContain('דמי השכירות החודשיים הם 5,400');
        expect(segments[0].text).toContain('Lease agreement');
    });
});

describe('spreadsheet parser', () => {
    it('turns each sheet of an .xlsx into a "Sheet: <name>" CSV segment', async () => {
        const segments = await parseSpreadsheet(fixture('two-sheets.xlsx'));
        expect(segments.map((s) => s.label)).toEqual(['Sheet: Expenses', 'Sheet: Income']);
        expect(segments.map((s) => s.index)).toEqual([0, 1]);
        const [expenses, income] = segments;
        expect(expenses.text.split('\n')[0]).toBe('Sheet: Expenses');
        expect(expenses.text.split('\n')[1]).toBe('תאריך,תיאור,סכום');
        expect(expenses.text).toContain('ארנונה,960');
        expect(income.text).toContain('February,דיבידנד,350');
    });

    it('decodes a BOM-prefixed UTF-8 .csv without mangling Hebrew or plate-like values', async () => {
        const segments = await parseSpreadsheet(fixture('portfolio.csv'));
        expect(segments).toHaveLength(1);
        const lines = segments[0].text.split('\n');
        expect(lines[0]).toMatch(/^Sheet: /);
        expect(lines[1]).toBe('Ticker,שם החברה,Shares,Note');
        expect(segments[0].text).toContain('TEVA,טבע,120,long term');
        expect(segments[0].text).toContain('"multi\nline note"');
        expect(segments[0].text).not.toContain('\uFEFF');
    });
});

describe('image parser', () => {
    it('returns one empty "Image" segment pointing at the file for vision/OCR', async () => {
        const file = fixture('hebrew-english.png');
        expect(await parseImage(file)).toEqual([
            { index: 0, label: 'Image', text: '', needsOcr: true, imagePath: file, imageMimeType: 'image/png' },
        ]);
    });
});

describePdf('pdf parser (poppler)', () => {
    let workDir: string;
    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-pdf-'));
    });
    afterEach(() => fs.rmSync(workDir, { recursive: true, force: true }));

    it('splits a text PDF into "Page N" segments with Hebrew in logical order and no bidi marks', async () => {
        const segments = await parsePdf(fixture('sample.pdf'), workDir);
        expect(segments.map((s) => s.label)).toEqual(['Page 1', 'Page 2']);
        expect(segments[0].text).toContain('Warranty number W-778899');
        expect(segments[1].text).toContain('מדריך תחזוקת הבית');
        expect(segments[1].text).not.toMatch(/[\u202A-\u202E]/);
        expect(segments.every((s) => !s.needsOcr)).toBe(true);
        expect(fs.readdirSync(workDir)).toEqual([]);
    });

    it('renders an image-only page to PNG and marks it for OCR', async () => {
        const segments = await parsePdf(fixture('scanned.pdf'), workDir);
        expect(segments).toHaveLength(1);
        expect(segments[0]).toMatchObject({ label: 'Page 1', needsOcr: true, imageMimeType: 'image/png' });
        const png = segments[0].imagePath as string;
        expect(path.dirname(png)).toBe(workDir);
        expect(fs.readFileSync(png).subarray(1, 4).toString()).toBe('PNG');
    });

    it('rejects a file that is not a PDF', async () => {
        await expect(parsePdf(fixture('notes.md'), workDir)).rejects.toThrow(/pdfinfo failed/);
    });
});
