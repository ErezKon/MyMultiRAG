import { chunkSegments, splitCsvRows } from '../src/ingestion/chunker';

const words = (n: number, word = 'מילה') => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ');

describe('chunkSegments (text)', () => {
    it('respects chunk size, keeps one label per chunk and preserves segment order', async () => {
        const segments = [
            { index: 0, label: 'Page 1', text: words(300) },
            { index: 1, label: 'Page 2', text: 'short page' },
        ];
        const chunks = await chunkSegments(segments, { chunkSize: 200, chunkOverlap: 40 });
        expect(chunks.length).toBeGreaterThan(5);
        expect(chunks.every((c) => c.text.length <= 200)).toBe(true);
        expect(chunks.filter((c) => c.segmentLabel === 'Page 2')).toEqual([{ segmentIndex: 1, segmentLabel: 'Page 2', text: 'short page' }]);
        expect(chunks.filter((c) => c.segmentLabel === 'Page 1').every((c) => c.segmentIndex === 0)).toBe(true);
        expect(chunks[chunks.length - 1].segmentLabel).toBe('Page 2');
    });

    it('overlaps consecutive chunks of a segment', async () => {
        const chunks = await chunkSegments([{ index: 0, label: 'Document', text: words(200, 'w') }], { chunkSize: 100, chunkOverlap: 30 });
        for (let i = 1; i < chunks.length; i++) {
            const prevWords = chunks[i - 1].text.split(' ');
            const firstWord = chunks[i].text.split(' ')[0];
            expect(prevWords).toContain(firstWord);
        }
    });

    it('drops whitespace-only segments and chunks', async () => {
        const chunks = await chunkSegments(
            [
                { index: 0, label: 'Page 1', text: '   \n\n  ' },
                { index: 1, label: 'Page 2', text: 'hello' },
            ],
            { chunkSize: 100, chunkOverlap: 10 },
        );
        expect(chunks).toEqual([{ segmentIndex: 1, segmentLabel: 'Page 2', text: 'hello' }]);
    });

    it('uses CHUNK_SIZE/CHUNK_OVERLAP from config by default (800/120)', async () => {
        const chunks = await chunkSegments([{ index: 0, label: 'Document', text: words(1000, 'x') }]);
        expect(chunks.every((c) => c.text.length <= 800)).toBe(true);
        expect(Math.max(...chunks.map((c) => c.text.length))).toBeGreaterThan(600);
    });
});

describe('chunkSegments (spreadsheet)', () => {
    const header = 'תאריך,תיאור,סכום';
    const rows = Array.from({ length: 40 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')},הוצאה מספר ${i},${100 + i}`);
    const sheet = { index: 0, label: 'Sheet: Expenses', text: ['Sheet: Expenses', header, ...rows].join('\n') };

    it('splits on row boundaries and repeats "Sheet:" + the header row in every chunk', async () => {
        const chunks = await chunkSegments([sheet], { spreadsheet: true, chunkSize: 200, chunkOverlap: 40 });
        expect(chunks.length).toBeGreaterThan(3);
        const seen: string[] = [];
        for (const c of chunks) {
            const lines = c.text.split('\n');
            expect(lines[0]).toBe('Sheet: Expenses');
            expect(lines[1]).toBe(header);
            expect(c.text.length).toBeLessThanOrEqual(200);
            expect(c.segmentLabel).toBe('Sheet: Expenses');
            seen.push(...lines.slice(2));
        }
        // Every row exactly once, whole and in order (no overlap between row groups).
        expect(seen).toEqual(rows);
    });

    it('keeps quoted multi-line cells inside one row', async () => {
        expect(splitCsvRows('a,b\n1,"x\ny"\n2,z\n')).toEqual(['a,b', '1,"x\ny"', '2,z']);
        const text = 'Sheet: S\nTicker,Note\nNICE,"multi\nline note"\nTEVA,ok';
        const chunks = await chunkSegments([{ index: 0, label: 'Sheet: S', text }], { spreadsheet: true, chunkSize: 200, chunkOverlap: 0 });
        expect(chunks).toHaveLength(1);
        expect(chunks[0].text).toBe(text);
    });

    it('splits a single over-long row but still prefixes the header', async () => {
        const longRow = `1,${'ארוך '.repeat(100)}`;
        const chunks = await chunkSegments([{ index: 0, label: 'Sheet: S', text: `Sheet: S\nid,text\n${longRow}` }], { spreadsheet: true, chunkSize: 150, chunkOverlap: 20 });
        expect(chunks.length).toBeGreaterThan(2);
        for (const c of chunks) {
            expect(c.text.startsWith('Sheet: S\nid,text\n')).toBe(true);
            expect(c.text.length).toBeLessThanOrEqual(150);
        }
    });

    it('emits a header-only sheet as one chunk', async () => {
        const chunks = await chunkSegments([{ index: 0, label: 'Sheet: Empty', text: 'Sheet: Empty\na,b,c' }], { spreadsheet: true, chunkSize: 100, chunkOverlap: 10 });
        expect(chunks.map((c) => c.text)).toEqual(['Sheet: Empty\na,b,c']);
    });
});
