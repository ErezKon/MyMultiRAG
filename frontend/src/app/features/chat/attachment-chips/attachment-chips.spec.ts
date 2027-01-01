import { provideHttpClient } from '@angular/common/http';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { AttachmentChips } from './attachment-chips';

describe('AttachmentChips', () => {
    let fixture: ComponentFixture<AttachmentChips>;
    let el: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient()] });
        fixture = TestBed.createComponent(AttachmentChips);
        el = fixture.nativeElement as HTMLElement;
    });

    function set(inputs: Record<string, unknown>) {
        for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
        fixture.detectChanges();
    }

    it('pending files: name (dir="auto") and size; the remove button only when removable', () => {
        const file = new File([new Uint8Array(2048)], 'חשבון.pdf');
        set({ files: [file] });
        const name = el.querySelector('.pending .name')!;
        expect(name.textContent).toBe('חשבון.pdf');
        expect(name.getAttribute('dir')).toBe('auto');
        expect(el.querySelector('.size')?.textContent).toBe('2.0 KB');
        expect(el.querySelector('.remove')).toBeNull();

        const removed: File[] = [];
        fixture.componentInstance.remove.subscribe((f) => removed.push(f));
        set({ removable: true });
        (el.querySelector('button[aria-label="Remove חשבון.pdf"]') as HTMLButtonElement).click();
        expect(removed).toEqual([file]);
    });

    it('stored: an image is a thumbnail, a PDF a link chip; both open in a new tab', () => {
        set({
            conversationId: 'c1',
            attachments: [
                { _id: 'i1', name: 'תמונה.png', mimeType: 'image/png', size: 10 },
                { _id: 'p1', name: 'a.pdf', mimeType: 'application/pdf', size: 10 },
            ],
        });
        const image = el.querySelector('a.thumbnail') as HTMLAnchorElement;
        expect(image.getAttribute('href')).toBe('/api/conversations/c1/attachments/i1/download');
        expect(image.target).toBe('_blank');
        const img = image.querySelector('img')!;
        expect(img.getAttribute('src')).toBe('/api/conversations/c1/attachments/i1/download');
        expect(img.alt).toBe('תמונה.png');
        const pdf = el.querySelector('a.stored') as HTMLAnchorElement;
        expect(pdf.getAttribute('href')).toBe('/api/conversations/c1/attachments/p1/download');
        expect(pdf.target).toBe('_blank');
        expect(pdf.rel).toBe('noopener');
        expect(pdf.querySelector('.name')?.getAttribute('dir')).toBe('auto');
    });
});
