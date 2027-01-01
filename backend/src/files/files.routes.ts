import { Router, type Request, type RequestHandler } from 'express';
import { Types } from 'mongoose';
import * as agents from '../agents/agents.service';
import { currentUser } from '../auth/auth.middleware';
import { config } from '../config';
import { ingestQueue } from '../ingestion/queue';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { parseInput } from '../utils/validate';
import { downloadDriveFiles, DriveImportBody } from './drive.service';
import { assertSupported } from './file-types';
import { sendStoredFile } from './send-file';
import * as storage from './storage.service';
import { assertHasFiles, createUploadMiddleware, originalNameOf, uploadedFiles } from './upload.middleware';

const log = getLogger('[files]');

/** `:id` of the parent mount `/api/agents/:id/files` (merged params are not in the route's types). */
function agentIdParam(req: Request): string {
    return String((req.params as Record<string, string | undefined>).id ?? '');
}

/** Agent existence and ownership check that runs before multer, so nothing is written for an unknown or foreign agent. */
const loadAgent: RequestHandler = async (req, _res, next) => {
    await agents.getAgent(currentUser(req).email, agentIdParam(req));
    next();
};

/** `/api/agents/:id/files/*` (A5). */
export function filesRouter(): Router {
    const router = Router({ mergeParams: true });
    const upload = createUploadMiddleware({ maxMb: config.MAX_UPLOAD_MB, maxFiles: config.MAX_FILES_PER_UPLOAD, assertName: assertSupported });

    router.post('/', loadAgent, upload, async (req, res) => {
        const staged = uploadedFiles(req);
        const agentId = new Types.ObjectId(agentIdParam(req));
        const agentKey = agentId.toHexString();
        const moved: agents.NewFile[] = [];
        try {
            assertHasFiles(staged);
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
        const agent = saved.length > 0 ? await agents.addFiles(agentId, saved) : await agents.getAgent(currentUser(req).email, agentKey);
        if (!agent) {
            await Promise.all(saved.map((f) => storage.remove(agentKey, f._id.toHexString(), f.ext)));
            throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');
        }
        for (const f of saved) ingestQueue.enqueue(agentKey, f._id.toHexString());
        // 201 when something was added; 200 when every file failed (nothing created).
        res.status(saved.length > 0 ? 201 : 200).json({ agent, failed });
    });

    router.delete('/:fileId', async (req, res) => {
        await agents.removeFile(currentUser(req).email, agentIdParam(req), req.params.fileId);
        res.status(204).end();
    });

    router.post('/:fileId/reindex', async (req, res) => {
        const agent = await agents.markFilePending(currentUser(req).email, agentIdParam(req), req.params.fileId);
        ingestQueue.enqueue(agent.id as string, req.params.fileId);
        res.status(202).json(agent);
    });

    router.get('/:fileId/download', async (req, res) => {
        const { agent, file } = await agents.getAgentFile(currentUser(req).email, agentIdParam(req), req.params.fileId);
        const filePath = storage.pathFor(agent._id.toHexString(), file._id.toHexString(), file.ext);
        await sendStoredFile(res, filePath, file.originalName, file.ext);
    });

    return router;
}
