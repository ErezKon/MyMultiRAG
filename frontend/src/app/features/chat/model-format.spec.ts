import { modelOption } from '../../core/models/model-option.fixture';
import type { Provider } from '../../core/models';
import { filterProviders, formatPrice, formatTokens, formatUsd, levelLabel } from './model-format';

describe('model-format', () => {
    it.each([
        [{ input: 2, output: 10 }, '$2 / $10'],
        [{ input: 0.075, output: 0.3 }, '$0.075 / $0.3'],
        [{ input: 0.0375, output: 1.25 }, '$0.0375 / $1.25'],
        [{ input: 112.5, output: 1000 }, '$112.5 / $1000'],
        [{ input: 0, output: 0 }, '$0 / $0'],
        [null, '—'],
    ])('formatPrice(%o) → %s', (pricing, text) => expect(formatPrice(pricing)).toBe(text));

    it('formatUsd: unknown → dash', () => {
        expect(formatUsd(undefined)).toBe('—');
        expect(formatUsd(null)).toBe('—');
    });

    it.each([
        [1_000_000, '1M'],
        [1_048_576, '1.05M'],
        [999_950, '1M'],
        [200_000, '200K'],
        [131_072, '131K'],
        [8192, '8.2K'],
        [512, '512'],
        [null, '—'],
    ])('formatTokens(%s) → %s', (n, text) => expect(formatTokens(n)).toBe(text));

    it('levelLabel: every known level; unknown ones unchanged', () => {
        const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'off', 'ultra', 'constructor'];
        expect(levels.map(levelLabel)).toEqual(['None', 'Minimal', 'Low', 'Medium', 'High', 'X-High', 'Max', 'Off', 'ultra', 'constructor']);
    });

    it('filterProviders: label or id, any case; empty groups are dropped', () => {
        const providers: Provider[] = [
            { id: 'openai', label: 'OpenAI', models: [modelOption('gpt-a', { label: 'GPT A' }), modelOption('gpt-b', { label: 'Bee' })] },
            { id: 'anthropic', label: 'Anthropic', models: [modelOption('claude-x', { label: 'Claude X' })] },
        ];
        const ids = (query: string) => filterProviders(providers, query).map((p) => [p.id, ...p.models.map((m) => m.id)]);
        expect(filterProviders(providers, '  ')).toBe(providers);
        expect(ids(' BEE ')).toEqual([['openai', 'gpt-b']]);
        expect(ids('GPT-')).toEqual([['openai', 'gpt-a', 'gpt-b']]);
        expect(ids('x')).toEqual([['anthropic', 'claude-x']]);
        expect(ids('nothing')).toEqual([]);
    });
});
