import fs from 'node:fs';
import { downloadDriveFiles, type DriveFileRef } from '../src/files/drive.service';
import * as storage from '../src/files/storage.service';

const AGENT = '64b7f0c2a1b2c3d4e5f60718';
const TOKEN = 'ya29.secret-access-token';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x10, 0x80]);
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

let fetchMock: jest.SpyInstance;

beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
});

const calledUrl = (i = 0) => String(fetchMock.mock.calls[i][0]);
const calledHeaders = (i = 0) => (fetchMock.mock.calls[i][1] as RequestInit).headers as Record<string, string>;

describe('drive.service downloadDriveFiles', () => {
    it('downloads a binary file with alt=media and the bearer token, byte for byte', async () => {
        fetchMock.mockResolvedValue(new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }));
        const ref: DriveFileRef = { id: 'abc_123-XYZ', name: 'קבלה.png', mimeType: 'image/png' };

        const { saved, failed } = await downloadDriveFiles(AGENT, TOKEN, [ref]);

        expect(failed).toEqual([]);
        expect(calledUrl()).toBe('https://www.googleapis.com/drive/v3/files/abc_123-XYZ?alt=media&supportsAllDrives=true');
        expect(calledHeaders()).toEqual({ Authorization: `Bearer ${TOKEN}` });
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ originalName: 'קבלה.png', ext: '.png', mimeType: 'image/png', size: PNG.length, source: 'gdrive', driveFileId: 'abc_123-XYZ' });
        const onDisk = fs.readFileSync(storage.pathFor(AGENT, saved[0]._id.toHexString(), '.png'));
        expect(onDisk.equals(PNG)).toBe(true);
    });

    it('exports Google-native Docs to .docx and appends the extension to the name', async () => {
        fetchMock.mockResolvedValue(new Response('PK-docx-bytes', { status: 200 }));
        const { saved, failed } = await downloadDriveFiles(AGENT, TOKEN, [
            { id: 'doc1', name: 'מסמך ביטוח', mimeType: 'application/vnd.google-apps.document' },
        ]);
        expect(failed).toEqual([]);
        expect(calledUrl()).toBe(
            `https://www.googleapis.com/drive/v3/files/doc1/export?mimeType=${encodeURIComponent(DOCX_MIME)}`,
        );
        expect(saved[0]).toMatchObject({ originalName: 'מסמך ביטוח.docx', ext: '.docx', mimeType: DOCX_MIME });
    });

    it('exports Sheets to .xlsx and Slides to .pdf', async () => {
        fetchMock.mockImplementation(async () => new Response('x', { status: 200 }));
        const { saved } = await downloadDriveFiles(AGENT, TOKEN, [
            { id: 's1', name: 'Budget', mimeType: 'application/vnd.google-apps.spreadsheet' },
            { id: 'p1', name: 'Deck.pdf', mimeType: 'application/vnd.google-apps.presentation' },
        ]);
        expect(saved.map((f) => f.originalName)).toEqual(['Budget.xlsx', 'Deck.pdf']);
        expect(calledUrl(1)).toContain('/p1/export?mimeType=application%2Fpdf');
    });

    it('collects HTTP 403 from Drive as a per-file failure and continues with the rest', async () => {
        fetchMock
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ error: { code: 403, message: 'The user does not have sufficient permissions for this file.' } }), {
                    status: 403,
                    headers: { 'content-type': 'application/json' },
                }),
            )
            .mockResolvedValueOnce(new Response('hello', { status: 200 }));
        const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const warnLog = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        const { saved, failed } = await downloadDriveFiles(AGENT, TOKEN, [
            { id: 'denied', name: 'secret.pdf', mimeType: 'application/pdf' },
            { id: 'fine', name: 'notes.txt', mimeType: 'text/plain' },
        ]);

        expect(failed).toEqual([
            { name: 'secret.pdf', reason: 'Google Drive returned HTTP 403: The user does not have sufficient permissions for this file.' },
        ]);
        expect(saved.map((f) => f.originalName)).toEqual(['notes.txt']);
        const logged = [...errorLog.mock.calls, ...warnLog.mock.calls].flat().join('\n');
        expect(logged).not.toContain(TOKEN);
    });

    it('rejects unsupported types without calling Drive', async () => {
        const { saved, failed } = await downloadDriveFiles(AGENT, TOKEN, [
            { id: 'f1', name: 'Folder', mimeType: 'application/vnd.google-apps.folder' },
            { id: 'f2', name: 'old.doc', mimeType: 'application/msword' },
        ]);
        expect(saved).toEqual([]);
        expect(failed.map((f) => f.name)).toEqual(['Folder', 'old.doc']);
        expect(failed[0].reason).toMatch(/cannot be imported/);
        expect(failed[1].reason).toMatch(/Unsupported file type/);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('enforces the size limit while streaming (no Content-Length) and leaves no partial file', async () => {
        const chunks = [new Uint8Array(600), new Uint8Array(600)];
        const body = new ReadableStream<Uint8Array>({
            pull(ctrl) {
                const next = chunks.shift();
                if (next) ctrl.enqueue(next);
                else ctrl.close();
            },
        });
        fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
        const dirBefore = fs.existsSync(storage.agentDir(AGENT)) ? fs.readdirSync(storage.agentDir(AGENT)).length : 0;

        const { saved, failed } = await downloadDriveFiles(AGENT, TOKEN, [{ id: 'big', name: 'big.pdf', mimeType: 'application/pdf' }], 1000);

        expect(saved).toEqual([]);
        expect(failed).toEqual([{ name: 'big.pdf', reason: expect.stringMatching(/^File exceeds the .* MB limit$/) }]);
        expect(fs.readdirSync(storage.agentDir(AGENT))).toHaveLength(dirBefore);
    });

    it('refuses early when Content-Length is already above the limit', async () => {
        fetchMock.mockResolvedValue(new Response('x'.repeat(10), { status: 200, headers: { 'content-length': String(5 * 1024 * 1024) } }));
        const { failed } = await downloadDriveFiles(AGENT, TOKEN, [{ id: 'big2', name: 'b.pdf', mimeType: 'application/pdf' }]);
        expect(failed[0].reason).toMatch(/exceeds the 1 MB limit/);
    });

    it('reports network errors without leaking details', async () => {
        fetchMock.mockRejectedValue(new TypeError('fetch failed'));
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { failed } = await downloadDriveFiles(AGENT, TOKEN, [{ id: 'x', name: 'x.txt', mimeType: 'text/plain' }]);
        expect(failed).toEqual([{ name: 'x.txt', reason: 'Download failed' }]);
    });
});
