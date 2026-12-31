import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import contentDisposition from 'content-disposition';
import { Router, type Request, type RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { Types } from 'mongoose';
import * as agents from '../agents/agents.service';
import { config } from '../config';
import { ingestQueue } from '../ingestion/queue';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { parseInput } from '../utils/validate';
import { downloadDriveFiles, DriveImportBody } from './drive.service';
import { assertSupported, cleanFileName, contentTypeFor, fixLatin1FileName } from './file-types';
import * as storage from './storage.service';

const log = getLogger('[files]');

const UPLOAD_FIELD = 'files';

/** Client file name, re-decoded from multer's latin1 (A7) and sanitised. */
function originalNameOf(file: Express.Multer.File): string {
    return cleanFileName(fixLatin1FileName(file.originalname));
}

function translateMulterError(err: unknown): unknown {
    if (!(err instanceof MulterError)) return err;
    switch (err.code) {
        case 'LIMIT_FILE_SIZE':
            return new AppError(413, 'FILE_TOO_LARGE', `File exceeds the ${config.MAX_UPLOAD_MB} MB limit`);
        case 'LIMIT_FILE_COUNT':
            return new AppError(413, 'TOO_MANY_FILES', `At most ${config.MAX_FILES_PER_UPLOAD} files per upload`);
        case 'LIMIT_UNEXPECTED_FILE':
            return new AppError(400, 'UNEXPECTED_FIELD', `Files must be sent in the "${UPLOAD_FIELD}" field`);
        default:
            return new AppError(400, 'INVALID_UPLOAD', err.message);
    }
}

/**
 * Multer staged to disk under `UPLOAD_DIR/.tmp` with random names. The extension is checked in
 * `fileFilter`, i.e. before a single byte is written.
 */
function uploadMiddleware(): RequestHandler {
    const upload = multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => {
                storage.tempDir().then((dir) => cb(null, dir), (err: Error) => cb(err, ''));
            },
            filename: (_req, _file, cb) => cb(null, randomUUID()),
        }),
        limits: {
            fileSize: config.MAX_UPLOAD_MB * 1024 * 1024,
            files: config.MAX_FILES_PER_UPLOAD,
            fields: 20,
            parts: config.MAX_FILES_PER_UPLOAD + 20,
        },
        fileFilter: (_req, file, cb) => {
            try {
                assertSupported(originalNameOf(file));
                cb(null, true);
            } catch (err) {
                cb(err as Error);
            }
        },
    }).array(UPLOAD_FIELD);

    return (req, res, next) => {
        upload(req, res, (err?: unknown) => next(err ? translateMulterError(err) : undefined));
    };
}

/** `:id` of the parent mount `/api/agents/:id/files` (merged params are not in the route's types). */
function agentIdParam(req: Request): string {
    return String((req.params as Record<string, string | undefined>).id ?? '');
}

function uploadedFiles(req: Request): Express.Multer.File[] {
    return Array.isArray(req.files) ? req.files : [];
}

/** Agent existence check that runs before multer, so nothing is written for an unknown agent. */
const loadAgent: RequestHandler = async (req, _res, next) => {
    await agents.getAgent(agentIdParam(req));
    next();
};

/** `/api/agents/:id/files/*` (A5). */
export function filesRouter(): Router {
    const router = Router({ mergeParams: true });

    router.post('/', loadAgent, uploadMiddleware(), async (req, res) => {
        const staged = uploadedFiles(req);
        const agentId = new Types.ObjectId(agentIdParam(req));
        const agentKey = agentId.toHexString();
        const moved: agents.NewFile[] = [];
        try {
            if (staged.length === 0) {
                throw new AppError(400, 'NO_FILES', `Attach at least one file in the "${UPLOAD_FIELD}" field`);
            }
            for (const file of staged) {
                const originalName = originalNameOf(file);
                const { ext, mimeType } = assertSupported(originalName);
                if (file.mimetype && file.mimetype !== mimeType) {
                    log.debug(`"${originalName}": client sent ${file.mimetype}, storing ${mimeType}`);
                }
                const fileId = new Types.ObjectId();
                await storage.moveIn(file.path, agentKey, fileId.toHexString(), ext);
                moved.push({ _id: fileId, originalName, ext, mimeType, size: file.size, source: 'upload' });
            }
            const agent = await agents.addFiles(agentId, moved);
            if (!agent) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');
            for (const f of moved) ingestQueue.enqueue(agentKey, f._id.toHexString());
            log.info(`uploaded ${moved.length} file(s) to agent ${agentKey}`);
            res.status(201).json(agent);
        } catch (err) {
            await Promise.all(moved.map((f) => storage.remove(agentKey, f._id.toHexString(), f.ext)));
            throw err;
        } finally {
            await Promise.all(staged.map((f) => storage.removeTemp(f.path)));
        }
    });

    router.post('/drive', loadAgent, async (req, res) => {
        const { accessToken, files } = parseInput(DriveImportBody, req.body);
        const agentId = new Types.ObjectId(agentIdParam(req));
        const agentKey = agentId.toHexString();
        const { saved, failed } = await downloadDriveFiles(agentKey, accessToken, files);
        const agent = saved.length > 0 ? await agents.addFiles(agentId, saved) : await agents.getAgent(agentKey);
        if (!agent) {
            await Promise.all(saved.map((f) => storage.remove(agentKey, f._id.toHexString(), f.ext)));
            throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');
        }
        for (const f of saved) ingestQueue.enqueue(agentKey, f._id.toHexString());
        // 201 when something was added; 200 when every file failed (nothing created).
        res.status(saved.length > 0 ? 201 : 200).json({ agent, failed });
    });

    router.delete('/:fileId', async (req, res) => {
        await agents.removeFile(agentIdParam(req), req.params.fileId);
        res.status(204).end();
    });

    router.post('/:fileId/reindex', async (req, res) => {
        const agent = await agents.markFilePending(agentIdParam(req), req.params.fileId);
        ingestQueue.enqueue(agent.id as string, req.params.fileId);
        res.status(202).json(agent);
    });

    router.get('/:fileId/download', async (req, res) => {
        const { agent, file } = await agents.getAgentFile(agentIdParam(req), req.params.fileId);
        const filePath = storage.pathFor(agent._id.toHexString(), file._id.toHexString(), file.ext);
        const stat = await fs.stat(filePath).catch(() => null);
        if (!stat?.isFile()) throw new AppError(404, 'FILE_MISSING', 'The stored file is missing on disk');
        res.setHeader('Content-Type', contentTypeFor(file.ext));
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', contentDisposition(file.originalName, { type: 'inline' }));
        res.setHeader('Cache-Control', 'private, no-cache');
        await pipeline(createReadStream(filePath), res);
    });

    return router;
}
