import fs from 'node:fs/promises';
import type { ContentBlock } from '@langchain/core/messages';
import { Types } from 'mongoose';
import { config } from '../config';
import { AttachmentModel, type Attachment } from '../db/models/attachment.model';
import type { Conversation } from '../db/models/conversation.model';
import type { MessageAttachment } from '../db/models/message.model';
import { assertChatAttachment, extensionOf } from '../files/file-types';
import * as storage from '../files/storage.service';
import { originalNameOf } from '../files/upload.middleware';
import { pdfPageCount } from '../ingestion/parsers/pdf.parser';
import type { ModelRecord, ProviderId } from '../llm/model-registry';
import { AppError } from '../utils/errors';
import { ExecError } from '../utils/exec';
import { getLogger } from '../utils/logger';
import { assertObjectId } from '../utils/object-id';

/**
 * Files attached to open chats. An attachment is uploaded first (`messageId: null`), then claimed by
 * the message it is sent with. The bytes are in `<UPLOAD_DIR>/chat-<conversationId>/<id><ext>`.
 */
const log = getLogger('[attachments]');

const PDF = 'application/pdf';

const storageKey = (conversationId: Types.ObjectId): string => `chat-${conversationId.toHexString()}`;

const toMessageAttachment = (a: Attachment): MessageAttachment => ({ _id: a._id, name: a.originalName, mimeType: a.mimeType, size: a.size });

/** @throws AppError 400 `OPEN_CHAT_ONLY` (naming `feature`) when the conversation belongs to an agent. */
export function assertOpenChat(conversation: { agentId?: unknown }, feature: 'Attachments are' | 'Web search is' = 'Attachments are'): void {
    if (conversation.agentId) throw new AppError(400, 'OPEN_CHAT_ONLY', `${feature} only available in an open chat`);
}

/**
 * Refuse a PDF that cannot be opened. Providers reject the whole request because of it, and since
 * files are sent again with every question, it would block the conversation for good.
 * @throws AppError 400 `UNREADABLE_PDF`
 */
async function assertReadablePdf(filePath: string, name: string): Promise<void> {
    try {
        if ((await pdfPageCount(filePath)) > 0) return;
    } catch (err) {
        if (err instanceof ExecError && /not installed/.test(err.message)) throw err; // our problem, not the file's
        log.info(`refused a PDF: ${(err as Error).message}`);
        if (err instanceof ExecError && /incorrect password/i.test(err.stderr)) {
            throw new AppError(400, 'UNREADABLE_PDF', `"${name}" is password-protected; remove the password and try again`);
        }
    }
    throw new AppError(400, 'UNREADABLE_PDF', `"${name}" is damaged or not a PDF`);
}

/** Store staged uploads as pending attachments of an open chat; all of them or none. */
export async function saveAttachments(
    email: string,
    conversation: Pick<Conversation, '_id' | 'agentId'>,
    staged: Express.Multer.File[],
): Promise<MessageAttachment[]> {
    assertOpenChat(conversation);
    await Promise.all(
        staged.map(async (file) => {
            const name = originalNameOf(file);
            if (assertChatAttachment(name).mimeType === PDF) await assertReadablePdf(file.path, name);
        }),
    );
    const key = storageKey(conversation._id);
    const moved: Array<Omit<Attachment, 'createdAt'>> = [];
    try {
        for (const file of staged) {
            const originalName = originalNameOf(file);
            const { ext, mimeType } = assertChatAttachment(originalName);
            const _id = new Types.ObjectId();
            await storage.moveIn(file.path, key, _id.toHexString(), ext);
            moved.push({ _id, conversationId: conversation._id, userEmail: email, originalName, ext, mimeType, size: file.size, messageId: null });
        }
        const saved = await AttachmentModel.insertMany(moved);
        log.info(`uploaded ${saved.length} attachment(s) to conversation ${conversation._id.toHexString()}`);
        return saved.map(toMessageAttachment);
    } catch (err) {
        await AttachmentModel.deleteMany({ _id: { $in: moved.map((a) => a._id) } }).catch(() => undefined);
        await Promise.all(moved.map((a) => storage.remove(key, a._id.toHexString(), a.ext)));
        throw err;
    }
}

const ownAttachment = (email: string, conversationId: Types.ObjectId, attachmentId: string) => ({
    _id: assertObjectId(attachmentId, 'attachment id'),
    conversationId,
    userEmail: email,
});

const notFound = () => new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');

/**
 * Delete an attachment that was not sent yet.
 * @throws AppError 404 `ATTACHMENT_NOT_FOUND`, 400 `INVALID_ATTACHMENT` when it belongs to a message
 */
export async function deletePendingAttachment(email: string, conversationId: Types.ObjectId, attachmentId: string): Promise<void> {
    const filter = ownAttachment(email, conversationId, attachmentId);
    const deleted = await AttachmentModel.findOneAndDelete({ ...filter, messageId: null }).lean();
    if (!deleted) {
        if (await AttachmentModel.exists(filter)) throw new AppError(400, 'INVALID_ATTACHMENT', 'The attachment was already sent with a message');
        throw notFound();
    }
    await storage.remove(storageKey(conversationId), deleted._id.toHexString(), deleted.ext);
}

/** Whether the model takes files of this type as input. */
function modelAccepts(record: Pick<ModelRecord, 'input'>, mimeType: string): boolean {
    return mimeType === PDF ? record.input.pdf : record.input.image;
}

