import { Schema, model, type Types } from 'mongoose';

export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'complete' | 'partial' | 'error';

/** A cited source attached to an assistant message. */
export interface MessageSource {
    n: number;
    fileId: Types.ObjectId;
    fileName: string;
    label: string;
    snippet: string;
}

/** One chat message (A4 `messages`). */
export interface Message {
    _id: Types.ObjectId;
    conversationId: Types.ObjectId;
    role: MessageRole;
    content: string;
    model?: string;
    sources?: MessageSource[];
    status: MessageStatus;
    createdAt: Date;
    updatedAt: Date;
}

const SourceSchema = new Schema<MessageSource>(
    {
        n: { type: Number, required: true },
        fileId: { type: Schema.Types.ObjectId, required: true },
        fileName: { type: String, required: true },
        label: { type: String, required: true },
        snippet: { type: String, default: '' },
    },
    { _id: false },
);

const MessageSchema = new Schema<Message>(
    {
        conversationId: { type: Schema.Types.ObjectId, required: true, index: true },
        role: { type: String, enum: ['user', 'assistant'], required: true },
        content: { type: String, default: '' },
        model: { type: String },
        sources: { type: [SourceSchema], default: undefined },
        status: { type: String, enum: ['complete', 'partial', 'error'], default: 'complete' },
    },
    { timestamps: true, toJSON: { versionKey: false } },
);

MessageSchema.index({ conversationId: 1, createdAt: 1 });

export const MessageModel = model<Message>('Message', MessageSchema);
