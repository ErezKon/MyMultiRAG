import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuHarness } from '@angular/material/menu/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import type { ConversationSummary } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { ChatHistoryStore, HISTORY_LIMIT } from '../chat-history.store';
import { ChatHistory } from './chat-history';

const HOUR = 3_600_000;
const row = (id: string, title: string, agoMs: number, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
    _id: id, agentId: 'a1', agentName: 'בית', model: 'm', title, lastMessageAt: new Date(Date.now() - agoMs).toISOString(), ...extra,
});

describe('ChatHistory', () => {
    let fixture: ComponentFixture<ChatHistory>;
    let el: HTMLElement;
    let http: HttpTestingController;
    let store: ChatHistoryStore;
    const dialogResult = { value: undefined as unknown };
    const dialog = { open: vi.fn(() => ({ afterClosed: () => of(dialogResult.value) })) };
    const notify = { info: vi.fn(), error: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        TestBed.configureTestingModule({
            providers: [
                ChatHistoryStore,
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: MatDialog, useValue: dialog },
                { provide: NotifyService, useValue: notify },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        store = TestBed.inject(ChatHistoryStore);
        fixture = TestBed.createComponent(ChatHistory);
        el = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    function load(items: ConversationSummary[]) {
        store.refresh();
        http.expectOne((r) => r.url === '/api/conversations').flush(items);
        fixture.detectChanges();
    }

    it('groups rows under Today / Yesterday / Previous 7 days / Older with title, agent and relative time', () => {
        const midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        const sinceMidnight = Date.now() - midnight.getTime();
        load([
            row('c1', 'מתי עבר הדוד טיפול?', 60_000 * 5 > sinceMidnight ? 0 : 60_000 * 5),
            row('c2', 'Car insurance', sinceMidnight + 2 * HOUR),
            row('c3', 'Week', sinceMidnight + 72 * HOUR),
            row('c4', 'Old', 40 * 24 * HOUR),
        ]);
        expect(Array.from(el.querySelectorAll('h3.group')).map((h) => h.textContent)).toEqual([
            'Today', 'Yesterday', 'Previous 7 days', 'Older',
        ]);
        const first = el.querySelector('.row') as HTMLElement;
        const title = first.querySelector('.title')!;
        expect(title.textContent).toBe('מתי עבר הדוד טיפול?');
        expect(title.getAttribute('dir')).toBe('auto');
        expect(first.querySelector('.agent')?.getAttribute('dir')).toBe('auto');
        expect(first.querySelector('.meta')?.textContent).toMatch(/בית\s+·\s+(just now|\d+ min ago)/);
        expect(first.querySelector('a')?.getAttribute('href')).toBe('/chat/c1');
    });

    it('an open chat says "Open chat" where the agent name is; the filter then lists the open chats', () => {
        load([row('c1', 'Joke', HOUR / 2, { agentId: null, agentName: '' })]);
        expect(el.querySelector('.meta .agent')?.textContent).toBe('Open chat');
        store.setAgent(null);
        fixture.detectChanges();
        expect(el.querySelector('mat-checkbox')?.textContent).toContain('Only open chats');
        (el.querySelector('mat-checkbox input') as HTMLInputElement).click();
        const req = http.expectOne((r) => r.url === '/api/conversations');
        expect(req.request.params.get('agentId')).toBe('none');
        req.flush([]);
    });

    it('highlights the open conversation', () => {
        load([row('c1', 'A', HOUR / 2), row('c2', 'B', HOUR)]);
        fixture.componentRef.setInput('activeId', 'c2');
        fixture.detectChanges();
        const active = el.querySelector('.row.active');
        expect(active?.textContent).toContain('B');
        expect(active?.querySelector('a')?.getAttribute('aria-current')).toBe('page');
    });

    it('search box is debounced and shows match snippets (dir="auto")', async () => {
        vi.useFakeTimers();
        const input = el.querySelector('input[type=search]') as HTMLInputElement;
        expect(input.getAttribute('dir')).toBe('auto');
        input.value = 'דוד';
        input.dispatchEvent(new Event('input'));
        vi.advanceTimersByTime(299);
        http.expectNone(() => true);
        vi.advanceTimersByTime(1);
        const req = http.expectOne((r) => r.url === '/api/conversations');
        expect(req.request.params.get('search')).toBe('דוד');
        req.flush([row('c1', 'Boiler', HOUR / 2, { snippet: '…הדוד עבר טיפול…' })]);
        vi.useRealTimers();
        fixture.detectChanges();
        const snippet = el.querySelector('.snippet');
        expect(snippet?.textContent).toBe('…הדוד עבר טיפול…');
        expect(snippet?.getAttribute('dir')).toBe('auto');
    });

    it('"Only this agent" is disabled until the selection is known and filters when checked', () => {
        const checkbox = () => el.querySelector('mat-checkbox input') as HTMLInputElement;
        expect(checkbox().disabled).toBe(true);
        store.setAgent('a1');
        fixture.detectChanges();
        checkbox().click();
        const req = http.expectOne((r) => r.url === '/api/conversations');
        expect(req.request.params.get('agentId')).toBe('a1');
        expect(req.request.params.get('limit')).toBe(String(HISTORY_LIMIT));
        req.flush([]);
    });

    it('row menu → Rename opens the dialog and PATCHes the new title', async () => {
        load([row('c1', 'New chat', HOUR / 2)]);
        dialogResult.value = 'Boiler service';
        const menu = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatMenuHarness);
        await menu.clickItem({ text: /Rename/ });
        const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c1' });
        expect(patch.request.body).toEqual({ title: 'Boiler service' });
        patch.flush({ ...row('c1', 'Boiler service', 0) });
        fixture.detectChanges();
        expect(el.querySelector('.title')?.textContent).toBe('Boiler service');
    });

    it('row menu → Delete asks first, DELETEs, removes the row and emits deleted', async () => {
        load([row('c1', 'Car', HOUR / 2)]);
        dialogResult.value = true;
        const deleted: string[] = [];
        fixture.componentInstance.deleted.subscribe((id) => deleted.push(id));
        const menu = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatMenuHarness);
        await menu.clickItem({ text: /Delete/ });
        const data = (dialog.open.mock.calls[0] as unknown[])[1] as { data: { message: string } };
        expect(data.data.message).toContain('“Car” and all its messages are deleted');
        http.expectOne({ method: 'DELETE', url: '/api/conversations/c1' }).flush(null, { status: 204, statusText: 'No Content' });
        fixture.detectChanges();
        expect(el.querySelector('.row')).toBeNull();
        expect(deleted).toEqual(['c1']);
        expect(notify.info).toHaveBeenCalledWith('Conversation deleted');
    });

    it('empty and failed states', () => {
        load([]);
        expect(el.textContent).toContain('No conversations yet.');
        store.refresh();
        http.expectOne((r) => r.url === '/api/conversations').flush({}, { status: 500, statusText: 'x' });
        fixture.detectChanges();
        expect(el.textContent).toContain('Could not load the history.');
    });
});
