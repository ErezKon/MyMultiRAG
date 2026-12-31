import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom, of } from 'rxjs';
import { ConfirmDialog, type ConfirmDialogData, confirm } from './confirm-dialog';

describe('ConfirmDialog', () => {
    function render(data: ConfirmDialogData): HTMLElement {
        TestBed.configureTestingModule({
            imports: [ConfirmDialog],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: MatDialogRef, useValue: { close: vi.fn() } },
            ],
        });
        const fixture = TestBed.createComponent(ConfirmDialog);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('shows title, message (dir="auto") and the confirm label', () => {
        const el = render({ title: 'Delete “בית”?', message: 'Gone for good.', confirmLabel: 'Delete agent', destructive: true });
        expect(el.querySelector('h2')?.textContent).toBe('Delete “בית”?');
        expect(el.querySelector('h2')?.getAttribute('dir')).toBe('auto');
        expect(el.querySelector('p')?.textContent).toBe('Gone for good.');
        const buttons = Array.from(el.querySelectorAll('button'));
        expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Cancel', 'Delete agent']);
        expect(buttons[1].classList).toContain('destructive');
    });

    it('defaults the confirm label to "Delete" and is not destructive', () => {
        const el = render({ title: 't', message: 'm' });
        const confirmButton = el.querySelectorAll('button')[1];
        expect(confirmButton.textContent?.trim()).toBe('Delete');
        expect(confirmButton.classList).not.toContain('destructive');
    });
});

describe('confirm()', () => {
    function dialogClosingWith(result: unknown) {
        const open = vi.fn(() => ({ afterClosed: () => of(result) }));
        return { dialog: { open } as unknown as MatDialog, open };
    }

    it('emits true only when the dialog closed with true', async () => {
        const data = { title: 't', message: 'm' };
        const yes = dialogClosingWith(true);
        expect(await firstValueFrom(confirm(yes.dialog, data))).toBe(true);
        expect(yes.open).toHaveBeenCalledWith(ConfirmDialog, expect.objectContaining({ data }));
        expect(await firstValueFrom(confirm(dialogClosingWith(false).dialog, data))).toBe(false);
        expect(await firstValueFrom(confirm(dialogClosingWith(undefined).dialog, data))).toBe(false);
    });
});
