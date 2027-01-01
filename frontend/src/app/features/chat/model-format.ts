/** Pure helpers that show and filter the model list (model picker, answer footer, Models page). */
import type { ModelPricing, Provider } from '../../core/models';

const LEVEL_LABELS: ReadonlyMap<string, string> = new Map([
    ['none', 'None'],
    ['minimal', 'Minimal'],
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['xhigh', 'X-High'],
    ['max', 'Max'],
    ['off', 'Off'],
]);

/** `2` → "$2", `0.0375` → "$0.0375"; up to 3 significant decimals. "—" when unknown. */
export function formatUsd(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return `$${Number(value >= 1 ? value.toFixed(3) : value.toPrecision(3))}`;
}

/** "$2 / $10": USD per 1M input / output tokens. "—" when unknown. */
export function formatPrice(pricing: ModelPricing | null): string {
    return pricing ? `${formatUsd(pricing.input)} / ${formatUsd(pricing.output)}` : '—';
}

/** `1000000` → "1M", `200000` → "200K", `8192` → "8.2K". "—" when unknown. */
export function formatTokens(n: number | null): string {
    if (n === null) return '—';
    if (n < 1000) return String(n);
    const thousands = Number((n / 1000).toFixed(n < 100_000 ? 1 : 0));
    return thousands < 1000 ? `${thousands}K` : `${Number((n / 1_000_000).toFixed(2))}M`;
}

/** Display name of a reasoning level; an unknown level is shown as it is. */
export function levelLabel(level: string): string {
    return LEVEL_LABELS.get(level) ?? level;
}

/** Models whose label or id contains `query` (case-insensitive); providers without a match are left out. */
export function filterProviders(providers: Provider[], query: string): Provider[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return providers;
    return providers
        .map((p) => ({ ...p, models: p.models.filter((m) => `${m.label}\n${m.id}`.toLowerCase().includes(needle)) }))
        .filter((p) => p.models.length > 0);
}
