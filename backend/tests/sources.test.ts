import { citedNumbers, makeSnippet, selectSources, SourceCollector } from '../src/rag/sources';

const add = (c: SourceCollector, key: string, retrieved = true) =>
    c.register({ key, fileId: 'f'.repeat(24), fileName: `${key}.pdf`, label: 'Page 1', text: `text of ${key}`, retrieved });

describe('SourceCollector', () => {
    it('numbers passages from 1 and keeps the number stable per key', () => {
        const c = new SourceCollector();
        expect(add(c, 'a')).toBe(1);
        expect(add(c, 'b')).toBe(2);
        expect(add(c, 'a')).toBe(1);
        expect(c.size).toBe(2);
        expect(c.all().map((s) => s.n)).toEqual([1, 2]);
    });

    it('a full-context passage later returned by a tool becomes "retrieved"', () => {
        const c = new SourceCollector();
        add(c, 'a', false);
        expect(c.all()[0].retrieved).toBe(false);
        add(c, 'a', true);
        expect(c.all()[0].retrieved).toBe(true);
    });

    it('snippets are whitespace-collapsed and capped', () => {
        expect(makeSnippet('  a \n\n b\tc ')).toBe('a b c');
        const long = makeSnippet('x'.repeat(500));
        expect(long.length).toBe(200);
        expect(long.endsWith('…')).toBe(true);
    });
});

describe('citedNumbers', () => {
    it('finds [n], [n, m] and [n][m], ignores non-numeric brackets', () => {
        expect([...citedNumbers('A [1] and B [2, 3] and C [4][5]. [x] [ ]')].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
        expect(citedNumbers('בתוקף עד 31.12.2027 [2].').has(2)).toBe(true);
        expect(citedNumbers('no citations').size).toBe(0);
    });
});

describe('selectSources', () => {
    const collector = new SourceCollector();
    for (let i = 0; i < 10; i++) add(collector, `r${i}`);
    add(collector, 'full', false); // n = 11, inlined full text only

    it('returns only the cited sources, ordered by n, ignoring unknown numbers', () => {
        const picked = selectSources('See [3] and [1]; also [99].', collector.all());
        expect(picked.map((s) => s.n)).toEqual([1, 3]);
        expect(picked[0]).toEqual({ n: 1, kind: 'file', fileId: 'f'.repeat(24), fileName: 'r0.pdf', label: 'Page 1', snippet: 'text of r0' });
        expect('retrieved' in picked[0]).toBe(false);
    });

    it('a cited full-context passage is returned', () => {
        expect(selectSources('Answer [11]', collector.all()).map((s) => s.n)).toEqual([11]);
    });

    it('with no citation: every tool-retrieved source, at most 8 (never the uncited full text)', () => {
        const picked = selectSources('Answer without citations', collector.all());
        expect(picked.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(selectSources('hi', [])).toEqual([]);
    });
});
