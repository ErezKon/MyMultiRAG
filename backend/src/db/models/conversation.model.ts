import { Schema, model, type Types } from 'mongoose';

/** A chat conversation, private to `userEmail` (A4 `conversations`). */
export interface Conversation {
    _id: Types.ObjectId;
    userEmail: string;
    /** `null` = open chat (no agent, no documents). */
    agentId: Types.ObjectId | null;
    /** Snapshot of the agent name at creation time; `''` for an open chat. */
    agentName: string;
    model: string;
    /** Chosen reasoning level; `null` = the model's default. */
    reasoning: string | null;
    /** Provider web search (open chat only). */
    webSearch: boolean;
    title: string;
    lastMessageAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const ConversationSchema = new Schema<Conversation>(
    {
        userEmail: { type: String, required: true, lowercase: true, index: true },
        agentId: { type: Schema.Types.ObjectId, default: null, index: true },
        agentName: { type: String, default: '' },
        model: { type: String, required: true },
        reasoning: { type: String, default: null },
        webSearch: { type: Boolean, default: false },
        title: { type: String, default: 'New chat', trim: true, maxlength: 200 },
        lastMessageAt: { type: Date, default: () => new Date() },
    },
    { timestamps: true, toJSON: { versionKey: false } },
);

ConversationSchema.index({ userEmail: 1, lastMessageAt: -1 });

export const ConversationModel = model<Conversation>('Conversation', ConversationSchema);
