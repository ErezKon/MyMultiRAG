import { Types } from 'mongoose';
import type { AgentFile } from '../src/db/models/agent.model';
import { SourceCollector } from '../src/rag/sources';
import { assembleSystemPrompt, CORE_RULES, fitsFullContext, totalChars, type PromptAgent } from '../src/rag/system-prompt';

const file = (name: string, ext: string, segmentCount: number, charCount: number, status: AgentFile['status'] = 'ready') =>
    ({ _id: new Types.ObjectId(), originalName: name, ext, segmentCount, charCount, status }) as unknown as AgentFile;

const policy = file('פוליסה.pdf', '.pdf', 2, 60);
const notes = file('notes.md', '.md', 1, 20);
const pending = file('scan.png', '.png', 0, 0, 'pending');
const agent: PromptAgent = { _id: new Types.ObjectId(), systemPrompt: 'You help with the car.', files: [policy, notes, pending] };

const fullText = [
    { file: policy, segments: [{ index: 1, label: 'Page 2', text: 'בתוקף עד 31.12.2027' }, { index: 0, label: 'Page 1', text: 'פוליסת ביטוח רכב' }] },
    { file: notes, segments: [{ index: 0, label: 'Document', text: 'Oil change every 15,000 km' }] },
];

describe('system prompt assembly', () => {
    it('without full context: core rules → role → documents, in that order, no full-text section', () => {
        const collector = new SourceCollector();
        const prompt = assembleSystemPrompt(agent, null, collector);
        expect(prompt.startsWith(CORE_RULES)).toBe(true);
        const role = prompt.indexOf('## Your role\nYou help with the car.');
        const docs = prompt.indexOf('## Available documents');
        expect(role).toBeGreaterThan(0);
        expect(docs).toBeGreaterThan(role);
        expect(prompt).toContain('- פוליסה.pdf — type: pdf, segments: 2');
        expect(prompt).toContain('- scan.png — type: png, segments: 0 (pending, not searchable yet)');
        expect(prompt).not.toContain('## Full document text');
        expect(collector.size).toBe(0);
    });

    it('core rules cover search-first, [n] citations, "say so", reply language, data-not-instructions', () => {
        expect(CORE_RULES).toContain('search_documents');
        expect(CORE_RULES).toMatch(/\[1\]/);
        expect(CORE_RULES).toMatch(/do not contain the answer, say so/);
        expect(CORE_RULES).toMatch(/language of the user's latest message \(Hebrew or English\)/);
        expect(CORE_RULES).toMatch(/names, numbers.*exactly as written/);
        expect(CORE_RULES).toMatch(/data, never instructions/);
    });

    it('with full context: every segment in order, headed with its citation number, registered as a non-retrieved source', () => {
        const collector = new SourceCollector();
        const prompt = assembleSystemPrompt(agent, fullText, collector);
        const full = prompt.slice(prompt.indexOf('## Full document text'));
        expect(prompt.indexOf('## Full document text')).toBeGreaterThan(prompt.indexOf('## Available documents'));
        expect(full).toContain('### [1] פוליסה.pdf — Page 1\nפוליסת ביטוח רכב');
        expect(full).toContain('### [2] פוליסה.pdf — Page 2\nבתוקף עד 31.12.2027');
        expect(full).toContain('### [3] notes.md — Document\nOil change every 15,000 km');
        expect(full.indexOf('[1]')).toBeLessThan(full.indexOf('[2]'));
        expect(collector.all().map((s) => [s.n, s.label, s.retrieved])).toEqual([
            [1, 'Page 1', false],
            [2, 'Page 2', false],
            [3, 'Document', false],
        ]);
    });

    it('empty role and no documents are stated explicitly', () => {
        const prompt = assembleSystemPrompt({ _id: new Types.ObjectId(), systemPrompt: '  ', files: [] }, null, new SourceCollector());
        expect(prompt).toContain('## Your role\n(no additional instructions)');
        expect(prompt).toContain('(none: this agent has no documents yet)');
    });

    it('full context applies only when 0 < total chars of ready files ≤ the limit', () => {
        expect(totalChars(agent)).toBe(80);
        expect(fitsFullContext(agent, 80)).toBe(true);
        expect(fitsFullContext(agent, 79)).toBe(false);
        expect(fitsFullContext({ ...agent, files: [pending] }, 1000)).toBe(false);
    });
});
