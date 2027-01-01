import { relativeTime } from './relative-time';

describe('relativeTime', () => {
    const now = Date.parse('2026-12-31T12:00:00Z');

    it.each([
        ['2026-12-31T11:59:30Z', 'just now'],
        ['2026-12-31T12:05:00Z', 'just now'],
        ['2026-12-31T11:59:00Z', '1 minute ago'],
        ['2026-12-31T11:01:00Z', '59 minutes ago'],
        ['2026-12-31T09:30:00Z', '2 hours ago'],
        ['2026-12-30T11:00:00Z', 'yesterday'],
        ['2026-12-26T12:00:00Z', '5 days ago'],
    ])('%s → %s', (iso, text) => expect(relativeTime(iso, now)).toBe(text));
});
