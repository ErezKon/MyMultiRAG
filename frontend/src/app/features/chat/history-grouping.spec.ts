import type { ConversationSummary } from '../../core/models';
import { groupConversations, groupLabel, relativeTime } from './history-grouping';

/** Local time helper: `at(2026, 12, 20, 14, 30)`. */
const at = (y: number, mo: number, d: number, h = 12, mi = 0): Date => new Date(y, mo - 1, d, h, mi);
const row = (id: string, when: Date): ConversationSummary => ({
    _id: id,
    agentId: 'a',
    agentName: 'House',
    model: 'm',
    title: id,
    lastMessageAt: when.toISOString(),
});

describe('history grouping', () => {
    const now = at(2026, 12, 20, 9, 15);

    it('labels by local calendar day: Today / Yesterday / Previous 7 days / Older', () => {
        expect(groupLabel(at(2026, 12, 20, 0, 0), now)).toBe('Today');
        expect(groupLabel(at(2026, 12, 20, 23, 0), now)).toBe('Today'); // future (clock skew) → Today
        expect(groupLabel(at(2026, 12, 19, 23, 59), now)).toBe('Yesterday');
        expect(groupLabel(at(2026, 12, 19, 0, 0), now)).toBe('Yesterday');
        expect(groupLabel(at(2026, 12, 18, 23, 59), now)).toBe('Previous 7 days');
        expect(groupLabel(at(2026, 12, 13, 0, 0), now)).toBe('Previous 7 days');
        expect(groupLabel(at(2026, 12, 12, 23, 59), now)).toBe('Older');
        expect(groupLabel(at(2025, 1, 1), now)).toBe('Older');
    });

    it('groups in fixed order, newest first inside a group, and leaves out empty groups', () => {
        const groups = groupConversations(
            [
                row('old', at(2026, 11, 1)),
                row('today-early', at(2026, 12, 20, 8)),
                row('week', at(2026, 12, 15)),
                row('today-late', at(2026, 12, 20, 9)),
            ],
            now,
        );
        expect(groups.map((g) => g.label)).toEqual(['Today', 'Previous 7 days', 'Older']);
        expect(groups[0].items.map((c) => c._id)).toEqual(['today-late', 'today-early']);
        expect(groups[1].items.map((c) => c._id)).toEqual(['week']);
    });

    it('returns no groups for an empty list', () => {
        expect(groupConversations([], now)).toEqual([]);
    });

    it('works across a month/year boundary', () => {
        const jan1 = at(2027, 1, 1, 10);
        expect(groupLabel(at(2026, 12, 31, 22), jan1)).toBe('Yesterday');
        expect(groupLabel(at(2026, 12, 26), jan1)).toBe('Previous 7 days');
    });

    it('relative time', () => {
        expect(relativeTime(at(2026, 12, 20, 9, 14, ).toISOString(), now)).toBe('1 min ago');
        expect(relativeTime(new Date(now.getTime() - 20_000).toISOString(), now)).toBe('just now');
        expect(relativeTime(at(2026, 12, 20, 6, 0).toISOString(), now)).toBe('3 h ago');
        expect(relativeTime(at(2026, 12, 19, 22, 0).toISOString(), now)).toBe('Yesterday');
        expect(relativeTime(at(2026, 12, 16, 22, 0).toISOString(), now)).toBe('4 days ago');
        expect(relativeTime(at(2026, 3, 12).toISOString(), now)).toBe('12 Mar');
        expect(relativeTime(at(2025, 3, 12).toISOString(), now)).toBe('12 Mar 2025');
        expect(relativeTime('not a date', now)).toBe('');
    });
});
