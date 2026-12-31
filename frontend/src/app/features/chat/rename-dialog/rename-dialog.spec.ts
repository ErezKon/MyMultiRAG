import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { of } from 'rxjs';
import { RenameDialog, TITLE_MAX, renameConversation } from './rename-dialog';

describe('RenameDialog', () => {
    const ref = { close: vi.fn() };

    function render(title: string) {
        ref.close.mockReset();
        TestBed.configureTestingModule({
            imports: [RenameDialog],
            providers: [
                { provide: MatDialogRef, useValue: ref },
                { provide: MAT_DIALOG_DATA, useValue: { title } },
            ],
        });
        const fixture = TestBed.createComponent(RenameDialog);
        fixture.detectChanges();
        return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    it('prefills the current title (dir="auto") and saves the trimmed new one', () => {
        const { fixture, el } = render('New chat');
        const input = el.querySelector('input') as HTMLInputElement;
        expect(input.value).toBe('New chat');
        expect(input.getAttribute('dir')).toBe('auto');
        expect(input.getAttribute('maxlength')).toBe(String(TITLE_MAX));
        input.value = '  שיחה על הרכב  ';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
        expect(ref.close).toHaveBeenCalledWith('שיחה על הרכב');
    });

    it('a blank title is not saved', () => {
        const { fixture, el } = render('x');
        const input = el.querySelector('input') as HTMLInputElement;
        input.value = '   ';
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        expect((el.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(true);
        (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
        expect(ref.close).not.toHaveBeenCalled();
    });

    it('renameConversation() emits only a changed, non-empty title', () => {
        const results: string[] = [];
        const dialog = (value: unknown) => ({ open: () => ({ afterClosed: () => of(value) }) }) as unknown as MatDialog;
        renameConversation(dialog('New'), 'Old').subscribe((t) => results.push(t));
        renameConversation(dialog('Old'), 'Old').subscribe((t) => results.push(t));
        renameConversation(dialog(undefined), 'Old').subscribe((t) => results.push(t));
        expect(results).toEqual(['New']);
    });
});
