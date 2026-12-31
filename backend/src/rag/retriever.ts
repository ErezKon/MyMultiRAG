import { Types } from 'mongoose';
import { ChunkModel } from '../db/models/chunk.model';
import { embeddingModelId, embedQuery } from '../ingestion/embeddings';
import { getLogger } from '../utils/logger';

/**
 * Hybrid retrieval over one agent's chunks:
 * - vector: `embedQuery` → dot product (vectors are L2-normalised, so = cosine) against a lazily
 *   loaded per-agent in-memory cache → top 30;
 * - keyword: query tokens (≥2 chars) as an escaped, case-insensitive regex OR over `chunks.text`;
 *   score = number of distinct tokens matched → top 30 (catches plate numbers, policy ids, names);
 * - reciprocal rank fusion (k = 60) → top `topK`.
 */
const log = getLogger('[retriever]');

export const CANDIDATES_PER_LIST = 30;
export const RRF_K = 60;
const MAX_QUERY_TOKENS = 20;
const MAX_KEYWORD_SCAN = 2000;

interface CachedVector {
    chunkId: string;
    fileId: string;
    embedding: Float32Array;
}

export interface SearchOptions {
    topK: number;
    /** Restrict to these files (24-hex ids). */
    fileIds?: string[];
}

export interface SearchResult {
    chunkId: string;
    fileId: string;
    fileName: string;
    label: string;
    text: string;
    /** RRF score (higher is better). */
    score: number;
}

const cache = new Map<string, Promise<CachedVector[]>>();

async function loadVectors(agentId: string): Promise<CachedVector[]> {
    const started = Date.now();
    const docs = await ChunkModel.find(
        { agentId: new Types.ObjectId(agentId), embeddingModel: embeddingModelId() },
        { fileId: 1, embedding: 1 },
    ).lean();
    const vectors = docs.map((d) => ({ chunkId: d._id.toHexString(), fileId: d.fileId.toHexString(), embedding: Float32Array.from(d.embedding) }));
    log.debug(`loaded ${vectors.length} vectors for agent ${agentId} in ${Date.now() - started} ms`);
    return vectors;
}

/** The agent's cached vectors (loaded on first use; a failed load is not cached). */
function agentVectors(agentId: string): Promise<CachedVector[]> {
    let entry = cache.get(agentId);
    if (!entry) {
        entry = loadVectors(agentId);
        cache.set(agentId, entry);
        entry.catch(() => {
            if (cache.get(agentId) === entry) cache.delete(agentId);
        });
    }
    return entry;
}

/** Drop an agent's cached vectors (after ingestion, file removal, agent deletion). */
export function invalidateAgent(agentId: string): void {
    if (cache.delete(agentId)) log.debug(`cache dropped for agent ${agentId}`);
}

/** Drop every cached agent (tests). */
export function clearRetrieverCache(): void {
    cache.clear();
}

/** Dot product of two equal-length vectors. */
export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
    let sum = 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) sum += a[i] * b[i];
    return sum;
}

