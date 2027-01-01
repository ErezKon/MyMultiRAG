import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import type { Agent, Provider } from '../../../core/models';
import { modelOption } from '../../../core/models/model-option.fixture';
import { ChatHeader } from './chat-header';

const agent = (id: string, name: string, files: number): Agent =>
    ({ _id: id, name, description: '', systemPrompt: '', createdAt: '', updatedAt: '', files: Array(files).fill({}) }) as Agent;

const providers: Provider[] = [
    { id: 'anthropic', label: 'Anthropic', models: [modelOption('claude-sonnet-5-5')] },
    { id: 'openai', label: 'OpenAI', models: [modelOption('gpt-x'), modelOption('gpt-y')] },
];

describe('ChatHeader', () => {
    let fixture: ComponentFixture<ChatHeader>;
    let el: HTMLElement;

    beforeEach(() => {
        fixture = TestBed.createComponent(ChatHeader);
        el = fixture.nativeElement as HTMLElement;
    });

    function set(inputs: Record<string, unknown>) {
        for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
        fixture.detectChanges();
    }

    it('agent select lists every agent with its file count and emits the choice', async () => {
        set({ agents: [agent('a1', 'בית', 3), agent('a2', 'Car', 1)], agentId: 'a1', providers, model: 'gpt-x' });
        const changes: (string | null)[] = [];
        fixture.componentInstance.agentChange.subscribe((id) => changes.push(id));
        const loader = TestbedHarnessEnvironment.loader(fixture);
        const [agentSelect] = await loader.getAllHarnesses(MatSelectHarness);
        expect(await agentSelect.getValueText()).toBe('בית · 3 files');
        await agentSelect.open();
        const options = await agentSelect.getOptions();
        expect(await Promise.all(options.map((o) => o.getText()))).toEqual(['Open chat · no documents', 'בית · 3 files', 'Car · 1 file']);
        await options[2].click();
        await agentSelect.clickOptions({ text: /Open chat/ });
        expect(changes).toEqual(['a2', null]);
    });

    it('model picker: shows the selected model and emits the choice', async () => {
        set({ agents: [agent('a1', 'Car', 0)], agentId: 'a1', providers, model: 'claude-sonnet-5-5' });
        const changes: string[] = [];
        fixture.componentInstance.modelChange.subscribe((id) => changes.push(id));
        const picker = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatAutocompleteHarness);
        expect(await picker.getValue()).toBe('claude-sonnet-5-5');
        await picker.focus();
        await picker.selectOption({ text: /gpt-y/ });
        expect(changes).toEqual(['gpt-y']);
    });

    it('reasoning select: hidden without levels; otherwise Default + levels, emitting null for Default', async () => {
        set({ agents: [agent('a1', 'Car', 0)], agentId: 'a1', providers, model: 'gpt-x' });
        const loader = TestbedHarnessEnvironment.loader(fixture);
        expect(await loader.getAllHarnesses(MatSelectHarness)).toHaveLength(1);

        set({ reasoningLevels: ['low', 'xhigh'], reasoning: null });
        const changes: (string | null)[] = [];
        fixture.componentInstance.reasoningChange.subscribe((level) => changes.push(level));
        const reasoning = (await loader.getAllHarnesses(MatSelectHarness))[1];
        expect(await reasoning.getValueText()).toBe('Default');
        await reasoning.open();
        expect(await Promise.all((await reasoning.getOptions()).map((o) => o.getText()))).toEqual(['Default', 'Low', 'X-High']);
        await reasoning.clickOptions({ text: 'X-High' });
        set({ reasoning: 'xhigh' });
        expect(await reasoning.getValueText()).toBe('X-High');
        await reasoning.clickOptions({ text: 'Default' });
        expect(changes).toEqual(['xhigh', null]);
    });

    it('open chat is selectable without agents', async () => {
        set({ agents: null, providers, agentId: undefined });
        const agentSelect = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatSelectHarness);
        expect(await agentSelect.isDisabled()).toBe(true); // still loading
        set({ agents: [], agentId: null });
        expect(await agentSelect.isDisabled()).toBe(false);
        expect(await agentSelect.getValueText()).toBe('Open chat');
    });

    it('no agents → hint; New chat and the history toggle emit', () => {
        set({ agents: [], providers, showHistoryToggle: true });
        expect(el.textContent).toContain('No agents yet');
        let newChats = 0;
        let toggles = 0;
        fixture.componentInstance.newChat.subscribe(() => newChats++);
        fixture.componentInstance.toggleHistory.subscribe(() => toggles++);
        (el.querySelector('button.new-chat') as HTMLButtonElement).click();
        (el.querySelector('button[aria-label="Show history"]') as HTMLButtonElement).click();
        expect([newChats, toggles]).toEqual([1, 1]);
    });
});
