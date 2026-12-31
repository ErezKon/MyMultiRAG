import { Schema, model, type Types } from 'mongoose';

/** One embedded text chunk (A4 `chunks`). `embedding` is L2-normalised. */
export interface Chunk {
    _id: Types.ObjectId;
    agentId: Types.ObjectId;
    fileId: Types.ObjectId;
    fileName: string;
    segmentLabel: string;
    index: number;
    text: string;
    embedding: number[];
    embeddingModel: string;
    createdAt: Date;
    updatedAt: Date;
}

const ChunkSchema = new Schema<Chunk>(
    {
        agentId: { type: Schema.Types.ObjectId, required: true, index: true },
        fileId: { type: Schema.Types.ObjectId, required: true, index: true },
        fileName: { type: String, required: true },
        segmentLabel: { type: String, required: true },
        index: { type: Number, required: true },
        text: { type: String, required: true },
        embedding: { type: [Number], required: true },
        embeddingModel: { type: String, required: true },
    },
    { timestamps: true },
);

ChunkSchema.index({ agentId: 1, fileId: 1, index: 1 });

export const ChunkModel = model<Chunk>('Chunk', ChunkSchema);
