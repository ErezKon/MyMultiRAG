import fs from 'node:fs';
import path from 'node:path';
import { Types } from 'mongoose';
import { AgentModel } from '../src/db/models/agent.model';
import { ChunkModel } from '../src/db/models/chunk.model';
import { FileContentModel } from '../src/db/models/file-content.model';
import * as storage from '../src/files/storage.service';
import * as embeddings from '../src/ingestion/embeddings';
import { NO_TEXT_ERROR, processFile, transcribeSegments } from '../src/ingestion/ingest.service';
import * as ocr from '../src/ingestion/ocr';
import { IngestQueue, recoverPendingFiles } from '../src/ingestion/queue';
import * as vision from '../src/ingestion/vision';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

jest.mock('../src/ingestion/embeddings');
jest.mock('../src/ingestion/vision');
jest.mock('../src/ingestion/ocr');

const mockedEmbeddings = jest.mocked(embeddings);
const mockedVision = jest.mocked(vision);
const mockedOcr = jest.mocked(ocr);
const FIXTURES = path.join(__dirname, 'fixtures');

const fakeVector = (text: string) => Array.from({ length: 384 }, (_, i) => ((text.length + i) % 7) / 7);

beforeEach(() => {
    jest.clearAllMocks();
    mockedEmbeddings.embedPassages.mockImplementation(async (texts: string[]) => texts.map(fakeVector));
    mockedEmbeddings.embeddingModelId.mockReturnValue('test/e5');
    mockedVision.transcribeImage.mockResolvedValue(null);
    mockedOcr.ocrImage.mockResolvedValue('');
});

describe('transcribeSegments (vision → Tesseract → empty)', () => {
    const img = (index: number, text = '') => ({ index, label: `Page ${index + 1}`, text, needsOcr: true, imagePath: `/x/${index}.png`, imageMimeType: 'image/png' });

    it('uses vision when available', async () => {
        mockedVision.transcribeImage.mockResolvedValue('תמלול Transcript');
        const r = await transcribeSegments([img(0)]);
        expect(r.segments).toEqual([{ index: 0, label: 'Page 1', text: 'תמלול Transcript' }]);
        expect([...r.methods]).toEqual(['vision']);
        expect(mockedOcr.ocrImage).not.toHaveBeenCalled();
    });

    it('falls back to Tesseract when vision is disabled (null) or throws, and to empty text when OCR throws', async () => {
        mockedVision.transcribeImage.mockRejectedValueOnce(new Error('401')).mockResolvedValue(null);
        mockedOcr.ocrImage.mockResolvedValueOnce('ocr text').mockRejectedValueOnce(new Error('tesseract failed'));
        const r = await transcribeSegments([img(0), img(1, 'tiny')]);
        expect(r.segments.map((s) => s.text)).toEqual(['ocr text', 'tiny']); // keeps the sparse text layer
        expect([...r.methods].sort()).toEqual(['ocr', 'text']);
    });

    it('stops after OCR_MAX_PAGES and reports a warning', async () => {
        const { config } = await import('../src/config');
        const original = config.OCR_MAX_PAGES;
        (config as { OCR_MAX_PAGES: number }).OCR_MAX_PAGES = 2;
        try {
            mockedOcr.ocrImage.mockResolvedValue('page text');
            const parsed = [img(0), img(1), img(2), { index: 3, label: 'Page 4', text: '', needsOcr: true }];
            const r = await transcribeSegments(parsed);
            expect(mockedOcr.ocrImage).toHaveBeenCalledTimes(2);
            expect(r.segments.map((s) => s.text)).toEqual(['page text', 'page text', '', '']);
            expect(r.warning).toBe('Warning: OCR stopped after 2 pages; 2 scanned page(s) were not transcribed');
        } finally {
            (config as { OCR_MAX_PAGES: number }).OCR_MAX_PAGES = original;
        }
    });
});

