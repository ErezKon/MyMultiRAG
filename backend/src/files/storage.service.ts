import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config';
import { AppError } from '../utils/errors';

/**
 * On-disk storage of original files: `<UPLOAD_DIR>/<agentId>/<fileId><ext>` (A7).
 * Only ids and allow-listed extensions ever become path segments, and every resolved path is
 * checked to lie strictly inside `UPLOAD_DIR`.
 */

const SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EXT_RE = /^\.[a-z0-9]{1,10}$/;

/** Thrown when a stored file grows beyond the allowed size while streaming. */
export class FileTooLargeError extends AppError {
    constructor(maxBytes: number) {
        super(413, 'FILE_TOO_LARGE', `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit`);
    }
}

function uploadRoot(): string {
    return path.resolve(config.UPLOAD_DIR);
}

function pathError(): AppError {
    return new AppError(400, 'INVALID_PATH', 'Invalid storage path');
}

/** Resolve `parts` under `UPLOAD_DIR`; rejects anything that is not strictly inside it. */
function resolveInside(...parts: string[]): string {
    const root = uploadRoot();
    const resolved = path.resolve(root, ...parts);
    if (!resolved.startsWith(root + path.sep)) throw pathError();
    return resolved;
}

function checkSegment(value: string): string {
    if (!SEGMENT_RE.test(value)) throw pathError();
    return value;
}

/** Directory of one agent's files. */
export function agentDir(agentId: string): string {
    return resolveInside(checkSegment(agentId));
}

/**
 * Absolute path of a stored file.
 * @throws AppError 400 `INVALID_PATH` for anything that could escape `UPLOAD_DIR`.
 */
export function pathFor(agentId: string, fileId: string, ext: string): string {
    if (!EXT_RE.test(ext)) throw pathError();
    return resolveInside(checkSegment(agentId), checkSegment(fileId) + ext);
}

/** `UPLOAD_DIR/.tmp` — multer's staging directory (same filesystem, so a rename moves a file). */
export async function tempDir(): Promise<string> {
    const dir = resolveInside('.tmp');
    await fs.mkdir(dir, { recursive: true });
    return dir;
}

async function ensureAgentDir(agentId: string): Promise<void> {
    await fs.mkdir(agentDir(agentId), { recursive: true });
}

/** Write a buffer as `<agentId>/<fileId><ext>`; returns the absolute path. */
export async function saveBuffer(agentId: string, fileId: string, ext: string, data: Buffer): Promise<string> {
    const target = pathFor(agentId, fileId, ext);
    await ensureAgentDir(agentId);
    await fs.writeFile(target, data);
    return target;
}

/**
 * Stream into `<agentId>/<fileId><ext>`, aborting with {@link FileTooLargeError} once more than
 * `maxBytes` arrive. A partial file is removed on any failure.
 * @returns the number of bytes written.
 */
export async function saveStream(
    agentId: string,
    fileId: string,
    ext: string,
    source: Readable,
    maxBytes = config.MAX_UPLOAD_MB * 1024 * 1024,
): Promise<number> {
    const target = pathFor(agentId, fileId, ext);
    await ensureAgentDir(agentId);
    let size = 0;
    const limiter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
            size += chunk.length;
            if (size > maxBytes) cb(new FileTooLargeError(maxBytes));
            else cb(null, chunk);
        },
    });
    try {
        await pipeline(source, limiter, createWriteStream(target));
        return size;
    } catch (err) {
        await fs.rm(target, { force: true });
        throw err;
    }
}

/** Move a staged file (e.g. from multer's temp dir) to its final location. */
export async function moveIn(tempPath: string, agentId: string, fileId: string, ext: string): Promise<string> {
    const target = pathFor(agentId, fileId, ext);
    await ensureAgentDir(agentId);
    await fs.rename(tempPath, target);
    return target;
}

/** Delete one stored file (no error if it is already gone). */
export async function remove(agentId: string, fileId: string, ext: string): Promise<void> {
    await fs.rm(pathFor(agentId, fileId, ext), { force: true });
}

/** Delete an agent's whole upload directory (no error if it does not exist). */
export async function removeAgentDir(agentId: string): Promise<void> {
    await fs.rm(agentDir(agentId), { recursive: true, force: true });
}

/** Delete a temp file outside the id-based layout (multer staging); never throws. */
export async function removeTemp(tempPath: string): Promise<void> {
    const root = uploadRoot();
    const resolved = path.resolve(tempPath);
    if (!resolved.startsWith(root + path.sep)) return;
    await fs.rm(resolved, { force: true }).catch(() => undefined);
}
