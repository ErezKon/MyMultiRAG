import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { Agent, FileStatus } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { AgentsListPage } from './agents-list-page';

function agent(id: string, name: string, ...statuses: FileStatus[]): Agent {
    return {
        _id: id, name, description: `About ${name}`, systemPrompt: '', createdAt: '', updatedAt: '',
        files: statuses.map((status, i) => ({ _id: `${id}f${i}`, status }) as Agent['files'][number]),
    };
}

describe('AgentsListPage', () => {
    let fixture: ComponentFixture<AgentsListPage>;
    let http: HttpTestingController;
    let el: HTMLElement;
    const confirmResult = { value: true };
    const dialog = { open: vi.fn(() => ({ afterClosed: () => of(confirmResult.value) })) };
    const notify = { info: vi.fn(), error: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        TestBed.configureTestingModule({
            imports: [AgentsListPage],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: MatDialog, useValue: dialog },
                { provide: NotifyService, useValue: notify },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AgentsListPage);
        el = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    function respond(agents: Agent[]): void {
        http.expectOne('/api/agents').flush(agents);
        fixture.detectChanges();
    }

    const deleteButton = (card: Element) =>
        Array.from(card.querySelectorAll('button')).find((b) => b.textContent?.includes('Delete')) as HTMLButtonElement;

    it('shows the empty state with "Create your first agent"', () => {
        respond([]);
        expect(el.textContent).toContain('No agents yet');
        const create = el.querySelector('a[href="/agents/new"]');
        expect(create?.textContent).toContain('Create your first agent');
    });

    it('renders one card per agent with file count, status summary and actions', () => {
        respond([agent('a1', 'בית', 'ready', 'ready', 'processing'), agent('a2', 'Car')]);
        const cards = el.querySelectorAll('mat-card');
        expect(cards).toHaveLength(2);
        const first = cards[0] as HTMLElement;
        expect(first.querySelector('mat-card-title')?.textContent).toBe('בית');
        expect(first.querySelector('mat-card-title')?.getAttribute('dir')).toBe('auto');
        expect(first.textContent).toContain('3 files');
        expect(first.querySelector('.status')?.textContent?.trim()).toBe('2 ready · 1 processing');
        expect(first.querySelector('.status mat-spinner')).not.toBeNull();
        expect(first.querySelector('a[href="/chat?agentId=a1"]')).not.toBeNull();
        expect(first.querySelector('a[href="/agents/a1"]')).not.toBeNull();
        expect(cards[1].textContent).toContain('No files');
    });

    it('delete: confirm dialog says documents and conversations go too, then DELETE and remove the card', () => {
        respond([agent('a1', 'בית', 'ready', 'ready')]);
        deleteButton(el.querySelector('mat-card')!).click();
        const data = (dialog.open.mock.calls[0] as unknown[])[1] as { data: { title: string; message: string } };
        expect(data.data.title).toBe('Delete “בית”?');
        expect(data.data.message).toContain('Its 2 documents and every conversation with this agent');
        http.expectOne({ method: 'DELETE', url: '/api/agents/a1' }).flush(null, { status: 204, statusText: 'No Content' });
        fixture.detectChanges();
        expect(el.querySelectorAll('mat-card')).toHaveLength(0);
        expect(notify.info).toHaveBeenCalledWith('Deleted “בית”');
    });

    it('delete cancelled: nothing is sent', () => {
        confirmResult.value = false;
        respond([agent('a1', 'Car')]);
        deleteButton(el.querySelector('mat-card')!).click();
        http.expectNone('/api/agents/a1');
        confirmResult.value = true;
    });

    it('load error → retry', () => {
        http.expectOne('/api/agents').flush({}, { status: 500, statusText: 'Error' });
        fixture.detectChanges();
        expect(el.textContent).toContain('Could not load agents');
        (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry')) as HTMLButtonElement).click();
        respond([agent('a1', 'Car')]);
        expect(el.querySelectorAll('mat-card')).toHaveLength(1);
    });
});