/**
 * Bind pending attachments to the message about to be sent. Nothing changes when it throws.
 * @returns the attachments in the order of `ids`
 * @throws AppError 400 `INVALID_ATTACHMENT` unless every id is a pending attachment of this
 * conversation, 400 `ATTACHMENT_NOT_SUPPORTED` when the model does not take one of the file types
 */
export async function claimAttachments(
    email: string,
    conversationId: Types.ObjectId,
    ids: string[],
    messageId: Types.ObjectId,
    record: Pick<ModelRecord, 'input' | 'label'>,
): Promise<MessageAttachment[]> {
    const invalid = () => new AppError(400, 'INVALID_ATTACHMENT', 'An attachment does not exist or was already sent');
    const wanted = [...new Set(ids.map((id) => id.toLowerCase()))];
    if (wanted.length === 0) return [];
    const pending = { _id: { $in: wanted }, conversationId, userEmail: email, messageId: null };
    const byId = new Map((await AttachmentModel.find(pending).lean()).map((a) => [a._id.toHexString(), a]));
    const attachments = wanted.map((id) => {
        const found = byId.get(id);
        if (!found) throw invalid();
        return found;
    });
    const refused = attachments.find((a) => !modelAccepts(record, a.mimeType));
    if (refused) {
        throw new AppError(400, 'ATTACHMENT_NOT_SUPPORTED', `${record.label} does not accept ${refused.ext} files ("${refused.originalName}"); choose another model`);
    }
    const { modifiedCount } = await AttachmentModel.updateMany(pending, { $set: { messageId } });
    if (modifiedCount !== wanted.length) {
        // One was deleted since the lookup: give the others back.
        await AttachmentModel.updateMany({ conversationId, messageId }, { $set: { messageId: null } });
        throw invalid();
    }
    return attachments.map(toMessageAttachment);
}

/** Path, name and extension of one attachment, for download. @throws AppError 404 `ATTACHMENT_NOT_FOUND` */
export async function getAttachmentForDownload(email: string, conversationId: Types.ObjectId, attachmentId: string) {
    const attachment = await AttachmentModel.findOne(ownAttachment(email, conversationId, attachmentId)).lean();
    if (!attachment) throw notFound();
    const { originalName, ext } = attachment;
    return { path: storage.pathFor(storageKey(conversationId), attachment._id.toHexString(), ext), originalName, ext };
}

/** Delete every attachment of a conversation, documents and files. */
export async function removeConversationAttachments(conversationId: Types.ObjectId): Promise<void> {
    await AttachmentModel.deleteMany({ conversationId });
    await storage.removeAgentDir(storageKey(conversationId));
}

/** Attachment bytes that may still be sent; shared by the messages of one request. */
export interface ByteBudget {
    remaining: number;
}

/** The budget for re-sending the attachments of earlier messages. */
export const historyBudget = (): ByteBudget => ({ remaining: config.CHAT_ATTACHMENTS_HISTORY_MAX_MB * 1024 * 1024 });

/** Image type by file signature: providers reject an image whose declared type is wrong (e.g. a WebP saved as `.jpg`). */
function sniffImageType(data: Buffer): string | null {
    if (data.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n') return 'image/png';
    if (data.subarray(0, 3).toString('latin1') === '\xff\xd8\xff') return 'image/jpeg';
    if (data.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
    if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}

/**
 * The block each provider's LangChain class converts correctly. Not the "standard" base64 blocks
 * (`source_type`) for everything: `ChatOpenAI` breaks such an image on the Responses API, and
 * `ChatAnthropic` sends every such block twice.
 */
function fileBlock(provider: ProviderId, name: string, mimeType: string, bytes: Buffer): ContentBlock {
    const data = bytes.toString('base64');
    if (mimeType !== PDF) return { type: 'image_url', image_url: { url: `data:${sniffImageType(bytes) ?? mimeType};base64,${data}` } };
    if (provider === 'anthropic') return { type: 'document', source: { type: 'base64', media_type: PDF, data }, title: name };
    return { type: 'file', source_type: 'base64', mime_type: PDF, data, metadata: { filename: name } };
}

/**
 * Model content blocks for sent attachments, taking their size from `budget`. A file
 * the model does not take, that exceeds the rest of the budget or that is missing on disk becomes
 * the text `[Attachment not sent: <name>]`.
 */
export async function toContentBlocks(
    conversationId: Types.ObjectId,
    attachments: MessageAttachment[],
    record: Pick<ModelRecord, 'input' | 'provider'>,
    budget: ByteBudget,
): Promise<ContentBlock[]> {
    const blocks: ContentBlock[] = [];
    for (const { _id, name, mimeType, size } of attachments) {
        const notSent = { type: 'text', text: `[Attachment not sent: ${name}]` };
        if (!modelAccepts(record, mimeType) || size > budget.remaining) {
            blocks.push(notSent);
            continue;
        }
        const path = storage.pathFor(storageKey(conversationId), _id.toHexString(), extensionOf(name));
        const bytes = await fs.readFile(path).catch((err: Error) => {
            log.warn(`attachment ${_id.toHexString()} cannot be read: ${err.message}`);
            return null;
        });
        if (!bytes) {
            blocks.push(notSent);
            continue;
        }
        budget.remaining -= size;
        blocks.push(fileBlock(record.provider, name, mimeType, bytes));
    }
    return blocks;
}
