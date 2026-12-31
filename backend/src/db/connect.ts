import mongoose from 'mongoose';
import { getLogger } from '../utils/logger';

const log = getLogger('[mongo]');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Strip credentials from a Mongo URI before logging it. */
export function redactMongoUri(uri: string): string {
    return uri.replace(/\/\/([^@/]+)@/, '//***@');
}

/**
 * Connect to MongoDB, retrying with exponential backoff (1 s → 30 s) until it succeeds or
 * `maxAttempts` is reached (0 = retry forever).
 */
export async function connectWithRetry(uri: string, maxAttempts = 0): Promise<void> {
    let attempt = 0;
    let delay = 1000;
    for (;;) {
        attempt++;
        try {
            await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
            log.info(`connected to ${redactMongoUri(uri)}`);
            return;
        } catch (err) {
            if (maxAttempts > 0 && attempt >= maxAttempts) throw err;
            log.warn(`connection attempt ${attempt} failed (${(err as Error).message}); retrying in ${delay / 1000}s`);
            await sleep(delay);
            delay = Math.min(delay * 2, 30_000);
        }
    }
}

/** `'up'` when the default mongoose connection is open. */
export function mongoState(): 'up' | 'down' {
    return mongoose.connection.readyState === mongoose.ConnectionStates.connected ? 'up' : 'down';
}

/** Close the default connection (graceful shutdown). */
export async function disconnect(): Promise<void> {
    await mongoose.disconnect();
}
