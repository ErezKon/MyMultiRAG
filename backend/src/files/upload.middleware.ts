import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { AppError } from '../utils/errors';
import { cleanFileName, fixLatin1FileName } from './file-types';
import * as storage from './storage.service';

/** Multipart field that carries the files of every upload endpoint. */
const UPLOAD_FIELD = 'files';

export interface UploadOptions {
    /** Limit per file, in megabytes. */
    maxMb: number;
    /** Limit per request. */
    maxFiles: number;
    /** Throws when a file of this name is not accepted. */
    assertName: (fileName: string) => unknown;
}

/** Client file name, re-decoded from multer's latin1 (A7) and sanitised. */
export function originalNameOf(file: Express.Multer.File): string {
    return cleanFileName(fixLatin1FileName(file.originalname));
}

/** The files staged by {@link createUploadMiddleware}; the caller moves or deletes them. */
export function uploadedFiles(req: Request): Express.Multer.File[] {
    return Array.isArray(req.files) ? req.files : [];
}

/** @throws AppError 400 `NO_FILES` when the request carried no file. */
export function assertHasFiles(files: Express.Multer.File[]): void {
    if (files.length === 0) throw new AppError(400, 'NO_FILES', `Attach at least one file in the "${UPLOAD_FIELD}" field`);
}

function translateMulterError(err: unknown, { maxMb, maxFiles }: UploadOptions): unknown {
    if (!(err instanceof MulterError)) return err;
    switch (err.code) {
        case 'LIMIT_FILE_SIZE':
            return new AppError(413, 'FILE_TOO_LARGE', `File exceeds the ${maxMb} MB limit`);
        case 'LIMIT_FILE_COUNT':
            return new AppError(413, 'TOO_MANY_FILES', `At most ${maxFiles} files per upload`);
        case 'LIMIT_UNEXPECTED_FILE':
            return new AppError(400, 'UNEXPECTED_FIELD', `Files must be sent in the "${UPLOAD_FIELD}" field`);
        default:
            return new AppError(400, 'INVALID_UPLOAD', err.message);
    }
}

/**
 * Multer staged to disk under `UPLOAD_DIR/.tmp` with random names. The name is checked in
 * `fileFilter`, i.e. before a single byte is written.
 */
export function createUploadMiddleware(options: UploadOptions): RequestHandler {
    const { maxMb, maxFiles, assertName } = options;
    const upload = multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => {
                storage.tempDir().then((dir) => cb(null, dir), (err: Error) => cb(err, ''));
            },
            filename: (_req, _file, cb) => cb(null, randomUUID()),
        }),
        limits: {
            fileSize: maxMb * 1024 * 1024,
            files: maxFiles,
            fields: 20,
            parts: maxFiles + 20,
        },
        fileFilter: (_req, file, cb) => {
            try {
                assertName(originalNameOf(file));
                cb(null, true);
            } catch (err) {
                cb(err as Error);
            }
        },
    }).array(UPLOAD_FIELD);

    return (req, res, next) => {
        upload(req, res, (err?: unknown) => next(err ? translateMulterError(err, options) : undefined));
    };
}
