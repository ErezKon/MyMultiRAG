import { createApp } from './app';
import { config } from './config';
import { connectWithRetry, disconnect } from './db/connect';
import { runMigrations } from './db/migrations';
import { warmUpEmbeddings } from './ingestion/embeddings';
import { removeStaleWorkDirs } from './ingestion/ingest.service';
import { recoverPendingFiles, setAgentInvalidator } from './ingestion/queue';
import { resetVisionModel } from './ingestion/vision';
import { initModelCatalog, onModelsChanged, startModelRefreshTimer, stopModelRefreshTimer } from './llm/catalog/catalog.service';
import { invalidateAgent } from './rag/retriever';
import { getLogger } from './utils/logger';

const log = getLogger('[server]');

/** Bootstrap: config (validated on import) → mongo → migrations → model catalog → queue recovery → listen. */
async function main(): Promise<void> {
    setAgentInvalidator(invalidateAgent); // drop an agent's vector cache after each ingested file
    warmUpEmbeddings(); // non-blocking; /api/health reports `loading` until the model is ready
    await connectWithRetry(config.MONGODB_URI);
    await runMigrations(); // a failure is fatal: agents without an owner would be invisible
    onModelsChanged(resetVisionModel); // the auto-picked vision model depends on the model list
    await initModelCatalog();
    startModelRefreshTimer();
    await removeStaleWorkDirs().catch((err) => log.error('temp cleanup failed', err));
    await recoverPendingFiles().catch((err) => log.error('ingestion recovery failed', err));

    const server = createApp().listen(config.PORT, () => {
        log.info(`listening on :${config.PORT} (${config.NODE_ENV})`);
    });

    const shutdown = (signal: string) => {
        log.info(`${signal} received, shutting down`);
        stopModelRefreshTimer();
        server.close(() => {
            disconnect()
                .catch((err) => log.error('mongo disconnect failed', err))
                .finally(() => process.exit(0));
        });
        setTimeout(() => process.exit(1), 10_000).unref();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
    log.error('fatal startup error', err);
    process.exit(1);
});
