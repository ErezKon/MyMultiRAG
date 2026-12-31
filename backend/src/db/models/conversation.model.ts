import { Schema, model, type Types } from 'mongoose';

/** A chat conversation, private to `userEmail` (A4 `conversations`). */
export interface Conversation {
    _id: Types.ObjectId;
    userEmail: string;
    agentId: Types.ObjectId;
    /** Snapshot of the agent name at creation time. */
    agentName: string;
    model: string;
    title: string;
    lastMessageAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const ConversationSchema = new Schema<Conversation>(
    {
        userEmail: { type: String, required: true, lowercase: true, index: true },
        agentId: { type: Schema.Types.ObjectId, required: true, index: true },
        agentName: { type: String, required: true },
        model: { type: String, required: true },
        title: { type: String, default: 'New chat', trim: true, maxlength: 200 },
        lastMessageAt: { type: Date, default: () => new Date() },
    },
    { timestamps: true, toJSON: { versionKey: false } },
);

ConversationSchema.index({ userEmail: 1, lastMessageAt: -1 });

export const ConversationModel = model<Conversation>('Conversation', ConversationSchema);
