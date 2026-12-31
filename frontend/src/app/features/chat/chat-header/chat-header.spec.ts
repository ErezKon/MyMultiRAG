import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import type { Agent, Provider } from '../../../core/models';
import { ChatHeader } from './chat-header';

const agent = (id: string, name: string, files: number): Agent =>
    ({ _id: id, name, description: '', systemPrompt: '', createdAt: '', updatedAt: '', files: Array(files).fill({}) }) as Agent;

const providers: Provider[] = [
    { id: 'anthropic', label: 'Anthropic', models: [{ id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' }] },
    { id: 'openai', label: 'OpenAI', models: [{ id: 'gpt-x', label: 'gpt-x' }, { id: 'gpt-y', label: 'gpt-y' }] },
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
        const changes: string[] = [];
        fixture.componentInstance.agentChange.subscribe((id) => changes.push(id));
        const loader = TestbedHarnessEnvironment.loader(fixture);
        const [agentSelect] = await loader.getAllHarnesses(MatSelectHarness);
        expect(await agentSelect.getValueText()).toBe('בית · 3 files');
        await agentSelect.open();
        const options = await agentSelect.getOptions();
        expect(await Promise.all(options.map((o) => o.getText()))).toEqual(['בית · 3 files', 'Car · 1 file']);
        await options[1].click();
        expect(changes).toEqual(['a2']);
    });

    it('model select is grouped by provider and emits the choice', async () => {
        set({ agents: [agent('a1', 'Car', 0)], agentId: 'a1', providers, model: 'claude-sonnet-5-5' });
        const changes: string[] = [];
        fixture.componentInstance.modelChange.subscribe((id) => changes.push(id));
        const loader = TestbedHarnessEnvironment.loader(fixture);
        const modelSelect = (await loader.getAllHarnesses(MatSelectHarness))[1];
        await modelSelect.open();
        const groups = await modelSelect.getOptionGroups();
        expect(await Promise.all(groups.map((g) => g.getLabelText()))).toEqual(['Anthropic', 'OpenAI']);
        await modelSelect.clickOptions({ text: 'gpt-y' });
        expect(changes).toEqual(['gpt-y']);
    });

    it('no provider configured → model select disabled with an explanation', async () => {
        set({ agents: [agent('a1', 'Car', 0)], agentId: 'a1', providers: [], model: null });
        const modelSelect = (await TestbedHarnessEnvironment.loader(fixture).getAllHarnesses(MatSelectHarness))[1];
        expect(await modelSelect.isDisabled()).toBe(true);
        expect(el.querySelector('.no-provider')?.textContent).toContain('No model provider is configured');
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
