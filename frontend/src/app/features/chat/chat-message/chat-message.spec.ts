import { Clipboard } from '@angular/cdk/clipboard';
import { provideHttpClient } from '@angular/common/http';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { NotifyService } from '../../../core/notify/notify.service';
import type { ChatMessageView } from '../chat-session';
import { ChatMessage } from './chat-message';

const sources = [
    { n: 1, fileId: 'f1', fileName: 'חשבון חשמל.pdf', label: 'Page 2', snippet: 'הדוד עבר טיפול…' },
    { n: 2, fileId: 'f2', fileName: 'notes.md', label: 'Document', snippet: 'plate 12-345-67' },
];

describe('ChatMessage', () => {
    let fixture: ComponentFixture<ChatMessage>;
    let el: HTMLElement;
    const clipboard = { copy: vi.fn(() => true) };
    const notify = { info: vi.fn(), error: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                { provide: Clipboard, useValue: clipboard },
                { provide: NotifyService, useValue: notify },
            ],
        });
        fixture = TestBed.createComponent(ChatMessage);
        el = fixture.nativeElement as HTMLElement;
    });

    function render(message: Partial<ChatMessageView>, extra: Record<string, unknown> = {}) {
        fixture.componentRef.setInput('message', { key: 'k', role: 'assistant', content: '', status: 'complete', sources: [], ...message });
        fixture.componentRef.setInput('agentId', 'a1');
        for (const [k, v] of Object.entries(extra)) fixture.componentRef.setInput(k, v);
        fixture.detectChanges();
    }

    it('user message: right-aligned bubble with dir="auto" and plain text', () => {
        render({ role: 'user', content: 'שלום <b>x</b>' });
        expect(el.classList).toContain('user');
        const bubble = el.querySelector('.bubble')!;
        expect(bubble.getAttribute('dir')).toBe('auto');
        expect(bubble.textContent).toBe('שלום <b>x</b>');
        expect(bubble.querySelector('b')).toBeNull();
    });

    it('assistant: markdown, citation links, source chips with download link + snippet tooltip, model', () => {
        render({ content: 'The boiler was serviced [1].', sources, model: 'claude-sonnet-5-5' });
        expect(el.querySelector('app-markdown strong, app-markdown p')).not.toBeNull();
        expect(el.querySelector('a[data-cite="1"]')?.textContent).toBe('1');
        const chips = el.querySelectorAll<HTMLAnchorElement>('a.source');
        expect(chips).toHaveLength(2);
        expect(chips[0].getAttribute('href')).toBe('/api/agents/a1/files/f1/download');
        expect(chips[0].target).toBe('_blank');
        expect(chips[0].rel).toBe('noopener');
        expect(chips[0].querySelector('.name')?.getAttribute('dir')).toBe('auto');
        expect(chips[0].textContent).toContain('חשבון חשמל.pdf');
        expect(chips[0].textContent).toContain('Page 2');
        const tooltip = fixture.debugElement.query(By.css('a.source')).injector.get(MatTooltip);
        expect(tooltip.message).toBe('הדוד עבר טיפול…');
        expect(el.querySelector('.model')?.textContent).toBe('claude-sonnet-5-5');
    });

    it('web sources: the chip links to the page and shows its title and site', () => {
        const web = { n: 1, kind: 'web' as const, url: 'https://nodejs.org/en/blog', fileName: 'Node.js 26', label: 'nodejs.org', snippet: '' };
        const redirect = { ...web, n: 2, url: 'https://vertexaisearch.cloud.google.com/x', fileName: 'ynet.co.il', label: 'ynet.co.il' };
        render({ content: 'See [1].', sources: [web, redirect] }, { agentId: null });
        const chips = el.querySelectorAll<HTMLAnchorElement>('a.source');
        expect(chips[0].getAttribute('href')).toBe('https://nodejs.org/en/blog');
        expect(chips[0].target).toBe('_blank');
        expect(chips[0].querySelector('.name')?.textContent).toBe('Node.js 26');
        expect(chips[0].querySelector('.label')?.textContent).toBe('nodejs.org');
        expect(chips[1].querySelector('.label')).toBeNull(); // the title already is the site
    });

    it('user message with files: names while sending, then the stored attachments', () => {
        render({ role: 'user', content: 'q', files: [new File(['x'], 'a.pdf')] }, { conversationId: 'c1' });
        expect(el.querySelector('app-attachment-chips .pending .name')?.textContent).toBe('a.pdf');
        expect(el.querySelector('.remove')).toBeNull();
        render({ role: 'user', content: 'q', attachments: [{ _id: 'p', name: 'a.pdf', mimeType: 'application/pdf', size: 1 }] });
        expect(el.querySelector('a.stored')?.getAttribute('href')).toBe('/api/conversations/c1/attachments/p/download');
        render({ role: 'user', content: 'q' });
        expect(el.querySelector('app-attachment-chips')).toBeNull();
    });

    it('footer: model label and reasoning level', () => {
        const modelLabels = new Map([['claude-test-1', 'Claude Test 1']]);
        render({ content: 'a', model: 'claude-test-1', reasoning: 'xhigh' }, { modelLabels });
        expect(el.querySelector('.model')?.textContent).toBe('Claude Test 1 · X-High');
        render({ content: 'a', model: 'claude-test-1' });
        expect(el.querySelector('.model')?.textContent).toBe('Claude Test 1');
        render({ content: 'a', model: 'gone', reasoning: 'low' });
        expect(el.querySelector('.model')?.textContent).toBe('gone · Low');
        render({ content: 'a' });
        expect(el.querySelector('.model')).toBeNull();
    });

    it('clicking a citation highlights the matching source chip', () => {
        vi.useFakeTimers();
        render({ content: 'See [2].', sources });
        const link = el.querySelector<HTMLAnchorElement>('a[data-cite="2"]')!;
        const event = new MouseEvent('click', { bubbles: true, cancelable: true });
        link.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        const chip = el.querySelector('[data-source="2"]')!;
        expect(chip.classList).toContain('flash');
        vi.advanceTimersByTime(2000);
        expect(chip.classList).not.toContain('flash');
        vi.useRealTimers();
    });

    it('streaming: shows the tool status line (or "Thinking…"), no copy button yet', () => {
        render({ status: 'streaming' }, { toolStatus: null });
        expect(el.querySelector('.working')?.textContent).toContain('Thinking…');
        fixture.componentRef.setInput('toolStatus', 'Searching documents: boiler');
        fixture.detectChanges();
        expect(el.querySelector('.working')?.textContent).toContain('Searching documents: boiler');
        expect(el.querySelector('button.copy')).toBeNull();
    });

    it('partial and error markers; Retry only when the answer can be retried', () => {
        render({ status: 'partial', content: 'Half' });
        expect(el.querySelector('.marker.partial')?.textContent).toContain('Stopped');

        render({ status: 'error', error: 'The Anthropic API key was rejected', retryText: 'q' });
        expect(el.querySelector('.marker.error')?.textContent).toContain('The Anthropic API key was rejected');
        const retries: string[] = [];
        fixture.componentInstance.retry.subscribe((k) => retries.push(k));
        (el.querySelector('button.retry') as HTMLButtonElement).click();
        expect(retries).toEqual(['k']);

        render({ status: 'error', error: 'The answer could not be generated.' });
        expect(el.querySelector('button.retry')).toBeNull();
    });

    it('copy button copies the raw message text', () => {
        render({ content: '**bold** answer [1]' });
        (el.querySelector('button.copy') as HTMLButtonElement).click();
        expect(clipboard.copy).toHaveBeenCalledWith('**bold** answer [1]');
        expect(notify.info).toHaveBeenCalledWith('Copied to clipboard');
    });
});
