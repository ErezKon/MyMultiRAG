import { tool } from 'langchain';
import { Types } from 'mongoose';
import { z } from 'zod';
import { config } from '../config';
import { AgentModel, type AgentFile } from '../db/models/agent.model';
import { FileContentModel } from '../db/models/file-content.model';
import { getLogger } from '../utils/logger';
import { isObjectIdString } from '../utils/object-id';
import { search } from './retriever';
import type { SourceCollector } from './sources';

/**
 * Read-only retrieval tools bound to one agent. Every passage returned to the model is registered
 * in the request's {@link SourceCollector} and shown as `[n] <fileName> — <label>`. Tools never
 * throw to the model: failures come back as a short `Error: …` string.
 */
const log = getLogger('[tools]');

export const READ_MAX_CHARS = 30_000;
const MAX_TOP_K = 20;

export const TOOL_NAMES = {
    search: 'search_documents',
    list: 'list_documents',
    read: 'read_document',
} as const;

const SearchSchema = z.object({
    query: z.string().describe('What to look for. Use the words likely to appear in the documents (any language).'),
    top_k: z.number().int().optional().describe(`How many passages to return (default ${config.RETRIEVAL_TOP_K}, max ${MAX_TOP_K}).`),
    file_ids: z.array(z.string()).optional().describe('Only search these files (ids from list_documents).'),
});

const ReadSchema = z.object({
    file_id: z.string().describe('File id from list_documents.'),
    from_segment: z.number().int().optional().describe('First segment to read, 0-based (segment 0 = first page/sheet). Default 0.'),
    to_segment: z.number().int().optional().describe('Last segment to read, inclusive, 0-based. Default: the last segment.'),
});

/** Format one passage the way the model must cite it. */
export function formatPassage(n: number, fileName: string, label: string, text: string): string {
    return `[${n}] ${fileName} — ${label}\n${text}`;
}

async function agentFiles(agentId: string): Promise<AgentFile[]> {
    const agent = await AgentModel.findById(agentId, { files: 1 }).lean();
    return agent?.files ?? [];
}

function errorText(action: string, err: unknown): string {
    log.warn(`${action} failed: ${err instanceof Error ? err.message : String(err)}`);
    return `Error: ${action} failed. Try again or use another tool.`;
}

/** `search_documents` implementation (exported for tests). */
export async function searchDocuments(agentId: string, collector: SourceCollector, input: z.infer<typeof SearchSchema>): Promise<string> {
    try {
        const query = input.query?.trim();
        if (!query) return 'Error: query must not be empty.';
        const fileIds = input.file_ids?.filter(Boolean);
        if (fileIds?.some((id) => !isObjectIdString(id))) return 'Error: file_ids must be ids returned by list_documents.';
        const topK = Math.min(Math.max(input.top_k ?? config.RETRIEVAL_TOP_K, 1), MAX_TOP_K);
        const results = await search(agentId, query, { topK, fileIds });
        if (results.length === 0) return `No passages found for "${query}".`;
        const passages = results.map((r) => {
            const n = collector.register({ key: `chunk:${r.chunkId}`, fileId: r.fileId, fileName: r.fileName, label: r.label, text: r.text, retrieved: true });
            return formatPassage(n, r.fileName, r.label, r.text);
        });
        return `Found ${results.length} passage(s) for "${query}":\n\n${passages.join('\n\n')}`;
    } catch (err) {
        return errorText('search_documents', err);
    }
}

/** `list_documents` implementation (exported for tests). */
export async function listDocuments(agentId: string): Promise<string> {
    try {
        const files = await agentFiles(agentId);
        if (files.length === 0) return 'This agent has no documents.';
        const lines = files.map(
            (f) => `- id: ${f._id.toHexString()} | name: ${f.originalName} | type: ${f.ext.replace('.', '')} | segments: ${f.segmentCount} | status: ${f.status}`,
        );
        return `${files.length} document(s):\n${lines.join('\n')}`;
    } catch (err) {
        return errorText('list_documents', err);
    }
}