/** Ids of the `limit` entries most similar to `query`, best first. */
export function rankByVector(query: ArrayLike<number>, entries: Array<{ id: string; embedding: ArrayLike<number> }>, limit = CANDIDATES_PER_LIST): string[] {
    return entries
        .map((e) => ({ id: e.id, score: dot(query, e.embedding) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((e) => e.id);
}

// Very common words that would otherwise match almost every chunk.
const STOP_WORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'did', 'do', 'does', 'for', 'from', 'has', 'have', 'how', 'i', 'in', 'is', 'it',
    'me', 'my', 'of', 'on', 'or', 'our', 'the', 'this', 'that', 'to', 'was', 'what', 'when', 'where', 'which', 'who', 'why', 'with', 'you', 'your',
    'את', 'של', 'על', 'עם', 'מה', 'זה', 'זו', 'זאת', 'יש', 'אין', 'לי', 'שלי', 'הוא', 'היא', 'הם', 'הן', 'אני', 'אתה', 'מתי', 'איך', 'למה',
    'כמה', 'האם', 'או', 'גם', 'כל', 'לא', 'כן', 'אם', 'עד', 'אל', 'מי', 'איפה', 'היה', 'הייתה',
]);

/**
 * Split a query into keyword tokens: whitespace-separated, outer punctuation trimmed (inner
 * punctuation kept, so `12-345-67`, `AB-12345` and `ש"ח` stay whole), ≥ 2 chars, no stop words,
 * de-duplicated case-insensitively, at most 20.
 */
export function tokenizeQuery(query: string): string[] {
    const seen = new Set<string>();
    const tokens: string[] = [];
    for (const raw of query.normalize('NFC').split(/\s+/)) {
        const token = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const key = token.toLowerCase();
        if (token.length < 2 || STOP_WORDS.has(key) || seen.has(key)) continue;
        seen.add(key);
        tokens.push(token);
        if (tokens.length >= MAX_QUERY_TOKENS) break;
    }
    return tokens;
}

/** Escape a string for literal use inside a RegExp. */
export function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Number of distinct tokens found (case-insensitively) in `text`. */
export function keywordScore(text: string, tokens: string[]): number {
    const lower = text.toLowerCase();
    return tokens.reduce((n, t) => n + (lower.includes(t.toLowerCase()) ? 1 : 0), 0);
}

/**
 * Reciprocal rank fusion: `score(d) = Σ 1 / (k + rank)` over every list containing `d`
 * (rank is 1-based). @returns ids with their fused score, best first (ties: first seen first)
 */
export function reciprocalRankFusion(lists: string[][], k = RRF_K): Array<{ id: string; score: number }> {
    const scores = new Map<string, number>();
    for (const list of lists) {
        list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
    }
    return [...scores.entries()].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

async function vectorCandidates(agentId: string, query: string, fileIds?: Set<string>): Promise<string[]> {
    const vectors = await agentVectors(agentId);
    const pool = fileIds ? vectors.filter((v) => fileIds.has(v.fileId)) : vectors;
    if (pool.length === 0) return [];
    const q = await embedQuery(query);
    return rankByVector(q, pool.map((v) => ({ id: v.chunkId, embedding: v.embedding })));
}

async function keywordCandidates(agentId: string, query: string, fileIds?: string[]): Promise<string[]> {
    const tokens = tokenizeQuery(query);
    if (tokens.length === 0) return [];
    const filter: Record<string, unknown> = {
        agentId: new Types.ObjectId(agentId),
        text: { $regex: tokens.map(escapeRegex).join('|'), $options: 'i' },
    };
    if (fileIds) filter.fileId = { $in: fileIds.map((id) => new Types.ObjectId(id)) };
    const docs = await ChunkModel.find(filter, { text: 1 }).sort({ fileId: 1, index: 1 }).limit(MAX_KEYWORD_SCAN).lean();
    return docs
        .map((d, order) => ({ id: d._id.toHexString(), score: keywordScore(d.text, tokens), order }))
        .filter((d) => d.score > 0)
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .slice(0, CANDIDATES_PER_LIST)
        .map((d) => d.id);
}

/** Hybrid search over an agent's chunks. */
export async function search(agentId: string, query: string, opts: SearchOptions): Promise<SearchResult[]> {
    const fileIdSet = opts.fileIds?.length ? new Set(opts.fileIds) : undefined;
    const [vector, keyword] = await Promise.all([
        vectorCandidates(agentId, query, fileIdSet),
        keywordCandidates(agentId, query, fileIdSet ? [...fileIdSet] : undefined),
    ]);
    const fused = reciprocalRankFusion([vector, keyword]).slice(0, Math.max(1, opts.topK));
    if (fused.length === 0) return [];

    const docs = await ChunkModel.find(
        { _id: { $in: fused.map((f) => new Types.ObjectId(f.id)) } },
        { fileId: 1, fileName: 1, segmentLabel: 1, text: 1 },
    ).lean();
    const byId = new Map(docs.map((d) => [d._id.toHexString(), d]));
    // A chunk deleted since the cache was loaded (re-index in progress) is silently skipped.
    return fused.flatMap(({ id, score }) => {
        const d = byId.get(id);
        return d ? [{ chunkId: id, fileId: d.fileId.toHexString(), fileName: d.fileName, label: d.segmentLabel, text: d.text, score }] : [];
    });
}