describeWithMongo('processFile (DB)', () => {
    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);

    /** Create an agent holding one stored file copied from `content` (fixture name or Buffer). */
    async function agentWithFile(name: string, content: string | Buffer, status = 'pending') {
        const fileId = new Types.ObjectId();
        const ext = path.extname(name).toLowerCase();
        const agent = await AgentModel.create({
            ownerEmail: 'allowed@example.com',
            name: `agent-${fileId.toHexString()}`,
            files: [{ _id: fileId, originalName: name, ext, mimeType: 'x/y', size: 1, source: 'upload', status }],
        });
        const data = typeof content === 'string' ? fs.readFileSync(path.join(FIXTURES, content)) : content;
        await storage.saveBuffer(agent.id, fileId.toHexString(), ext, data);
        return { agentId: agent.id as string, fileId: fileId.toHexString() };
    }

    const fileOf = async (agentId: string) => (await AgentModel.findById(agentId).lean())!.files[0];

    it('happy path: Markdown → ready, filecontents + embedded chunks stored', async () => {
        const { agentId, fileId } = await agentWithFile('הערות.md', 'notes.md');
        expect(await processFile(agentId, fileId)).toBe('ready');

        const file = await fileOf(agentId);
        expect(file).toMatchObject({ status: 'ready', segmentCount: 1, extraction: 'text' });
        expect(file.error).toBeUndefined();
        expect(file.charCount).toBeGreaterThan(50);

        const content = await FileContentModel.findOne({ fileId }).lean();
        expect(content!.segments).toHaveLength(1);
        expect(content!.segments[0].text).toContain('הערות רכב');

        const chunks = await ChunkModel.find({ fileId }).sort({ index: 1 }).lean();
        expect(chunks.length).toBeGreaterThan(0);
        expect(chunks[0]).toMatchObject({ fileName: 'הערות.md', segmentLabel: 'Document', index: 0, embeddingModel: 'test/e5' });
        expect(chunks[0].agentId.toHexString()).toBe(agentId);
        expect(chunks[0].embedding).toHaveLength(384);
        expect(mockedEmbeddings.embedPassages).toHaveBeenCalledWith(chunks.map((c) => c.text));
    });

    it('spreadsheet → one segment per sheet, header repeated in chunks', async () => {
        const { agentId, fileId } = await agentWithFile('budget.xlsx', 'two-sheets.xlsx');
        expect(await processFile(agentId, fileId)).toBe('ready');
        expect(await fileOf(agentId)).toMatchObject({ segmentCount: 2, extraction: 'text' });
        const chunks = await ChunkModel.find({ fileId }).sort({ index: 1 }).lean();
        expect(chunks.map((c) => c.segmentLabel)).toEqual(['Sheet: Expenses', 'Sheet: Income']);
        expect(chunks[0].text.split('\n')[1]).toBe('תאריך,תיאור,סכום');
    });

    it('image → vision transcription, extraction "vision"; Tesseract fallback → "ocr"', async () => {
        mockedVision.transcribeImage.mockResolvedValue('Car insurance policy / פוליסת ביטוח רכב');
        const a = await agentWithFile('scan.png', 'hebrew-english.png');
        expect(await processFile(a.agentId, a.fileId)).toBe('ready');
        expect(await fileOf(a.agentId)).toMatchObject({ extraction: 'vision', segmentCount: 1 });
        expect(mockedVision.transcribeImage).toHaveBeenCalledWith(expect.stringMatching(/\.png$/), 'image/png');

        mockedVision.transcribeImage.mockRejectedValue(new Error('quota'));
        mockedOcr.ocrImage.mockResolvedValue('OCR text');
        const b = await agentWithFile('scan2.png', 'hebrew-english.png');
        expect(await processFile(b.agentId, b.fileId)).toBe('ready');
        expect(await fileOf(b.agentId)).toMatchObject({ extraction: 'ocr' });
    });

    it('reindex replaces the previous chunks instead of adding to them', async () => {
        const { agentId, fileId } = await agentWithFile('notes.md', 'notes.md');
        await processFile(agentId, fileId);
        const first = await ChunkModel.countDocuments({ fileId });
        await processFile(agentId, fileId);
        expect(await ChunkModel.countDocuments({ fileId })).toBe(first);
        expect(await FileContentModel.countDocuments({ fileId })).toBe(1);
    });

    it('failure path: no extractable text → error "No text could be extracted", nothing stored', async () => {
        const { agentId, fileId } = await agentWithFile('empty.txt', Buffer.from('  \n\n  '));
        expect(await processFile(agentId, fileId)).toBe('error');
        expect(await fileOf(agentId)).toMatchObject({ status: 'error', error: NO_TEXT_ERROR, segmentCount: 0, charCount: 0, extraction: null });
        expect(await ChunkModel.countDocuments({ fileId })).toBe(0);
        expect(await FileContentModel.countDocuments({ fileId })).toBe(0);
    });

    it('failure path: an embedding error marks the file error and removes partial data', async () => {
        const { agentId, fileId } = await agentWithFile('notes.md', 'notes.md');
        await processFile(agentId, fileId); // earlier successful run left data behind
        mockedEmbeddings.embedPassages.mockRejectedValue(new Error('model load failed\nstack...'));
        expect(await processFile(agentId, fileId)).toBe('error');
        expect(await fileOf(agentId)).toMatchObject({ status: 'error', error: 'model load failed' });
        expect(await ChunkModel.countDocuments({ fileId })).toBe(0);
        expect(await FileContentModel.countDocuments({ fileId })).toBe(0);
    });

    it('failure path: missing bytes on disk → error with a short message', async () => {
        const { agentId, fileId } = await agentWithFile('gone.md', 'notes.md');
        await storage.remove(agentId, fileId, '.md');
        expect(await processFile(agentId, fileId)).toBe('error');
        const file = await fileOf(agentId);
        expect(file.status).toBe('error');
        expect(file.error).toMatch(/ENOENT/);
    });

    it('skips a file or agent that no longer exists', async () => {
        expect(await processFile(new Types.ObjectId().toHexString(), new Types.ObjectId().toHexString())).toBe('skipped');
    });

    it('does not leave chunks behind for a file deleted while it was being processed', async () => {
        const { agentId, fileId } = await agentWithFile('notes.md', 'notes.md');
        mockedEmbeddings.embedPassages.mockImplementation(async (texts: string[]) => {
            await AgentModel.updateOne({ _id: agentId }, { $pull: { files: { _id: new Types.ObjectId(fileId) } } });
            return texts.map(fakeVector);
        });
        expect(await processFile(agentId, fileId)).toBe('skipped');
        expect(await ChunkModel.countDocuments({ fileId })).toBe(0);
        expect(await FileContentModel.countDocuments({ fileId })).toBe(0);
    });

    it('recoverPendingFiles re-enqueues pending and processing files only', async () => {
        await AgentModel.deleteMany({});
        const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
        const agent = await AgentModel.create({
            ownerEmail: 'allowed@example.com',
            name: 'recovery',
            files: ids.map((_id, i) => ({ _id, originalName: `f${i}.md`, ext: '.md', mimeType: 'text/markdown', size: 1, source: 'upload', status: ['pending', 'processing', 'ready'][i] })),
        });
        const seen: string[] = [];
        const queue = new IngestQueue(async (a, f) => {
            seen.push(`${a}:${f}`);
        });
        expect(await recoverPendingFiles(queue)).toBe(2);
        await queue.onIdle();
        expect(seen).toEqual([`${agent.id}:${ids[0].toHexString()}`, `${agent.id}:${ids[1].toHexString()}`]);
    });
});
