import { config } from '../src/config';
import { ModelSnapshotModel } from '../src/db/models/model-snapshot.model';
import {
    getSnapshot,
    initModelCatalog,
    onModelsChanged,
    refreshModels,
    setModelSnapshot,
    startModelRefreshTimer,
    stopModelRefreshTimer,
} from '../src/llm/catalog/catalog.service';
import sample from './fixtures/models-dev.sample.json';
import { providerInfo } from './helpers';
import { connectTestDb, describeWithMongo, disconnectTestDb } from './mongo';

type Source = 'catalog' | 'openai' | 'anthropic';
const HOSTS: Record<string, Source> = { 'models.dev': 'catalog', 'api.openai.com': 'openai', 'api.anthropic.com': 'anthropic' };

let fetchMock: jest.SpyInstance;
let bodies: Record<Source, unknown>;
/** Sources that currently answer 500. */
let down: Set<Source>;

const offered = () => Object.fromEntries(getSnapshot().providers.map((p) => [p.id, p.models.map((m) => m.id)]));
const stored = () => ModelSnapshotModel.findById('current').lean();

describeWithMongo('model catalog service (real MongoDB, fetch mocked)', () => {
    beforeAll(connectTestDb);
    afterAll(disconnectTestDb);

    beforeEach(async () => {
        await ModelSnapshotModel.deleteMany({});
        setModelSnapshot([], null);
        config.OPENAI_API_KEY = config.ANTHROPIC_API_KEY = 'k'; // no Google key
        bodies = {
            catalog: sample,
            openai: { data: [{ id: 'gpt-test-a' }, { id: 'gpt-not-in-catalog' }] },
            anthropic: { data: [{ id: 'claude-test-plain' }], has_more: false },
        };
        down = new Set();
        fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const source = HOSTS[new URL(String(input)).host];
            return down.has(source) ? new Response('', { status: 500 }) : Response.json(bodies[source]);
        });
    });
    afterEach(() => {
        stopModelRefreshTimer();
        config.OPENAI_API_KEY = config.ANTHROPIC_API_KEY = undefined;
    });

    it('the first start fetches, waits and stores one snapshot; a provider without a key is absent', async () => {
        await initModelCatalog();
        expect(offered()).toEqual({ openai: ['gpt-test-a'], anthropic: ['claude-test-plain'] });
        expect(getSnapshot().fetchedAt).toBeInstanceOf(Date);
        expect(await ModelSnapshotModel.countDocuments()).toBe(1);
        expect(await stored()).toEqual({ _id: 'current', ...getSnapshot(), errors: [] });
        await refreshModels();
        expect(await ModelSnapshotModel.countDocuments()).toBe(1);
    });

    it('a restart serves the stored models without waiting for the network', async () => {
        await refreshModels();
        const before = getSnapshot();
        setModelSnapshot([], null);
        fetchMock.mockClear();
        let block!: (err: Error) => void;
        fetchMock.mockReturnValue(new Promise((_resolve, reject) => (block = reject))); // the network hangs
        await initModelCatalog();
        expect(getSnapshot()).toEqual(before);
        block(new Error('blocked'));
        await refreshModels(); // joins the background run
        expect(getSnapshot()).toEqual(before);
    });

    it('a restart hides stored models of a provider whose key was removed', async () => {
        await refreshModels();
        config.OPENAI_API_KEY = undefined;
        down.add('catalog');
        await initModelCatalog();
        expect(offered()).toEqual({ anthropic: ['claude-test-plain'] });
        await refreshModels();
    });

    it('a catalog failure keeps the whole previous snapshot', async () => {
        await refreshModels();
        const [memory, db] = [getSnapshot(), await stored()];
        down.add('catalog');
        bodies.openai = { data: [{ id: 'gpt-test-b' }] };
        expect(await refreshModels()).toBe(memory);
        expect(await stored()).toEqual(db);
    });

    it('a failing provider keeps only its own previous models', async () => {
        await refreshModels();
        const before = getSnapshot().fetchedAt!;
        down.add('openai');
        bodies.anthropic = { data: [{ id: 'claude-test-budget' }], has_more: false };
        await refreshModels();
        expect(offered()).toEqual({ openai: ['gpt-test-a'], anthropic: ['claude-test-budget'] });
        expect(getSnapshot().fetchedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
        expect((await stored())!.errors).toEqual(['openai: GET https://api.openai.com/v1/models: HTTP 500']);
    });

    it('when every provider fails the snapshot and its date stay', async () => {
        await refreshModels();
        const before = getSnapshot();
        down.add('openai').add('anthropic');
        expect(await refreshModels()).toBe(before);
    });

    it('concurrent refreshes share one run, and listeners are told once', async () => {
        const listener = jest.fn();
        const unsubscribe = onModelsChanged(listener);
        await Promise.all([refreshModels(), refreshModels(), refreshModels()]);
        expect(fetchMock).toHaveBeenCalledTimes(3); // catalog + two providers
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        setModelSnapshot([providerInfo('openai', ['gpt-test-a'])]);
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('the timer waits MODELS_REFRESH_HOURS after a success and 15 minutes after a failure', async () => {
        const setTimer = jest.spyOn(globalThis, 'setTimeout');
        // Other code (mongodb, fetch) uses timers too: look only for ours.
        const delays = () => setTimer.mock.calls.map(([, ms]) => ms).filter((ms) => ms === 24 * 3_600_000 || ms === 15 * 60_000);
        await refreshModels();
        expect(delays()).toEqual([]); // not started
        startModelRefreshTimer();
        down.add('openai');
        await refreshModels();
        down.clear();
        await refreshModels();
        expect(delays()).toEqual([24 * 3_600_000, 15 * 60_000, 24 * 3_600_000]);
        stopModelRefreshTimer();
        await refreshModels();
        expect(delays()).toHaveLength(3);
    });
});
