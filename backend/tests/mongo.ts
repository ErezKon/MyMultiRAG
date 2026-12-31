import os from 'node:os';
import mongoose from 'mongoose';
import { AgentModel } from '../src/db/models/agent.model';

/**
 * DB-backed suites run against a real MongoDB (the compose `rag-mongo`) when `TEST_MONGODB_URI`
 * is set, using the separate database `rag_test` (dropped before and after each suite).
 * Run them with `./scripts/backend-test.sh` from the repo root. Without the variable they are
 * skipped with a warning, so a plain `npm test` still runs every unit test.
 */
export const TEST_MONGODB_URI = process.env.TEST_MONGODB_URI;

if (!TEST_MONGODB_URI) {
    console.warn('TEST_MONGODB_URI not set: skipping DB-backed suites (use ./scripts/backend-test.sh)');
}

export const describeWithMongo: jest.Describe = TEST_MONGODB_URI ? describe : describe.skip;

/** Connect to `rag_test`, start from an empty database and build the model indexes. */
export async function connectTestDb(): Promise<void> {
    // `runtimeAdapters.os`: the mongodb 7 driver otherwise loads `os` with a dynamic `import()`, which
    // Jest's VM sandbox rejects (no --experimental-vm-modules). The driver then sends a handshake
    // without client metadata and the server refuses it ("Missing required sub-document 'driver'").
    await mongoose.connect(TEST_MONGODB_URI as string, {
        dbName: 'rag_test',
        serverSelectionTimeoutMS: 5000,
        runtimeAdapters: { os },
    });
    await mongoose.connection.dropDatabase();
    await AgentModel.syncIndexes();
}

/** Drop `rag_test` and disconnect. */
export async function disconnectTestDb(): Promise<void> {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
}
