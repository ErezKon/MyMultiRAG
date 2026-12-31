import type { ConversationSummary } from '../../core/models';

export type HistoryGroupLabel = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';

export interface HistoryGroup {
    label: HistoryGroupLabel;
    items: ConversationSummary[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LABELS: readonly HistoryGroupLabel[] = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];

/** Local midnight of `date`'s day, `offset` days later (negative = earlier). DST-safe. */
function startOfDay(date: Date, offset = 0): number {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime();
}

/** Which bucket a timestamp falls into, by local calendar day (future times count as Today). */
export function groupLabel(at: Date, now: Date): HistoryGroupLabel {
    const time = at.getTime();
    if (time >= startOfDay(now)) return 'Today';
    if (time >= startOfDay(now, -1)) return 'Yesterday';
    if (time >= startOfDay(now, -7)) return 'Previous 7 days';
    return 'Older';
}

/**
 * Group conversations into *Today / Yesterday / Previous 7 days / Older* (newest first inside each
 * group); empty groups are left out.
 */
export function groupConversations(items: readonly ConversationSummary[], now: Date = new Date()): HistoryGroup[] {
    const sorted = [...items].sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
    const buckets = new Map<HistoryGroupLabel, ConversationSummary[]>();
    for (const item of sorted) {
        const label = groupLabel(new Date(item.lastMessageAt), now);
        const bucket = buckets.get(label) ?? [];
        bucket.push(item);
        buckets.set(label, bucket);
    }
    return LABELS.filter((label) => buckets.has(label)).map((label) => ({ label, items: buckets.get(label)! }));
}

/** Short English relative time: "just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", "12 Mar", "12 Mar 2025". */
export function relativeTime(iso: string, now: Date = new Date()): string {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return '';
    const diff = now.getTime() - at.getTime();
    if (diff < 60_000) return 'just now';
    if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} min ago`;
    if (at.getTime() >= startOfDay(now)) return `${Math.floor(diff / (60 * 60_000))} h ago`;
    if (at.getTime() >= startOfDay(now, -1)) return 'Yesterday';
    const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
    if (days < 7) return `${days} days ago`;
    return at.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    });
}
