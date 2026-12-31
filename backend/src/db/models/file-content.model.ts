import { Schema, model, type Types } from 'mongoose';

/** One extracted text segment (page / sheet / whole document / image). */
export interface Segment {
    index: number;
    /** Human readable: "Page 3", "Sheet: Expenses", "Document", "Image". */
    label: string;
    text: string;
}

/** Extracted text of one file (A4 `filecontents`). */
export interface FileContent {
    _id: Types.ObjectId;
    agentId: Types.ObjectId;
    fileId: Types.ObjectId;
    segments: Segment[];
    createdAt: Date;
    updatedAt: Date;
}

const SegmentSchema = new Schema<Segment>(
    {
        index: { type: Number, required: true },
        label: { type: String, required: true },
        text: { type: String, default: '' },
    },
    { _id: false },
);

const FileContentSchema = new Schema<FileContent>(
    {
        agentId: { type: Schema.Types.ObjectId, required: true, index: true },
        fileId: { type: Schema.Types.ObjectId, required: true, unique: true },
        segments: { type: [SegmentSchema], default: [] },
    },
    { timestamps: true },
);

export const FileContentModel = model<FileContent>('FileContent', FileContentSchema);
