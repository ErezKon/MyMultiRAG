import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import contentDisposition from 'content-disposition';
import type { Response } from 'express';
import { AppError } from '../utils/errors';
import { contentTypeFor } from './file-types';

/**
 * Stream a stored file for display in the browser, under its original (possibly Hebrew) name.
 * @throws AppError 404 `FILE_MISSING` when the bytes are not on disk.
 */
export async function sendStoredFile(res: Response, filePath: string, originalName: string, ext: string): Promise<void> {
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile()) throw new AppError(404, 'FILE_MISSING', 'The stored file is missing on disk');
    res.setHeader('Content-Type', contentTypeFor(ext));
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', contentDisposition(originalName, { type: 'inline' }));
    res.setHeader('Cache-Control', 'private, no-cache');
    await pipeline(createReadStream(filePath), res);
}
