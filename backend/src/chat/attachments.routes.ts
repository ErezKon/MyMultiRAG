import { Router, type Request, type RequestHandler } from 'express';
import { currentUser } from '../auth/auth.middleware';
import { config } from '../config';
import { assertChatAttachment } from '../files/file-types';
import { sendStoredFile } from '../files/send-file';
import * as storage from '../files/storage.service';
import { assertHasFiles, createUploadMiddleware, uploadedFiles } from '../files/upload.middleware';
import * as attachments from './attachments.service';
import { getOwnConversation } from './conversations.service';

/** The caller's conversation of the parent mount `/api/conversations/:id/attachments`. */
function ownConversation(req: Request) {
    const { id } = req.params as Record<string, string | undefined>;
    return getOwnConversation(currentUser(req).email, String(id ?? ''));
}

/** Runs before multer, so nothing is written for a foreign conversation or an agent chat. */
const requireOpenChat: RequestHandler = async (req, _res, next) => {
    attachments.assertOpenChat(await ownConversation(req));
    next();
};

/** `/api/conversations/:id/attachments/*` (A5). */
export function attachmentsRouter(): Router {
    const router = Router({ mergeParams: true });
    const upload = createUploadMiddleware({
        maxMb: config.CHAT_ATTACHMENT_MAX_MB,
        maxFiles: config.CHAT_ATTACHMENTS_MAX_FILES,
        assertName: assertChatAttachment,
    });

    router.post('/', requireOpenChat, upload, async (req, res) => {
        const staged = uploadedFiles(req);
        try {
            assertHasFiles(staged);
            // Loaded again: the conversation may have been deleted during the upload.
            const conversation = await ownConversation(req);
            res.status(201).json(await attachments.saveAttachments(currentUser(req).email, conversation, staged));
        } finally {
            await Promise.all(staged.map((f) => storage.removeTemp(f.path)));
        }
    });

    router.delete('/:attachmentId', async (req, res) => {
        const conversation = await ownConversation(req);
        await attachments.deletePendingAttachment(currentUser(req).email, conversation._id, req.params.attachmentId);
        res.status(204).end();
    });

    router.get('/:attachmentId/download', async (req, res) => {
        const conversation = await ownConversation(req);
        const file = await attachments.getAttachmentForDownload(currentUser(req).email, conversation._id, req.params.attachmentId);
        await sendStoredFile(res, file.path, file.originalName, file.ext);
    });

    return router;
}
