import { config } from '../../config';
import { MODEL_SNAPSHOT_ID, ModelSnapshotModel } from '../../db/models/model-snapshot.model';
import { getLogger } from '../../utils/logger';
import { buildProviderModels } from './build';
import { fetchCatalog } from './models-dev';
import { fetchProviderList, providerApiKey } from './provider-lists';
import { PROVIDER_IDS, PROVIDER_LABELS, type ProviderInfo } from './types';

/** The offered models: kept in memory, stored in Mongo, refreshed from the network (A6). */

const log = getLogger('[models]');

const RETRY_MS = 15 * 60_000;
/** Longest delay `setTimeout` accepts. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface CatalogSnapshot {
    providers: ProviderInfo[];
    /** `null` until the first successful refresh. */
    fetchedAt: Date | null;
}

let snapshot: CatalogSnapshot = { providers: [], fetchedAt: null };
let running: Promise<CatalogSnapshot> | null = null;
let lastRefreshFailed = false;
let timerEnabled = false;
let timer: NodeJS.Timeout | undefined;
const listeners = new Set<() => void>();

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The current models. Synchronous: never touches the network or the database. */
export function getSnapshot(): CatalogSnapshot {
    return snapshot;
}

/** Replace the in-memory models and notify listeners (used by the refresh, and by tests). */
export function setModelSnapshot(providers: ProviderInfo[], fetchedAt: Date | null = new Date()): void {
    snapshot = { providers, fetchedAt };
    for (const listener of listeners) listener();
}

/** Run `listener` after every change of the model list. Returns a function that unsubscribes it. */
export function onModelsChanged(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Fetch and publish. Returns the problems met; on a total failure the snapshot is left untouched. */
async function fetchAndPublish(): Promise<string[]> {
    const ids = PROVIDER_IDS.filter((id) => providerApiKey(id));
    const [[catalog], lists] = await Promise.all([
        Promise.allSettled([fetchCatalog()]),
        Promise.allSettled(ids.map((id) => fetchProviderList(id))),
    ]);
    if (catalog.status === 'rejected') return [`catalog: ${messageOf(catalog.reason)}`];

    const errors: string[] = [];
    const unknown: string[] = [];
    const providers: ProviderInfo[] = [];
    ids.forEach((id, i) => {
        const list = lists[i];
        if (list.status === 'rejected') {
            errors.push(`${id}: ${messageOf(list.reason)}`);
            const previous = snapshot.providers.find((p) => p.id === id);
            if (previous) providers.push(previous);
            return;
        }
        const entries = catalog.value[id];
        unknown.push(...list.value.filter((m) => !entries[m.id]).map((m) => `${id}:${m.id}`));
        const models = buildProviderModels(id, list.value, entries, config);
        if (models.length) providers.push({ id, label: PROVIDER_LABELS[id], models });
    });
    if (ids.length && errors.length === ids.length) return errors; // nothing new: keep `fetchedAt` honest

    const fetchedAt = new Date();
    setModelSnapshot(providers, fetchedAt);
    const counts = providers.map((p) => `${p.id} ${p.models.length}`).join(', ') || 'no providers';
    log.info(`models refreshed: ${counts}; ${unknown.length} listed id(s) not in the catalog`);
    if (unknown.length) log.debug(`not in the catalog: ${unknown.join(', ')}`);

    try {
        await ModelSnapshotModel.replaceOne({ _id: MODEL_SNAPSHOT_ID }, { providers, fetchedAt, errors }, { upsert: true });
    } catch (err) {
        errors.push(`saving the snapshot: ${messageOf(err)}`);
    }
    return errors;
}

async function runRefresh(): Promise<CatalogSnapshot> {
    let errors: string[];
    try {
        errors = await fetchAndPublish();
    } catch (err) {
        errors = [messageOf(err)];
    }
    lastRefreshFailed = errors.length > 0;
    if (lastRefreshFailed) log.warn(`model refresh had problems, retrying in 15 minutes: ${errors.join('; ')}`);
    return snapshot;
}

/**
 * Refresh the models now. Concurrent callers share one run. Never rejects: after a failure the
 * previous models stay (compare `fetchedAt`) and the timer retries sooner.
 */
export function refreshModels(): Promise<CatalogSnapshot> {
    running ??= runRefresh().finally(() => {
        running = null;
        if (timerEnabled) schedule();
    });
    return running;
}

/**
 * Startup: serve the stored models at once and refresh in the background; without stored models,
 * wait for the first refresh.
 */
export async function initModelCatalog(): Promise<void> {
    const stored = await ModelSnapshotModel.findById(MODEL_SNAPSHOT_ID)
        .lean()
        .catch((err: unknown) => {
            log.error('loading the stored models failed', err);
            return null;
        });
    if (!stored) {
        await refreshModels();
        return;
    }
    // A key removed since the last run must hide its provider even if the refresh fails.
    setModelSnapshot(stored.providers.filter((p) => providerApiKey(p.id)), stored.fetchedAt);
    log.info(`loaded stored models of ${stored.fetchedAt.toISOString()}`);
    void refreshModels();
}

/** (Re)start the countdown to the next refresh; every finished refresh calls this again. */
function schedule(): void {
    clearTimeout(timer);
    const delay = lastRefreshFailed ? RETRY_MS : config.MODELS_REFRESH_HOURS * 3_600_000;
    timer = setTimeout(() => void refreshModels(), Math.min(delay, MAX_TIMER_MS));
    timer.unref();
}

/** Start the periodic refresh. */
export function startModelRefreshTimer(): void {
    timerEnabled = true;
    schedule();
}

/** Stop the periodic refresh (shutdown, tests). */
export function stopModelRefreshTimer(): void {
    timerEnabled = false;
    clearTimeout(timer);
}
