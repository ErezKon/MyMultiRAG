import { config } from '../config';
import { getLogger } from '../utils/logger';
import { AgentModel } from './models/agent.model';

const log = getLogger('[migrations]');

/** Unique index on `name` alone, from before agents had owners. */
const LEGACY_NAME_INDEX = 'name_1';

/**
 * Per-user agents: give every owner-less agent to `LEGACY_AGENTS_OWNER` (default: the first
 * `ALLOWED_EMAILS` entry) and replace the global unique name index with the per-owner one.
 */
async function assignAgentOwners(): Promise<void> {
    // Wait for mongoose's own collection + index creation: `indexes()` fails on a missing collection
    // (fresh install), and dropping an index must not race with a running index build.
    await AgentModel.init();

    const owner = config.LEGACY_AGENTS_OWNER ?? [...config.allowedEmails][0];
    // Raw collection: no validation, and `updatedAt` stays as it was.
    const { modifiedCount } = await AgentModel.collection.updateMany({ ownerEmail: { $exists: false } }, { $set: { ownerEmail: owner } });

    const indexes = await AgentModel.collection.indexes();
    if (indexes.some((i) => i.name === LEGACY_NAME_INDEX)) {
        await AgentModel.collection.dropIndex(LEGACY_NAME_INDEX);
        log.info(`dropped index agents.${LEGACY_NAME_INDEX}`);
    }
    await AgentModel.createIndexes();
    log.info(`agent owners: assigned ${modifiedCount} agent(s)`);
}

/** Idempotent startup migrations. Run after connecting and before anything reads the database. */
export async function runMigrations(): Promise<void> {
    await assignAgentOwners();
}
