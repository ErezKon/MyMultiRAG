import { config } from '../src/config';
import { runMigrations } from '../src/db/migrations';
import { AgentModel } from '../src/db/models/agent.model';
import { ALLOWED_USER, OTHER_USER } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

describeWithMongo('runMigrations (real MongoDB)', () => {
    const agents = () => AgentModel.collection;
    const indexNames = async () => (await agents().indexes()).map((i) => i.name).sort();
    const CURRENT_INDEXES = ['_id_', 'ownerEmail_1', 'ownerEmail_1_name_1'];
    const OLD_DATE = new Date('2026-12-01T00:00:00Z');

    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);
    beforeEach(async () => {
        // The state before per-user agents: a global unique name index and no owners.
        await agents().deleteMany({});
        await agents().dropIndexes();
        await agents().createIndex({ name: 1 }, { unique: true });
        await agents().insertOne({ name: 'Legacy', files: [], updatedAt: OLD_DATE });
    });

    it('gives owner-less agents to the first allowed email and swaps the name index', async () => {
        await agents().insertOne({ name: 'Owned', ownerEmail: OTHER_USER.email, files: [] });

        await runMigrations();

        // Only ownerEmail is added; updatedAt is untouched.
        expect(await agents().findOne({ name: 'Legacy' })).toMatchObject({ ownerEmail: ALLOWED_USER.email, updatedAt: OLD_DATE });
        expect((await agents().findOne({ name: 'Owned' }))!.ownerEmail).toBe(OTHER_USER.email);
        expect(await indexNames()).toEqual(CURRENT_INDEXES);
        expect((await agents().indexes()).find((i) => i.name === 'ownerEmail_1_name_1')!.unique).toBe(true);
    });

    it('a second run changes nothing', async () => {
        await runMigrations();
        const before = await agents().find().toArray();
        await runMigrations();
        expect(await agents().find().toArray()).toEqual(before);
        expect(await indexNames()).toEqual(CURRENT_INDEXES);
    });

    it('LEGACY_AGENTS_OWNER overrides the default owner', async () => {
        config.LEGACY_AGENTS_OWNER = OTHER_USER.email;
        try {
            await runMigrations();
        } finally {
            config.LEGACY_AGENTS_OWNER = undefined;
        }
        expect((await agents().findOne({ name: 'Legacy' }))!.ownerEmail).toBe(OTHER_USER.email);
    });
});
