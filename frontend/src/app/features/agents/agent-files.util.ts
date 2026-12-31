import type { Agent, AgentFile, FileStatus, PublicConfig } from '../../core/models';

/** A file the client refused, or the server could not import. */
export interface FileIssue {
    name: string;
    reason: string;
}

export interface FileValidation {
    accepted: File[];
    rejected: FileIssue[];
}

const SUMMARY_ORDER: readonly FileStatus[] = ['ready', 'processing', 'pending', 'error'];

/** True while the backend is still working on any file (drives polling). */
export function hasActiveFiles(agent: Pick<Agent, 'files'> | null | undefined): boolean {
    return !!agent?.files.some((f) => f.status === 'pending' || f.status === 'processing');
}

/** "3 ready · 1 processing"; "No files" for an empty agent. */
export function statusSummary(files: readonly AgentFile[]): string {
    if (files.length === 0) return 'No files';
    const counts = new Map<FileStatus, number>();
    for (const f of files) counts.set(f.status, (counts.get(f.status) ?? 0) + 1);
    return SUMMARY_ORDER.filter((s) => counts.has(s))
        .map((s) => `${counts.get(s)} ${s}`)
        .join(' · ');
}

/** Lower-case extension with the dot (`.pdf`), or `''`. */
export function extensionOf(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/**
 * Client-side check before uploading: the extension must be in `acceptedExtensions`, the file must
 * not be empty or larger than `maxUploadMb`. The server checks again; this only saves a round trip.
 */
export function validateFiles(
    files: readonly File[],
    config: Pick<PublicConfig, 'acceptedExtensions' | 'maxUploadMb'>,
): FileValidation {
    const accepted: File[] = [];
    const rejected: FileIssue[] = [];
    const maxBytes = config.maxUploadMb * 1024 * 1024;
    for (const file of files) {
        const ext = extensionOf(file.name);
        if (!config.acceptedExtensions.includes(ext)) {
            rejected.push({ name: file.name, reason: `Unsupported type. Accepted: ${config.acceptedExtensions.join(' ')}` });
        } else if (file.size === 0) {
            rejected.push({ name: file.name, reason: 'The file is empty' });
        } else if (file.size > maxBytes) {
            rejected.push({ name: file.name, reason: `Larger than ${config.maxUploadMb} MB` });
        } else {
            accepted.push(file);
        }
    }
    return { accepted, rejected };
}

/** Split into consecutive groups of at most `size` items. */
export function inBatches<T>(items: readonly T[], size: number): T[][] {
    const step = Math.max(1, Math.floor(size));
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += step) batches.push(items.slice(i, i + step));
    return batches;
}

/** "1.4 MB", "820 KB", "12 B". */
export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Material icon name for a file extension. */
export function fileIcon(ext: string): string {
    switch (ext) {
        case '.pdf':
            return 'picture_as_pdf';
        case '.docx':
            return 'description';
        case '.xlsx':
        case '.xls':
        case '.csv':
            return 'table_chart';
        case '.png':
        case '.jpg':
        case '.jpeg':
        case '.webp':
        case '.gif':
            return 'image';
        default:
            return 'article';
    }
}
