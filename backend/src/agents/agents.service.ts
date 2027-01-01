import type { Types } from 'mongoose';
import { z } from 'zod';
import { AgentModel, type AgentDocument, type AgentFile, type FileSource } from '../db/models/agent.model';
import { ChunkModel } from '../db/models/chunk.model';
import { ConversationModel } from '../db/models/conversation.model';
import { FileContentModel } from '../db/models/file-content.model';
import { MessageModel } from '../db/models/message.model';
import * as storage from '../files/storage.service';
import { invalidateAgent } from '../rag/retriever';
import { AppError } from '../utils/errors';
import { getLogger } from '../utils/logger';
import { assertObjectId } from '../utils/object-id';

const log = getLogger('[agents]');

// Agents are private: every function here that takes `email` only sees agents owned by that user.

/** Body of `POST /agents`. */
export const CreateAgentBody = z
    .object({
        name: z.string().trim().min(1, 'is required').max(80),
        description: z.string().trim().max(2000).default(''),
        systemPrompt: z.string().max(20_000).default(''),
    })
    .strict();

/** Body of `PATCH /agents/:id` (at least one field). */
export const UpdateAgentBody = z
    .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(2000),
        systemPrompt: z.string().max(20_000),
    })
    .partial()
    .strict()
    .refine((b) => Object.keys(b).length > 0, 'Provide at least one of name, description, systemPrompt');

export type CreateAgentInput = z.infer<typeof CreateAgentBody>;
export type UpdateAgentInput = z.infer<typeof UpdateAgentBody>;

/** Data needed to append a stored file to an agent. */
export interface NewFile {
    _id: Types.ObjectId;
    originalName: string;
    ext: string;
    mimeType: string;
    size: number;
    source: FileSource;
    driveFileId?: string;
}

const notFound = () => new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');
const fileNotFound = () => new AppError(404, 'FILE_NOT_FOUND', 'File not found');
const duplicateName = (name: string) => new AppError(409, 'DUPLICATE_NAME', `An agent named "${name}" already exists`);

function isDuplicateKeyError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

/** Case-insensitive name clash check among the owner's agents (the unique index is the hard guarantee for exact clashes). */
async function assertNameFree(email: string, name: string, exceptId?: Types.ObjectId): Promise<void> {
    const filter = { ownerEmail: email, name, ...(exceptId ? { _id: { $ne: exceptId } } : {}) };
    const clash = await AgentModel.findOne(filter).collation({ locale: 'en', strength: 2 }).select('_id').lean();
    if (clash) throw duplicateName(name);
}

/** The owner's agents (with files), sorted by name. */
export async function listAgents(email: string): Promise<AgentDocument[]> {
    return AgentModel.find({ ownerEmail: email }).sort({ name: 1 }).collation({ locale: 'en' });
}

/**
 * Load one of the owner's agents. Another user's agent is indistinguishable from a missing one.
 * @throws 400 `INVALID_ID`, 404 `AGENT_NOT_FOUND`
 */
export async function getAgent(email: string, id: string): Promise<AgentDocument> {
    const agent = await AgentModel.findOne({ _id: assertObjectId(id, 'agent id'), ownerEmail: email });
    if (!agent) throw notFound();
    return agent;
}

/** Create an agent. @throws 409 `DUPLICATE_NAME` */
export async function createAgent(email: string, input: CreateAgentInput): Promise<AgentDocument> {
    await assertNameFree(email, input.name);
    try {
        const agent = await AgentModel.create({ ...input, ownerEmail: email });
        log.info(`created agent ${agent.id} "${agent.name}"`);
        return agent;
    } catch (err) {
        if (isDuplicateKeyError(err)) throw duplicateName(input.name);
        throw err;
    }
}

/** Update name/description/systemPrompt. @throws 404, 409 `DUPLICATE_NAME` */
export async function updateAgent(email: string, id: string, input: UpdateAgentInput): Promise<AgentDocument> {
    const agent = await getAgent(email, id);
    if (input.name !== undefined) await assertNameFree(email, input.name, agent._id);
    agent.set(input);
    try {
        return await agent.save();
    } catch (err) {
        if (isDuplicateKeyError(err)) throw duplicateName(input.name ?? agent.name);
        throw err;
    }
}

/**
 * Delete an agent and everything that belongs to it (A4 cascade): extracted text, chunks,
 * conversations + their messages, and its upload directory.
 */
export async function deleteAgent(email: string, id: string): Promise<void> {
    const agent = await getAgent(email, id);
    const agentId = agent._id;
    await AgentModel.deleteOne({ _id: agentId, ownerEmail: email });
    const conversationIds = await ConversationModel.find({ agentId }).distinct('_id');
    await Promise.all([
        ChunkModel.deleteMany({ agentId }),
        FileContentModel.deleteMany({ agentId }),
        MessageModel.deleteMany({ conversationId: { $in: conversationIds } }),
        ConversationModel.deleteMany({ agentId }),
        storage.removeAgentDir(agentId.toHexString()),
    ]);
    invalidateAgent(agentId.toHexString());
    log.info(`deleted agent ${agent.id} "${agent.name}" (${agent.files.length} files, ${conversationIds.length} conversations)`);
}

/**
 * Append stored files (status `pending`) to an agent atomically. The caller has already checked the
 * owner with `getAgent`.
 * @returns the updated agent, or `null` when the agent no longer exists.
 */
export async function addFiles(agentId: Types.ObjectId, files: NewFile[]): Promise<AgentDocument | null> {
    const now = new Date();
    const docs = files.map((f) => ({ ...f, status: 'pending', segmentCount: 0, charCount: 0, extraction: null, uploadedAt: now }));
    return AgentModel.findByIdAndUpdate(agentId, { $push: { files: { $each: docs } } }, { returnDocument: 'after' });
}

/**
 * Find a file inside an agent.
 * @throws 400 `INVALID_ID`, 404 `AGENT_NOT_FOUND` / `FILE_NOT_FOUND`
 */
export async function getAgentFile(email: string, agentId: string, fileId: string): Promise<{ agent: AgentDocument; file: AgentFile }> {
    const fid = assertObjectId(fileId, 'file id');
    const agent = await getAgent(email, agentId);
    const file = agent.files.id(fid);
    if (!file) throw fileNotFound();
    return { agent, file };
}

/** Remove a file: its subdocument, extracted text, chunks and the stored bytes. */
export async function removeFile(email: string, agentId: string, fileId: string): Promise<void> {
    const { agent, file } = await getAgentFile(email, agentId, fileId);
    await AgentModel.updateOne({ _id: agent._id, ownerEmail: email }, { $pull: { files: { _id: file._id } } });
    await Promise.all([
        FileContentModel.deleteOne({ fileId: file._id }),
        ChunkModel.deleteMany({ fileId: file._id }),
        storage.remove(agent._id.toHexString(), file._id.toHexString(), file.ext),
    ]);
    invalidateAgent(agent._id.toHexString());
    log.info(`removed file ${file._id.toHexString()} "${file.originalName}" from agent ${agent.id}`);
}

/** Reset a file to `pending` (clearing any error) so it can be re-ingested; returns the agent. */
export async function markFilePending(email: string, agentId: string, fileId: string): Promise<AgentDocument> {
    const { agent, file } = await getAgentFile(email, agentId, fileId);
    const updated = await AgentModel.findOneAndUpdate(
        { _id: agent._id, ownerEmail: email, 'files._id': file._id },
        { $set: { 'files.$.status': 'pending' }, $unset: { 'files.$.error': 1 } },
        { returnDocument: 'after' },
    );
    if (!updated) throw fileNotFound();
    return updated;
}
