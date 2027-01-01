import { Types } from 'mongoose';
import { AgentModel } from '../src/db/models/agent.model';
import { ChunkModel } from '../src/db/models/chunk.model';
import { FileContentModel } from '../src/db/models/file-content.model';
import * as retriever from '../src/rag/retriever';
import { SourceCollector } from '../src/rag/sources';
import { buildSystemPrompt } from '../src/rag/system-prompt';
import { buildTools, describeToolCall, describeToolResult, listDocuments, readDocument, searchDocuments } from '../src/rag/tools';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

jest.mock('../src/ingestion/embeddings', () => ({
    embedQuery: async () => [1, 0, 0],
    embeddingModelId: () => 'test-embedder',
}));

describe('tool summaries', () => {
    it('describes calls and results for the tool SSE event', () => {
        expect(describeToolCall('search_documents', { query: 'מספר פוליסה' })).toBe('Searching documents: מספר פוליסה');
        expect(describeToolCall('list_documents', {})).toBe('Listing documents');
        expect(describeToolCall('read_document', { file_id: 'abc' }, new Map([['abc', 'חוזה.pdf']]))).toBe('Reading חוזה.pdf');
        expect(describeToolResult('Found 3 passage(s) for "x":\n\n[1] …')).toBe('Found 3 passage(s) for "x":');
    });

    it('buildTools exposes the three tools with their names', () => {
        expect(buildTools('a'.repeat(24), new SourceCollector()).map((t) => t.name)).toEqual(['search_documents', 'list_documents', 'read_document']);
    });
});

describeWithMongo('RAG tools + system prompt (real MongoDB)', () => {
    let agentId: string;
    let pdfId: string;
    let pendingId: string;

    beforeAll(async () => {
        await connectTestDb();
        const pdf = new Types.ObjectId();
        const pending = new Types.ObjectId();
        pdfId = pdf.toHexString();
        pendingId = pending.toHexString();
        const agent = await AgentModel.create({
            ownerEmail: 'allowed@example.com',
            name: 'Car',
            systemPrompt: 'Car helper',
            files: [
                { _id: pdf, originalName: 'פוליסה.pdf', ext: '.pdf', mimeType: 'application/pdf', size: 1, source: 'upload', status: 'ready', segmentCount: 3, charCount: 45 },
                { _id: pending, originalName: 'scan.png', ext: '.png', mimeType: 'image/png', size: 1, source: 'upload', status: 'pending' },
            ],
        });
        agentId = agent.id;
        await FileContentModel.create({
            agentId: agent._id,
            fileId: pdf,
            segments: [
                { index: 0, label: 'Page 1', text: 'פוליסת ביטוח רכב' },
                { index: 1, label: 'Page 2', text: 'Policy AB-12345' },
                { index: 2, label: 'Page 3', text: 'valid until 2027' },
            ],
        });
        await ChunkModel.create({ agentId: agent._id, fileId: pdf, fileName: 'פוליסה.pdf', segmentLabel: 'Page 2', index: 0, text: 'Policy AB-12345', embedding: [1, 0, 0], embeddingModel: 'test-embedder' });
    });
    afterAll(disconnectTestDb);
    beforeEach(() => retriever.clearRetrieverCache());

    it('search_documents returns numbered passages and registers each with a stable n', async () => {
        const collector = new SourceCollector();
        const out = await searchDocuments(agentId, collector, { query: 'AB-12345' });
        expect(out).toBe('Found 1 passage(s) for "AB-12345":\n\n[1] פוליסה.pdf — Page 2\nPolicy AB-12345');
        expect(await searchDocuments(agentId, collector, { query: 'policy' })).toContain('[1] פוליסה.pdf — Page 2');
        expect(collector.all()).toEqual([
            { n: 1, fileId: pdfId, fileName: 'פוליסה.pdf', label: 'Page 2', snippet: 'Policy AB-12345', retrieved: true },
        ]);
    });

    it('search_documents returns short error strings instead of throwing', async () => {
        const c = new SourceCollector();
        expect(await searchDocuments(agentId, c, { query: '  ' })).toBe('Error: query must not be empty.');
        expect(await searchDocuments(agentId, c, { query: 'x', file_ids: ['../etc'] })).toMatch(/^Error: file_ids/);
        jest.spyOn(retriever, 'search').mockRejectedValueOnce(new Error('mongo down'));
        expect(await searchDocuments(agentId, c, { query: 'x' })).toBe('Error: search_documents failed. Try again or use another tool.');
    });

    it('list_documents lists id, name, type, segments and status', async () => {
        const out = await listDocuments(agentId);
        expect(out).toContain(`- id: ${pdfId} | name: פוליסה.pdf | type: pdf | segments: 3 | status: ready`);
        expect(out).toContain(`- id: ${pendingId} | name: scan.png | type: png | segments: 0 | status: pending`);
        expect(await listDocuments(new Types.ObjectId().toHexString())).toBe('This agent has no documents.');
    });

    it('read_document returns segments with sources, 0-based ranges', async () => {
        const c = new SourceCollector();
        const out = await readDocument(agentId, c, { file_id: pdfId, from_segment: 1, to_segment: 2 });
        expect(out).toBe('[1] פוליסה.pdf — Page 2\nPolicy AB-12345\n\n[2] פוליסה.pdf — Page 3\nvalid until 2027');
        expect(c.all().map((s) => s.label)).toEqual(['Page 2', 'Page 3']);
    });

    it('read_document caps output and says where to continue', async () => {
        const c = new SourceCollector();
        const out = await readDocument(agentId, c, { file_id: pdfId }, 40);
        expect(out).toContain('[1] פוליסה.pdf — Page 1\nפוליסת ביטוח רכב');
        expect(out).toContain('[2] פוליסה.pdf — Page 2\nPolicy AB-12345');
        expect(out).not.toContain('Page 3');
        expect(out).toMatch(/continue from segment 2\.\)$/);
        // A single segment larger than the cap is truncated, not skipped.
        expect(await readDocument(agentId, new SourceCollector(), { file_id: pdfId }, 5)).toContain('פוליס\n[segment truncated]');
    });

    it('read_document errors: bad id, unknown file, not ready, out of range', async () => {
        const c = new SourceCollector();
        expect(await readDocument(agentId, c, { file_id: 'nope' })).toMatch(/^Error: file_id/);
        expect(await readDocument(agentId, c, { file_id: new Types.ObjectId().toHexString() })).toBe('Error: no such document for this agent.');
        expect(await readDocument(agentId, c, { file_id: pendingId })).toBe('Error: "scan.png" is not ready (status: pending).');
        expect(await readDocument(agentId, c, { file_id: pdfId, from_segment: 7 })).toBe('Error: segment range out of bounds; "פוליסה.pdf" has segments 0–2.');
        expect(c.size).toBe(0);
    });

    it('buildSystemPrompt inlines the full text only within FULL_CONTEXT_MAX_CHARS', async () => {
        const agent = (await AgentModel.findById(agentId).lean())!;
        const small = new SourceCollector();
        const withText = await buildSystemPrompt(agent, small, 45);
        expect(withText).toContain('## Full document text');
        expect(withText).toContain('### [2] פוליסה.pdf — Page 2\nPolicy AB-12345');
        expect(small.size).toBe(3);

        const big = new SourceCollector();
        const without = await buildSystemPrompt(agent, big, 44);
        expect(without).not.toContain('## Full document text');
        expect(big.size).toBe(0);
    });
});
