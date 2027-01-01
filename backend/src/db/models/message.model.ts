import { Schema, model, type Types } from 'mongoose';

export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'complete' | 'partial' | 'error';

/** A source attached to an assistant message: a passage of an agent's file, or a web page (open chat). */
export interface MessageSource {
    n: number;
    /** Absent on messages stored before web search existed = `file`. */
    kind?: 'file' | 'web';
    /** `file` only. */
    fileId?: Types.ObjectId | string;
    /** `web` only. */
    url?: string;
    /** File name, or page title. */
    fileName: string;
    /** Place in the file (e.g. `Page 2`), or the site. */
    label: string;
    snippet: string;
}

/** A file sent with a user message (open chat); `_id` is the id in the `attachments` collection. */
export interface MessageAttachment {
    _id: Types.ObjectId;
    name: string;
    mimeType: string;
    size: number;
}

/** One chat message (A4 `messages`). */
export interface Message {
    _id: Types.ObjectId;
    conversationId: Types.ObjectId;
    role: MessageRole;
    content: string;
    model?: string;
    /** Reasoning level used (assistant messages); absent = the model's default. */
    reasoning?: string;
    sources?: MessageSource[];
    /** User messages of an open chat only. */
    attachments?: MessageAttachment[];
    status: MessageStatus;
    createdAt: Date;
    updatedAt: Date;
}

const SourceSchema = new Schema<MessageSource>(
    {
        n: { type: Number, required: true },
        kind: { type: String, enum: ['file', 'web'], default: 'file' },
        fileId: { type: Schema.Types.ObjectId },
        url: { type: String },
        fileName: { type: String, required: true },
        label: { type: String, required: true },
        snippet: { type: String, default: '' },
    },
    { _id: false },
);

const AttachmentSchema = new Schema<MessageAttachment>({
    _id: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
});

const MessageSchema = new Schema<Message>(
    {
        conversationId: { type: Schema.Types.ObjectId, required: true, index: true },
        role: { type: String, enum: ['user', 'assistant'], required: true },
        content: { type: String, default: '' },
        model: { type: String },
        reasoning: { type: String },
        sources: { type: [SourceSchema], default: undefined },
        attachments: { type: [AttachmentSchema], default: undefined },
        status: { type: String, enum: ['complete', 'partial', 'error'], default: 'complete' },
    },
    { timestamps: true, toJSON: { versionKey: false } },
);

MessageSchema.index({ conversationId: 1, createdAt: 1 });

export const MessageModel = model<Message>('Message', MessageSchema);
