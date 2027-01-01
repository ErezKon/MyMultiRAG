import { Schema, model, type Types, type HydratedDocument } from 'mongoose';

export type FileSource = 'upload' | 'gdrive';
export type FileStatus = 'pending' | 'processing' | 'ready' | 'error';
export type ExtractionMethod = 'text' | 'vision' | 'ocr' | 'mixed';

/** A source file embedded in its agent (A4). `_id` is also the on-disk file name stem. */
export interface AgentFile {
    _id: Types.ObjectId;
    originalName: string;
    ext: string;
    mimeType: string;
    size: number;
    source: FileSource;
    driveFileId?: string;
    status: FileStatus;
    error?: string;
    segmentCount: number;
    charCount: number;
    extraction: ExtractionMethod | null;
    uploadedAt: Date;
}

export interface Agent {
    _id: Types.ObjectId;
    /** Lower-cased Google email of the only user who can see and use this agent. */
    ownerEmail: string;
    name: string;
    description: string;
    systemPrompt: string;
    files: Types.DocumentArray<AgentFile>;
    createdAt: Date;
    updatedAt: Date;
}

export type AgentDocument = HydratedDocument<Agent>;

const AgentFileSchema = new Schema<AgentFile>(
    {
        originalName: { type: String, required: true },
        ext: { type: String, required: true, lowercase: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true, min: 0 },
        source: { type: String, enum: ['upload', 'gdrive'], required: true },
        driveFileId: { type: String },
        status: { type: String, enum: ['pending', 'processing', 'ready', 'error'], default: 'pending' },
        error: { type: String },
        segmentCount: { type: Number, default: 0 },
        charCount: { type: Number, default: 0 },
        extraction: { type: String, enum: ['text', 'vision', 'ocr', 'mixed', null], default: null },
        uploadedAt: { type: Date, default: () => new Date() },
    },
    { timestamps: true },
);

const AgentSchema = new Schema<Agent>(
    {
        ownerEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
        name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
        description: { type: String, default: '', trim: true },
        systemPrompt: { type: String, default: '', maxlength: 20_000 },
        files: { type: [AgentFileSchema], default: [] },
    },
    // `__v` is internal; keep it out of API responses.
    { timestamps: true, toJSON: { versionKey: false } },
);

// Names are unique per owner.
AgentSchema.index({ ownerEmail: 1, name: 1 }, { unique: true });

export const AgentModel = model<Agent>('Agent', AgentSchema);
