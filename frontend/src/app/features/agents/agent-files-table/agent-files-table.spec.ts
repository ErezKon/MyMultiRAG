import { TestBed } from '@angular/core/testing';
import type { AgentFile, FileStatus } from '../../../core/models';
import { AgentFilesTable } from './agent-files-table';

function file(id: string, status: FileStatus, extra: Partial<AgentFile> = {}): AgentFile {
    return {
        _id: id, originalName: `${id}.pdf`, ext: '.pdf', mimeType: 'application/pdf', size: 2048, source: 'upload',
        status, segmentCount: 1, charCount: 10, extraction: status === 'ready' ? 'text' : null, uploadedAt: '', ...extra,
    };
}

describe('AgentFilesTable', () => {
    function render(files: AgentFile[], busy: string[] = []) {
        const fixture = TestBed.createComponent(AgentFilesTable);
        fixture.componentRef.setInput('files', files);
        fixture.componentRef.setInput('downloadUrl', (f: AgentFile) => `/dl/${f._id}`);
        fixture.componentRef.setInput('busyIds', new Set(busy));
        fixture.detectChanges();
        return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    const rowOf = (el: HTMLElement, i: number) => el.querySelectorAll('tbody tr')[i] as HTMLElement;
    const button = (row: HTMLElement, label: string) => row.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

    it('renders icon, name link (new tab, dir=auto), size, source, status and extraction', () => {
        const { el } = render([
            file('a', 'ready'),
            file('b', 'processing', { source: 'gdrive', originalName: 'דוח.xlsx', ext: '.xlsx' }),
        ]);
        const first = rowOf(el, 0);
        const link = first.querySelector('td.name a') as HTMLAnchorElement;
        expect(link.getAttribute('href')).toBe('/dl/a');
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noopener');
        expect(link.getAttribute('dir')).toBe('auto');
        expect(first.querySelector('td.type mat-icon')?.textContent).toBe('picture_as_pdf');
        expect(first.querySelector('td.num')?.textContent).toBe('2.0 KB');
        expect(first.textContent).toContain('Upload');
        expect(first.textContent).toContain('text');

        const second = rowOf(el, 1);
        expect(second.querySelector('td.type mat-icon')?.textContent).toBe('table_chart');
        expect(second.textContent).toContain('Drive');
        expect(second.querySelector('.chip.processing mat-spinner')).not.toBeNull();
        expect(second.textContent).toContain('—');
    });

    it('status chips: pending, error (tooltip trigger) and ready with a warning', () => {
        const { el } = render([file('p', 'pending'), file('e', 'error', { error: 'bad' }), file('w', 'ready', { error: 'OCR cap' })]);
        expect(rowOf(el, 0).querySelector('.chip.pending')).not.toBeNull();
        expect(rowOf(el, 1).querySelector('.chip.error')?.classList).toContain('mat-mdc-tooltip-trigger');
        expect(rowOf(el, 2).querySelector('.chip.ready .warn')).not.toBeNull();
    });

    it('emits reindex/remove; re-index is disabled while working, both while busy', () => {
        const { fixture, el } = render([file('a', 'ready'), file('b', 'pending'), file('c', 'ready')], ['c']);
        const reindex = vi.fn();
        const remove = vi.fn();
        fixture.componentInstance.reindex.subscribe(reindex);
        fixture.componentInstance.remove.subscribe(remove);

        button(rowOf(el, 0), 'Re-index').click();
        button(rowOf(el, 0), 'Delete').click();
        expect(reindex).toHaveBeenCalledWith(expect.objectContaining({ _id: 'a' }));
        expect(remove).toHaveBeenCalledWith(expect.objectContaining({ _id: 'a' }));

        expect(button(rowOf(el, 1), 'Re-index').disabled).toBe(true);
        expect(button(rowOf(el, 1), 'Delete').disabled).toBe(false);
        expect(button(rowOf(el, 2), 'Re-index').disabled).toBe(true);
        expect(button(rowOf(el, 2), 'Delete').disabled).toBe(true);
    });
});
