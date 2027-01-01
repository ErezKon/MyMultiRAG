import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ChatMessageView } from '../chat-session';
import { MessageList } from './message-list';

const msg = (key: string, role: 'user' | 'assistant', content: string, status: ChatMessageView['status'] = 'complete'): ChatMessageView =>
    ({ key, role, content, status, sources: [] });

describe('MessageList', () => {
    let fixture: ComponentFixture<MessageList>;
    let host: HTMLElement;
    const metrics = { scrollHeight: 2000, clientHeight: 500 };

    beforeEach(() => {
        fixture = TestBed.createComponent(MessageList);
        host = fixture.nativeElement as HTMLElement;
        // jsdom has no layout: fake the scroll geometry.
        Object.defineProperty(host, 'scrollHeight', { get: () => metrics.scrollHeight, configurable: true });
        Object.defineProperty(host, 'clientHeight', { get: () => metrics.clientHeight, configurable: true });
    });

    function show(messages: ChatMessageView[], toolStatus: string | null = null) {
        fixture.componentRef.setInput('messages', messages);
        fixture.componentRef.setInput('toolStatus', toolStatus);
        fixture.detectChanges();
    }

    it('renders one app-chat-message per message, tool status only on the last', () => {
        show([msg('1', 'user', 'q'), msg('2', 'assistant', '', 'streaming')], 'Searching documents: x');
        const items = host.querySelectorAll('app-chat-message');
        expect(items).toHaveLength(2);
        expect(items[1].textContent).toContain('Searching documents: x');
    });

    it('passes the model labels down', () => {
        fixture.componentRef.setInput('modelLabels', new Map([['m1', 'Model One']]));
        show([{ ...msg('1', 'assistant', 'a'), model: 'm1' }]);
        expect(host.querySelector('.model')?.textContent).toBe('Model One');
    });

    it('follows new text while at the bottom', () => {
        show([msg('1', 'user', 'q')]);
        expect(host.scrollTop).toBe(2000);
        metrics.scrollHeight = 2600;
        show([msg('1', 'user', 'q'), msg('2', 'assistant', 'long answer')]);
        expect(host.scrollTop).toBe(2600);
    });

    it('pauses auto-scroll when the user scrolls up, and resumes with "Jump to latest"', () => {
        metrics.scrollHeight = 2000;
        show([msg('1', 'user', 'q'), msg('2', 'assistant', 'a', 'streaming')]);
        host.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
        host.scrollTop = 300; // scrolled up: 2000 - 300 - 500 = 1200 px from the bottom
        host.dispatchEvent(new Event('scroll'));
        fixture.detectChanges();
        metrics.scrollHeight = 2400;
        show([msg('1', 'user', 'q'), msg('2', 'assistant', 'a longer', 'streaming')]);
        expect(host.scrollTop).toBe(300);

        const jump = host.querySelector('button.jump') as HTMLButtonElement;
        expect(jump).not.toBeNull();
        jump.click();
        fixture.detectChanges();
        expect(host.scrollTop).toBe(2400);
        expect(host.querySelector('button.jump')).toBeNull();
    });

    it('re-enables auto-scroll when the user scrolls back to the bottom', () => {
        metrics.scrollHeight = 2000;
        show([msg('1', 'user', 'q')]);
        host.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }));
        host.scrollTop = 0;
        host.dispatchEvent(new Event('scroll'));
        expect(host.querySelector('button.jump')).toBeNull(); // not rendered until change detection
        fixture.detectChanges();
        expect(host.querySelector('button.jump')).not.toBeNull();
        host.scrollTop = 1480; // 20 px from the bottom
        host.dispatchEvent(new Event('scroll'));
        metrics.scrollHeight = 2200;
        show([msg('1', 'user', 'q'), msg('2', 'assistant', 'a')]);
        expect(host.scrollTop).toBe(2200);
    });

    it('a scroll caused by reflow (no user input) keeps the view pinned to the bottom', () => {
        metrics.scrollHeight = 2000;
        show([msg('1', 'user', 'q')]);
        host.scrollTop = 900; // e.g. browser scroll anchoring after a window resize
        host.dispatchEvent(new Event('scroll'));
        expect(host.scrollTop).toBe(2000);
        fixture.detectChanges();
        expect(host.querySelector('button.jump')).toBeNull();
    });

    it('a scrollbar drag (pointerdown) counts as the user scrolling', () => {
        metrics.scrollHeight = 2000;
        show([msg('1', 'user', 'q')]);
        host.dispatchEvent(new Event('pointerdown'));
        host.scrollTop = 100;
        host.dispatchEvent(new Event('scroll'));
        expect(host.scrollTop).toBe(100);
    });

    it('forwards retry from a message', () => {
        show([msg('1', 'user', 'q'), { ...msg('2', 'assistant', '', 'error'), retryText: 'q', error: 'x' }]);
        const retries: string[] = [];
        fixture.componentInstance.retry.subscribe((k) => retries.push(k));
        (host.querySelector('button.retry') as HTMLButtonElement).click();
        expect(retries).toEqual(['2']);
    });
});

describe('MessageList resize', () => {
    it('re-pins to the bottom when the content grows without a new message (ResizeObserver)', () => {
        let callback: (() => void) | null = null;
        const observed: Element[] = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(cb: () => void) { callback = cb; }
            observe(el: Element) { observed.push(el); }
            disconnect() { /* noop */ }
        });
        const fixture = TestBed.createComponent(MessageList);
        const host = fixture.nativeElement as HTMLElement;
        let height = 1000;
        Object.defineProperty(host, 'scrollHeight', { get: () => height, configurable: true });
        Object.defineProperty(host, 'clientHeight', { get: () => 400, configurable: true });
        fixture.componentRef.setInput('messages', [{ key: '1', role: 'user', content: 'q', status: 'complete', sources: [] }]);
        fixture.detectChanges();
        expect(observed).toHaveLength(2);
        height = 1700; // e.g. the window became narrower and the text wraps more
        callback!();
        expect(host.scrollTop).toBe(1700);
        fixture.destroy();
        vi.unstubAllGlobals();
    });
});
