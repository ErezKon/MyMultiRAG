import type { AgentFile, FileStatus } from '../../core/models';
import { extensionOf, fileIcon, formatBytes, hasActiveFiles, inBatches, statusSummary, validateFiles } from './agent-files.util';

const CONFIG = { acceptedExtensions: ['.pdf', '.docx', '.txt', '.png'], maxUploadMb: 1 };

function withStatus(...statuses: FileStatus[]): AgentFile[] {
    return statuses.map((status, i) => ({ _id: `f${i}`, status }) as AgentFile);
}

describe('agent file helpers', () => {
    it('statusSummary counts in a fixed order', () => {
        expect(statusSummary(withStatus('ready', 'processing', 'ready', 'ready'))).toBe('3 ready · 1 processing');
        expect(statusSummary(withStatus('error', 'pending', 'ready'))).toBe('1 ready · 1 pending · 1 error');
        expect(statusSummary([])).toBe('No files');
    });

    it('hasActiveFiles is true only for pending/processing', () => {
        expect(hasActiveFiles({ files: withStatus('ready', 'pending') })).toBe(true);
        expect(hasActiveFiles({ files: withStatus('processing') })).toBe(true);
        expect(hasActiveFiles({ files: withStatus('ready', 'error') })).toBe(false);
        expect(hasActiveFiles(null)).toBe(false);
    });

    it('validateFiles checks extension (case-insensitive), emptiness and size', () => {
        const ok = new File(['x'], 'חוזה.PDF');
        const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.pdf');
        const empty = new File([], 'empty.txt');
        const exe = new File(['x'], 'run.exe');
        const noExt = new File(['x'], 'README');
        const result = validateFiles([ok, big, empty, exe, noExt], CONFIG);
        expect(result.accepted).toEqual([ok]);
        expect(result.rejected.map((r) => r.name)).toEqual(['big.pdf', 'empty.txt', 'run.exe', 'README']);
        expect(result.rejected[0].reason).toBe('Larger than 1 MB');
        expect(result.rejected[1].reason).toBe('The file is empty');
        expect(result.rejected[2].reason).toContain('Unsupported type. Accepted: .pdf .docx .txt .png');
    });

    it('extensionOf ignores dot-files and lower-cases', () => {
        expect(extensionOf('a.B.XLSX')).toBe('.xlsx');
        expect(extensionOf('.env')).toBe('');
        expect(extensionOf('noext')).toBe('');
    });

    it('inBatches splits into groups', () => {
        expect(inBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
        expect(inBatches([], 3)).toEqual([]);
        expect(inBatches([1, 2], 0)).toEqual([[1], [2]]);
    });

    it('formatBytes and fileIcon', () => {
        expect(formatBytes(12)).toBe('12 B');
        expect(formatBytes(1536)).toBe('1.5 KB');
        expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
        expect(fileIcon('.pdf')).toBe('picture_as_pdf');
        expect(fileIcon('.csv')).toBe('table_chart');
        expect(fileIcon('.jpeg')).toBe('image');
        expect(fileIcon('.md')).toBe('article');
    });
});
