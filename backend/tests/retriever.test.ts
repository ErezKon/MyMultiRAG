import { Types } from 'mongoose';
import { ChunkModel } from '../src/db/models/chunk.model';
import {
    clearRetrieverCache,
    escapeRegex,
    invalidateAgent,
    keywordScore,
    rankByVector,
    reciprocalRankFusion,
    search,
    tokenizeQuery,
} from '../src/rag/retriever';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

// Fixed 3-dim "embeddings": the query vector is set per test.
const mockEmbed: { query: number[] } = { query: [1, 0, 0] };
jest.mock('../src/ingestion/embeddings', () => ({
    embedQuery: async () => mockEmbed.query,
    embeddingModelId: () => 'test-embedder',
}));

describe('tokenizeQuery', () => {
    it('keeps Hebrew words, ids with inner punctuation, drops stop words and 1-char tokens', () => {
        expect(tokenizeQuery('מה מספר הפוליסה של הרכב 12-345-67?')).toEqual(['מספר', 'הפוליסה', 'הרכב', '12-345-67']);
        expect(tokenizeQuery('What is the policy number AB-12345?')).toEqual(['policy', 'number', 'AB-12345']);
        expect(tokenizeQuery('כמה עלה ש"ח ב-2026')).toEqual(['עלה', 'ש"ח', 'ב-2026']);
    });

    it('trims outer punctuation/quotes and de-duplicates case-insensitively', () => {
        expect(tokenizeQuery('"Teva", TEVA teva (טבע) x')).toEqual(['Teva', 'טבע']);
        expect(tokenizeQuery('   ')).toEqual([]);
    });

    it('escapes regex metacharacters', () => {
        const re = new RegExp(escapeRegex('a.b*(c)'));
        expect(re.test('a.b*(c)')).toBe(true);
        expect(re.test('axbbc')).toBe(false);
    });

    it('scores by distinct tokens matched (case-insensitive)', () => {
        expect(keywordScore('Policy AB-12345 for the car', ['policy', 'AB-12345', 'house'])).toBe(2);
        expect(keywordScore('מספר רכב 12-345-67', ['רכב', '12-345-67'])).toBe(2);
    });
});

describe('rankByVector + reciprocalRankFusion (fixed vectors)', () => {
    const entries = [
        { id: 'a', embedding: [1, 0, 0] },
        { id: 'b', embedding: [0.8, 0.6, 0] },
        { id: 'c', embedding: [0, 1, 0] },
        { id: 'd', embedding: [0, 0, 1] },
    ];

    it('ranks by dot product and respects the limit', () => {
        expect(rankByVector([1, 0, 0], entries)).toEqual(['a', 'b', 'c', 'd']); // c, d tie at 0: stable order
        expect(rankByVector([0, 1, 0], entries, 2)).toEqual(['c', 'b']);
    });

    it('fuses with 1/(60+rank): items in both lists win, ties keep first-seen order', () => {
        const vector = rankByVector([1, 0, 0], entries, 3); // a, b, c
        const keyword = ['c', 'd'];
        const fused = reciprocalRankFusion([vector, keyword]);
        expect(fused.map((f) => f.id)).toEqual(['c', 'a', 'b', 'd']);
        expect(fused[0].score).toBeCloseTo(1 / 63 + 1 / 61, 10);
        expect(fused[1].score).toBeCloseTo(1 / 61, 10);
        expect(fused[3].score).toBeCloseTo(1 / 62, 10);
        expect(reciprocalRankFusion([[], []])).toEqual([]);
    });
});

describeWithMongo('search (real MongoDB, fixed vectors)', () => {
    const agentId = new Types.ObjectId();
    const otherAgent = new Types.ObjectId();
    const fileA = new Types.ObjectId();
    const fileB = new Types.ObjectId();
    let seq = 0;
    const chunk = (agent: Types.ObjectId, fileId: Types.ObjectId, fileName: string, text: string, embedding: number[]) =>
        ({ agentId: agent, fileId, fileName, segmentLabel: 'Page 1', index: seq++, text, embedding, embeddingModel: 'test-embedder' });

    beforeAll(async () => {
        await connectTestDb();
        await ChunkModel.insertMany([
            chunk(agentId, fileA, 'boiler.pdf', 'The boiler was serviced in March.', [1, 0, 0]),
            chunk(agentId, fileA, 'boiler.pdf', 'Warranty for the water heater.', [0.9, 0.1, 0]),
            chunk(agentId, fileB, 'car.png', 'מספר רכב 12-345-67 בתוקף עד 31.12.2027', [0, 0, 1]),
            chunk(agentId, fileB, 'car.png', 'Unrelated garden notes', [0, 1, 0]),
            chunk(otherAgent, fileA, 'secret.txt', 'other agent boiler 12-345-67', [1, 0, 0]),
        ]);
    });
    afterAll(disconnectTestDb);
    beforeEach(() => clearRetrieverCache());

    it('fuses vector and keyword hits: the plate-number chunk (keyword hit, vector rank 3) wins over the best vector hit', async () => {
        mockEmbed.query = [1, 0, 0];
        const results = await search(agentId.toHexString(), 'רכב 12-345-67', { topK: 2 });
        expect(results.map((r) => r.text)).toEqual(['מספר רכב 12-345-67 בתוקף עד 31.12.2027', 'The boiler was serviced in March.']);
        expect(results[0]).toMatchObject({ fileId: fileB.toHexString(), fileName: 'car.png', label: 'Page 1' });
        expect(results[0].score).toBeGreaterThan(0);
    });

    it('never returns another agent’s chunks and honours fileIds', async () => {
        mockEmbed.query = [1, 0, 0];
        const all = await search(agentId.toHexString(), 'boiler 12-345-67', { topK: 10 });
        expect(all.every((r) => r.fileName !== 'secret.txt')).toBe(true);
        expect(all).toHaveLength(4);
        const onlyB = await search(agentId.toHexString(), 'boiler', { topK: 10, fileIds: [fileB.toHexString()] });
        expect(onlyB.map((r) => r.fileName)).toEqual(['car.png', 'car.png']);
    });

    it('caches vectors per agent until invalidateAgent', async () => {
        mockEmbed.query = [0, 1, 0];
        await search(agentId.toHexString(), 'zzz', { topK: 1 });
        await ChunkModel.create(chunk(agentId, fileA, 'new.txt', 'new chunk', [0, 1, 0]));
        expect((await search(agentId.toHexString(), 'zzz', { topK: 1 }))[0].text).toBe('Unrelated garden notes');
        invalidateAgent(agentId.toHexString());
        const after = await search(agentId.toHexString(), 'zzz', { topK: 2 });
        expect(after.map((r) => r.text).sort()).toEqual(['Unrelated garden notes', 'new chunk']);
    });
});
