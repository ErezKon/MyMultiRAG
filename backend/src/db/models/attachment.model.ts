import { Schema, model, type Types } from 'mongoose';

/** A file attached to an open chat (A4 `attachments`); the bytes are in `<UPLOAD_DIR>/chat-<conversationId>/`. */
export interface Attachment {
    _id: Types.ObjectId;
    conversationId: Types.ObjectId;
    userEmail: string;
    originalName: string;
    ext: string;
    mimeType: string;
    size: number;
    /** The message it was sent with; `null` = uploaded but not sent yet. */
    messageId: Types.ObjectId | null;
    createdAt: Date;
}

const AttachmentSchema = new Schema<Attachment>(
    {
        conversationId: { type: Schema.Types.ObjectId, required: true, index: true },
        userEmail: { type: String, required: true, lowercase: true },
        originalName: { type: String, required: true },
        ext: { type: String, required: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
        messageId: { type: Schema.Types.ObjectId, default: null },
    },
    { timestamps: { createdAt: true, updatedAt: false }, toJSON: { versionKey: false } },
);

export const AttachmentModel = model<Attachment>('Attachment', AttachmentSchema);
