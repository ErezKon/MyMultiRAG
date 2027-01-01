const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
];

/** "just now", "5 minutes ago", "yesterday". Times in the future (clock skew) count as now. */
export function relativeTime(iso: string, now = Date.now()): string {
    const elapsed = now - Date.parse(iso);
    for (const [unit, ms] of UNITS) {
        if (elapsed >= ms) return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.floor(elapsed / ms), unit);
    }
    return 'just now';
}
