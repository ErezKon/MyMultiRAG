import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ChatComposer } from './chat-composer';

describe('ChatComposer', () => {
    let fixture: ComponentFixture<ChatComposer>;
    let el: HTMLElement;
    let sent: string[];
    let stops: number;

    beforeEach(() => {
        fixture = TestBed.createComponent(ChatComposer);
        el = fixture.nativeElement as HTMLElement;
        sent = [];
        stops = 0;
        fixture.componentInstance.send.subscribe((t) => sent.push(t));
        fixture.componentInstance.stop.subscribe(() => stops++);
        fixture.detectChanges();
    });

    const textarea = () => el.querySelector('textarea') as HTMLTextAreaElement;
    const type = (value: string) => {
        textarea().value = value;
        textarea().dispatchEvent(new Event('input'));
        fixture.detectChanges();
    };
    const key = (init: KeyboardEventInit) => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init });
        textarea().dispatchEvent(event);
        fixture.detectChanges();
        return event;
    };

    it('textarea is dir="auto" and autosizing; Send is disabled while empty', () => {
        expect(textarea().getAttribute('dir')).toBe('auto');
        expect(textarea().hasAttribute('cdktextareaautosize')).toBe(true);
        expect((el.querySelector('button.send') as HTMLButtonElement).disabled).toBe(true);
        type('   ');
        expect((el.querySelector('button.send') as HTMLButtonElement).disabled).toBe(true);
    });

    it('Enter sends the trimmed text and clears the box', () => {
        type('  מתי עבר הדוד טיפול?  ');
        const event = key({});
        expect(event.defaultPrevented).toBe(true);
        expect(sent).toEqual(['מתי עבר הדוד טיפול?']);
        expect(textarea().value).toBe('');
    });

    it('Shift+Enter and Enter while composing (IME) do not send', () => {
        type('line one');
        expect(key({ shiftKey: true }).defaultPrevented).toBe(false);
        expect(key({ isComposing: true }).defaultPrevented).toBe(false);
        expect(sent).toEqual([]);
    });

    it('the Send button sends too', () => {
        type('hello');
        (el.querySelector('button.send') as HTMLButtonElement).click();
        expect(sent).toEqual(['hello']);
    });

    it('while streaming: Stop replaces Send and Enter does not send', () => {
        fixture.componentRef.setInput('streaming', true);
        fixture.detectChanges();
        expect(el.querySelector('button.send')).toBeNull();
        type('next');
        key({});
        expect(sent).toEqual([]);
        (el.querySelector('button.stop') as HTMLButtonElement).click();
        expect(stops).toBe(1);
    });

    it('a warning is shown but sending stays possible; a disabled reason blocks the input', () => {
        fixture.componentRef.setInput('warning', 'No ready documents');
        fixture.detectChanges();
        expect(el.querySelector('.hint.warning')?.textContent).toContain('No ready documents');
        type('q');
        key({});
        expect(sent).toEqual(['q']);

        fixture.componentRef.setInput('disabledReason', 'No model is available');
        fixture.detectChanges();
        expect(textarea().disabled).toBe(true);
        expect(el.textContent).toContain('No model is available');
    });
});
