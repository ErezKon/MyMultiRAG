import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import type { Provider } from '../../../core/models';
import { modelOption } from '../../../core/models/model-option.fixture';
import { ModelPicker } from './model-picker';

const PROVIDERS: Provider[] = [
    {
        id: 'openai',
        label: 'OpenAI',
        models: [
            modelOption('gpt-test-a', {
                label: 'GPT Test A',
                pricing: { input: 2, output: 10 },
                reasoning: { kind: 'effort', levels: ['low', 'high'] },
                input: { image: true, pdf: true },
                webSearch: true,
                status: 'beta',
            }),
            modelOption('gpt-old', { label: 'Old One', status: 'deprecated' }),
        ],
    },
    { id: 'anthropic', label: 'Anthropic', models: [modelOption('claude-test-b', { label: 'Claude Test B' })] },
];

describe('ModelPicker', () => {
    let fixture: ComponentFixture<ModelPicker>;
    let picker: MatAutocompleteHarness;
    let changes: string[];

    async function render(providers: Provider[] | null = PROVIDERS, model: string | null = 'claude-test-b') {
        fixture = TestBed.createComponent(ModelPicker);
        fixture.componentRef.setInput('providers', providers);
        fixture.componentRef.setInput('model', model);
        changes = [];
        fixture.componentInstance.modelChange.subscribe((id) => changes.push(id));
        picker = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatAutocompleteHarness);
    }
    /** Focus first: like a real browser, this lets the text clear before the first key. */
    async function search(text: string): Promise<void> {
        await picker.focus();
        await picker.enterText(text);
    }
    const ids = async () => {
        await picker.getOptions();
        return Array.from(document.querySelectorAll('mat-option .id')).map((e) => e.textContent);
    };

    it('shows the selected label; focusing clears the text and lists every model by provider', async () => {
        await render();
        expect(await picker.getValue()).toBe('Claude Test B');
        await picker.focus();
        expect(await picker.isOpen()).toBe(true);
        expect(await picker.getValue()).toBe('');
        const groups = await picker.getOptionGroups();
        expect(await Promise.all(groups.map((g) => g.getLabelText()))).toEqual(['OpenAI', 'Anthropic']);
        expect(await ids()).toEqual(['gpt-test-a', 'gpt-old', 'claude-test-b']);
        expect(document.querySelector('mat-option.current .id')?.textContent).toBe('claude-test-b');
    });

    it('an option shows price and badges', async () => {
        await render();
        await picker.focus();
        const [first, second] = await picker.getOptions();
        const text = await first.getText();
        for (const part of ['GPT Test A', 'gpt-test-a', '$2 / $10', 'Reasoning', 'Image', 'PDF', 'Web', 'Beta']) expect(text).toContain(part);
        const old = await second.getText();
        expect(old).toContain('—');
        expect(old).toContain('Deprecated');
        expect(old).not.toContain('Reasoning');
    });

    it('typing filters by label or id, ignoring case', async () => {
        await render();
        await search('GPT-');
        expect(await ids()).toEqual(['gpt-test-a', 'gpt-old']);
        await picker.clear();
        await picker.enterText('old one');
        expect(await ids()).toEqual(['gpt-old']);
        expect(changes).toEqual([]);
    });

    it('choosing emits the id and shows its label at once; the same model again emits nothing', async () => {
        await render();
        await search('test a');
        await picker.selectOption({ text: /GPT Test A/ });
        expect(changes).toEqual(['gpt-test-a']);
        expect(await picker.getValue()).toBe('GPT Test A');
        expect(await picker.isOpen()).toBe(false);

        fixture.componentRef.setInput('model', 'gpt-test-a');
        await picker.blur();
        await picker.focus();
        expect(await ids()).toHaveLength(3); // the filter is gone
        await picker.selectOption({ text: /GPT Test A/ });
        expect(changes).toEqual(['gpt-test-a']);
        expect(await picker.getValue()).toBe('GPT Test A');
    });

    it('closing without a choice restores the label, also when nothing matched', async () => {
        await render();
        await search('zzz');
        const options = await picker.getOptions();
        expect(await Promise.all(options.map((o) => o.getText()))).toEqual(['No model matches “zzz”.']);
        await picker.blur();
        document.body.click();
        expect(await picker.isOpen()).toBe(false);
        expect(await picker.getValue()).toBe('Claude Test B');
        expect(changes).toEqual([]);
    });

    it('follows a model set from outside', async () => {
        await render();
        fixture.componentRef.setInput('model', 'gpt-old');
        expect(await picker.getValue()).toBe('Old One');
    });

    it('no providers: disabled, with a hint; still loading: disabled, no hint', async () => {
        await render([], null);
        expect(await picker.isDisabled()).toBe(true);
        expect((fixture.nativeElement as HTMLElement).querySelector('.no-provider')?.textContent?.trim()).toBe(
            'No model is available. Check the provider API keys, then refresh on the Models page.',
        );
        await render(null, null);
        expect(await picker.isDisabled()).toBe(true);
        expect((fixture.nativeElement as HTMLElement).querySelector('.no-provider')).toBeNull();
    });
});
