import { provideHttpClient } from '@angular/common/http';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { NotifyService } from '../../../core/notify/notify.service';
import { ChatComposer, type ComposerMessage } from './chat-composer';

describe('ChatComposer', () => {
    let fixture: ComponentFixture<ChatComposer>;
    let el: HTMLElement;
    let sent: string[];
    let messages: ComposerMessage[];
    const notify = { error: vi.fn(), info: vi.fn() };
    let stops: number;

    beforeEach(() => {
        vi.clearAllMocks();
        TestBed.configureTestingModule({ providers: [provideHttpClient(), { provide: NotifyService, useValue: notify }] });
        fixture = TestBed.createComponent(ChatComposer);
        el = fixture.nativeElement as HTMLElement;
        sent = [];
        messages = [];
        stops = 0;
        fixture.componentInstance.send.subscribe((m) => {
            sent.push(m.text);
            messages.push(m);
        });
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

    describe('open chat', () => {
        const set = (inputs: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
            fixture.detectChanges();
        };
        const picker = () => el.querySelector('input[type=file]') as HTMLInputElement;
        const pick = (...files: File[]) => {
            Object.defineProperty(picker(), 'files', { value: files, configurable: true });
            picker().dispatchEvent(new Event('change'));
            fixture.detectChanges();
        };
        const chips = () => Array.from(el.querySelectorAll('app-attachment-chips .name')).map((n) => n.textContent);
        const file = (name: string, bytes = 3) => new File([new Uint8Array(bytes)], name);
        const OPEN = { attachmentsAllowed: { image: true, pdf: true }, extensions: ['.png', '.jpg', '.pdf'], maxFiles: 2, maxMb: 1 };

        it('neither control in an agent chat', () => {
            set({ extensions: ['.png', '.pdf'] });
            expect(el.querySelector('.attach')).toBeNull();
            expect(el.querySelector('.web-search')).toBeNull();
        });

        it('the picker accepts what the model takes; a model without file input has no button', () => {
            set(OPEN);
            expect(picker().accept).toBe('.png,.jpg,.pdf');
            expect(picker().multiple).toBe(true);
            const click = vi.spyOn(picker(), 'click').mockImplementation(() => undefined);
            (el.querySelector('.attach') as HTMLButtonElement).click();
            expect(click).toHaveBeenCalled();
            set({ attachmentsAllowed: { image: true, pdf: false } });
            expect(picker().accept).toBe('.png,.jpg');
            set({ attachmentsAllowed: { image: false, pdf: false } });
            expect(el.querySelector('.attach')).toBeNull();
        });

        it('picked files show as chips, can be removed, and go out with the text', () => {
            set(OPEN);
            const image = file('תמונה.png');
            pick(image, file('b.pdf'));
            expect(chips()).toEqual(['תמונה.png', 'b.pdf']);
            expect((el.querySelector('button.send') as HTMLButtonElement).disabled).toBe(true); // a question is required
            (el.querySelector('button[aria-label="Remove b.pdf"]') as HTMLButtonElement).click();
            fixture.detectChanges();
            type('What is this?');
            key({});
            expect(messages).toEqual([{ text: 'What is this?', files: [image] }]);
            expect(chips()).toEqual([]);
        });

        it('wrong type, too large and too many are refused with a message', () => {
            set(OPEN);
            pick(file('a.docx'), file('big.pdf', 1024 * 1024 + 1), file('1.png'), file('2.png'), file('3.png'));
            expect(chips()).toEqual(['1.png', '2.png']);
            const message = notify.error.mock.lastCall![0] as string;
            expect(message).toContain('a.docx: Unsupported type');
            expect(message).toContain('big.pdf: Larger than 1 MB');
            expect(message).toContain('At most 2 files per message');
        });

        it('after a switch to a model that refuses the file, sending explains and keeps everything', () => {
            set(OPEN);
            pick(file('b.pdf'));
            set({ attachmentsAllowed: { image: true, pdf: false } });
            type('q');
            key({});
            expect(messages).toEqual([]);
            expect(notify.error.mock.lastCall![0]).toContain('does not accept b.pdf');
            expect(textarea().value).toBe('q');
            expect(chips()).toEqual(['b.pdf']);
        });

        it('switching to an agent drops the picked files', () => {
            set(OPEN);
            pick(file('b.pdf'));
            set({ attachmentsAllowed: null });
            fixture.detectChanges();
            expect(chips()).toEqual([]);
        });

        it('web-search toggle: aria-pressed and the new value', () => {
            const changes: boolean[] = [];
            fixture.componentInstance.webSearchChange.subscribe((on) => changes.push(on));
            set({ webSearchAvailable: true });
            const button = () => el.querySelector('.web-search') as HTMLButtonElement;
            expect(button().getAttribute('aria-pressed')).toBe('false');
            button().click();
            set({ webSearch: true });
            expect(button().getAttribute('aria-pressed')).toBe('true');
            button().click();
            expect(changes).toEqual([true, false]);
        });
    });
});