/** `read_document` implementation (exported for tests). */
export async function readDocument(agentId: string, collector: SourceCollector, input: z.infer<typeof ReadSchema>, maxChars = READ_MAX_CHARS): Promise<string> {
    try {
        if (!isObjectIdString(input.file_id)) return 'Error: file_id must be an id returned by list_documents.';
        const file = (await agentFiles(agentId)).find((f) => f._id.toHexString() === input.file_id);
        if (!file) return 'Error: no such document for this agent.';
        if (file.status !== 'ready') return `Error: "${file.originalName}" is not ready (status: ${file.status}).`;
        const content = await FileContentModel.findOne({ agentId: new Types.ObjectId(agentId), fileId: file._id }, { segments: 1 }).lean();
        const segments = [...(content?.segments ?? [])].sort((a, b) => a.index - b.index);
        if (segments.length === 0) return `Error: "${file.originalName}" has no extracted text.`;

        const last = segments[segments.length - 1].index;
        const from = Math.max(0, input.from_segment ?? 0);
        const to = Math.min(input.to_segment ?? last, last);
        if (from > last || from > to) return `Error: segment range out of bounds; "${file.originalName}" has segments 0–${last}.`;

        const parts: string[] = [];
        let used = 0;
        let nextIndex: number | null = null;
        for (const seg of segments.filter((s) => s.index >= from && s.index <= to)) {
            const room = maxChars - used;
            if (parts.length > 0 && seg.text.length > room) {
                nextIndex = seg.index;
                break;
            }
            // A single segment larger than the cap is cut (only possible for the first one of a call).
            const text = seg.text.length > room ? `${seg.text.slice(0, room)}\n[segment truncated]` : seg.text;
            const n = collector.register({
                key: `seg:${file._id.toHexString()}:${seg.index}`,
                fileId: file._id.toHexString(),
                fileName: file.originalName,
                label: seg.label,
                text: seg.text,
                retrieved: true,
            });
            parts.push(formatPassage(n, file.originalName, seg.label, text));
            used += text.length;
        }
        const note = nextIndex !== null ? `\n\n(Output capped at ${maxChars} characters: continue from segment ${nextIndex}.)` : '';
        return `${parts.join('\n\n')}${note}`;
    } catch (err) {
        return errorText('read_document', err);
    }
}

/** The three LangChain tools bound to `agentId`, registering passages in `collector`. */
export function buildTools(agentId: string, collector: SourceCollector) {
    return [
        tool((input) => searchDocuments(agentId, collector, input), {
            name: TOOL_NAMES.search,
            description:
                "Search the agent's documents (semantic + exact keyword match) and return numbered passages to cite as [n]. " +
                'Call this before answering any factual question.',
            schema: SearchSchema,
        }),
        tool(() => listDocuments(agentId), {
            name: TOOL_NAMES.list,
            description: "List the agent's documents: id, name, type, number of segments (pages/sheets) and status.",
            schema: z.object({}),
        }),
        tool((input) => readDocument(agentId, collector, input), {
            name: TOOL_NAMES.read,
            description:
                `Read the full text of a document, segment by segment (pages/sheets), up to ${READ_MAX_CHARS} characters per call. ` +
                'Use it when search passages are not enough (e.g. whole tables, totals, a full page).',
            schema: ReadSchema,
        }),
    ];
}

const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * Human-readable summary of a tool call for the `tool` SSE event.
 * @param fileNames id → name, to name the file being read
 */
export function describeToolCall(name: string, args: Record<string, unknown> | undefined, fileNames?: Map<string, string>): string {
    switch (name) {
        case TOOL_NAMES.search:
            return `Searching documents: ${clip(String(args?.query ?? ''))}`;
        case TOOL_NAMES.list:
            return 'Listing documents';
        case TOOL_NAMES.read: {
            const id = String(args?.file_id ?? '');
            return `Reading ${fileNames?.get(id) ?? 'document'}`;
        }
        default:
            return `Running ${name}`;
    }
}

/** First line of a tool result (for the `tool` end event), e.g. "Found 5 passage(s) for …". */
export function describeToolResult(content: string): string {
    return clip(content.split('\n', 1)[0] ?? '', 120);
}
