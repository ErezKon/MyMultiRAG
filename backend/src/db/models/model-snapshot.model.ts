import { Schema, model } from 'mongoose';
import type { ProviderInfo } from '../../llm/catalog/types';

/** `_id` of the only document. */
export const MODEL_SNAPSHOT_ID = 'current';

/** The last fetched model list (A4 `modelsnapshots`), so a restart does not depend on the network. */
export interface ModelSnapshot {
    _id: string;
    providers: ProviderInfo[];
    fetchedAt: Date;
    /** Providers that failed in that refresh (their previous models were kept). */
    errors: string[];
}

const ModelSnapshotSchema = new Schema<ModelSnapshot>(
    {
        _id: { type: String, required: true },
        // Written and read as a whole by the catalog service; `ModelRecord` is its schema.
        providers: { type: Schema.Types.Mixed, required: true },
        fetchedAt: { type: Date, required: true },
        errors: { type: [String], default: [] },
    },
    // `errors` shadows a mongoose document property: only read this collection with `.lean()`.
    { versionKey: false, suppressReservedKeysWarning: true },
);

export const ModelSnapshotModel = model<ModelSnapshot>('ModelSnapshot', ModelSnapshotSchema);
