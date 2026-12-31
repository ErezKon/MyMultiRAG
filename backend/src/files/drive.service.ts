import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Types } from 'mongoose';
import { z } from 'zod';
import type { NewFile } from '../agents/agents.service';
import { config } from '../config';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { cleanFileName, DRIVE_EXPORTS, fileTypeFor, GOOGLE_NATIVE_PREFIX } from './file-types';
import * as storage from './storage.service';

/**
 * Google Drive import: the browser picks files with the Google Picker (scope `drive.file`) and
 * hands us a short-lived access token plus the file ids. The token is used for these requests
 * only — it is never stored, logged or returned.
 */
const log = getLogger('[drive]');

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

/** Body of `POST /agents/:id/files/drive`. */
export const DriveImportBody = z.object({
    accessToken: z.string().min(1).max(4096),
    files: z
        .array(
            z.object({
                id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/, 'invalid Drive file id'),
                name: z.string().trim().min(1).max(1000),
                mimeType: z.string().trim().min(1).max(255),
            }),
        )
        .min(1, 'Select at least one file')
        .max(config.MAX_FILES_PER_UPLOAD, `At most ${config.MAX_FILES_PER_UPLOAD} files per import`),
});

export type DriveFileRef = z.infer<typeof DriveImportBody>['files'][number];

export interface DriveFailure {
    name: string;
    reason: string;
}

export interface DriveDownloadResult {
    saved: NewFile[];
    failed: DriveFailure[];
}

/** A per-file problem; collected into `failed` instead of aborting the whole import. */
class DriveFileError extends Error {}

interface Plan {
    url: string;
    name: string;
    ext: string;
    mimeType: string;
}

/** Decide download vs export, the stored name and the extension for one Drive file. */
function planFor(ref: DriveFileRef): Plan {
    const id = encodeURIComponent(ref.id);
    if (ref.mimeType.startsWith(GOOGLE_NATIVE_PREFIX)) {
        const target = DRIVE_EXPORTS[ref.mimeType];
        if (!target) throw new DriveFileError(`Google file type ${ref.mimeType} cannot be imported`);
        const base = cleanFileName(ref.name);
        const name = base.toLowerCase().endsWith(target.ext) ? base : `${base}${target.ext}`;
        return {
            url: `${DRIVE_API}/${id}/export?mimeType=${encodeURIComponent(target.mimeType)}`,
            name,
            ext: target.ext,
            mimeType: target.mimeType,
        };
    }
    const name = cleanFileName(ref.name);
    const info = fileTypeFor(name);
    if (!info) throw new DriveFileError(`Unsupported file type (accepted by extension only)`);
    return {
        url: `${DRIVE_API}/${id}?alt=media&supportsAllDrives=true`,
        name,
        ext: info.ext,
        mimeType: info.mimeTypes[0],
    };
}

/** Best-effort readable reason from a Drive error response (never includes the token). */
async function httpFailureReason(res: Response): Promise<string> {
    let detail = '';
    try {
        const body = (await res.json()) as { error?: { message?: string } };
        detail = body?.error?.message ?? '';
    } catch {
        // not JSON
    }
    const reason = `Google Drive returned HTTP ${res.status}`;
    return detail ? `${reason}: ${detail.slice(0, 300)}` : reason;
}

async function downloadOne(agentId: string, accessToken: string, ref: DriveFileRef, maxBytes: number): Promise<NewFile> {
    const plan = planFor(ref);
    const res = await fetch(plan.url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!res.ok) throw new DriveFileError(await httpFailureReason(res));
    if (!res.body) throw new DriveFileError('Google Drive returned an empty response');

    const declared = Number(res.headers.get('content-length') ?? NaN);
    if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body.cancel().catch(() => undefined);
        throw new storage.FileTooLargeError(maxBytes);
    }

    const fileId = new Types.ObjectId();
    const size = await storage.saveStream(
        agentId,
        fileId.toHexString(),
        plan.ext,
        Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
        maxBytes,
    );
    return {
        _id: fileId,
        originalName: plan.name,
        ext: plan.ext,
        mimeType: plan.mimeType,
        size,
        source: 'gdrive',
        driveFileId: ref.id,
    };
}

function failureReason(err: unknown): string {
    if (err instanceof DriveFileError || err instanceof AppError) return err.message;
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'Download timed out';
    return 'Download failed';
}

/**
 * Download (or export, for Google-native types) each Drive file into the agent's upload
 * directory, one at a time, enforcing `MAX_UPLOAD_MB` while streaming.
 * Failures are per file: they are collected in `failed` and never abort the other files.
 */
export async function downloadDriveFiles(
    agentId: string,
    accessToken: string,
    files: DriveFileRef[],
    maxBytes = config.MAX_UPLOAD_MB * 1024 * 1024,
): Promise<DriveDownloadResult> {
    const saved: NewFile[] = [];
    const failed: DriveFailure[] = [];
    for (const ref of files) {
        try {
            saved.push(await downloadOne(agentId, accessToken, ref, maxBytes));
        } catch (err) {
            const reason = failureReason(err);
            if (!(err instanceof DriveFileError || err instanceof AppError)) log.error(`drive file ${ref.id} failed`, err);
            log.warn(`drive import of ${ref.id} failed: ${reason}`);
            failed.push({ name: ref.name, reason });
        }
    }
    log.info(`drive import for agent ${agentId}: ${saved.length} saved, ${failed.length} failed`);
    return { saved, failed };
}
