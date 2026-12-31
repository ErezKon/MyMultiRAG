import { AgentModel } from '../db/models/agent.model';
import { getLogger } from '../utils/logger';
import { processFile } from './ingest.service';

/**
 * In-process FIFO ingestion queue: one file at a time, `(agentId, fileId)` de-duplicated while
 * waiting (a file that is re-enqueued while it is being processed runs again afterwards, so a
 * reindex during processing is not lost). After each file the agent's retrieval cache is
 * invalidated through the hook set with {@link setAgentInvalidator} (Phase 4's `invalidateAgent`).
 */
const log = getLogger('[queue]');

export type FileProcessor = (agentId: string, fileId: string) => Promise<unknown>;

interface Job {
    agentId: string;
    fileId: string;
}

export class IngestQueue {
    private readonly jobs: Job[] = [];
    private readonly waiting = new Set<string>();
    private running = false;
    private idleWaiters: Array<() => void> = [];

    constructor(
        private readonly processor: FileProcessor,
        private invalidate: (agentId: string) => void = () => undefined,
    ) {}

    /** Set the hook called with the agent id after each processed file. */
    setInvalidator(fn: (agentId: string) => void): void {
        this.invalidate = fn;
    }

    /** Schedule a file for ingestion (no-op if it is already waiting). */
    enqueue(agentId: string, fileId: string): void {
        const key = `${agentId}:${fileId}`;
        if (this.waiting.has(key)) return;
        this.waiting.add(key);
        this.jobs.push({ agentId, fileId });
        log.debug(`enqueued ${key} (${this.jobs.length} waiting)`);
        void this.drain();
    }

    /** Number of files waiting (not counting the one in progress). */
    get size(): number {
        return this.jobs.length;
    }

    /** Resolves when the queue is empty and nothing is running (tests, shutdown). */
    onIdle(): Promise<void> {
        if (!this.running && this.jobs.length === 0) return Promise.resolve();
        return new Promise((resolve) => this.idleWaiters.push(resolve));
    }

    private async drain(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            for (let job = this.jobs.shift(); job; job = this.jobs.shift()) {
                this.waiting.delete(`${job.agentId}:${job.fileId}`);
                try {
                    await this.processor(job.agentId, job.fileId);
                } catch (err) {
                    log.error(`ingestion of ${job.agentId}:${job.fileId} crashed`, err);
                }
                try {
                    this.invalidate(job.agentId);
                } catch (err) {
                    log.error('agent cache invalidation failed', err);
                }
            }
        } finally {
            this.running = false;
            const waiters = this.idleWaiters;
            this.idleWaiters = [];
            waiters.forEach((w) => w());
        }
    }
}

/** The process-wide queue (callers: upload, Drive import, reindex, startup recovery). */
export const ingestQueue = new IngestQueue(processFile);

/** Install the retrieval-cache invalidation hook (Phase 4: `invalidateAgent`). */
export function setAgentInvalidator(fn: (agentId: string) => void): void {
    ingestQueue.setInvalidator(fn);
}

/**
 * Startup recovery: re-enqueue every file left `pending` or `processing` (e.g. after a restart
 * mid-ingestion). @returns how many files were enqueued
 */
export async function recoverPendingFiles(queue: IngestQueue = ingestQueue): Promise<number> {
    const agents = await AgentModel.find({ 'files.status': { $in: ['pending', 'processing'] } }, { files: 1 }).lean();
    let count = 0;
    for (const agent of agents) {
        for (const file of agent.files) {
            if (file.status === 'pending' || file.status === 'processing') {
                queue.enqueue(agent._id.toHexString(), file._id.toHexString());
                count++;
            }
        }
    }
    if (count) log.info(`recovered ${count} unfinished file(s)`);
    return count;
}
