import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { ConversationSummary } from '../../core/models';
import { NotifyService } from '../../core/notify/notify.service';
import { provideRouter } from '@angular/router';
import { ChatHistoryStore, HISTORY_LIMIT, SEARCH_DEBOUNCE_MS } from './chat-history.store';

const row = (id: string, agentId: string | null = 'a1', lastMessageAt = '2026-12-20T10:00:00.000Z'): ConversationSummary => ({
    _id: id, agentId, agentName: 'House', model: 'm', title: `T ${id}`, lastMessageAt,
});

describe('ChatHistoryStore', () => {
    let store: ChatHistoryStore;
    let http: HttpTestingController;

    beforeEach(() => {
        vi.useFakeTimers();
        TestBed.configureTestingModule({
            providers: [
                ChatHistoryStore,
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: NotifyService, useValue: { error: vi.fn(), info: vi.fn() } },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        store = TestBed.inject(ChatHistoryStore);
    });

    afterEach(() => {
        http.verify();
        vi.useRealTimers();
    });

    const expectList = (params: string) =>
        http.expectOne((r) => r.url === '/api/conversations' && r.params.toString() === params);

    it('refresh() loads the list', () => {
        store.refresh();
        expect(store.loading()).toBe(true);
        expectList(`limit=${HISTORY_LIMIT}`).flush([row('c1'), row('c2')]);
        expect(store.items().map((c) => c._id)).toEqual(['c1', 'c2']);
        expect(store.loading()).toBe(false);
    });

    it('search is debounced 300 ms and sent as ?search= (Hebrew encoded)', () => {
        store.typeSearch('ד');
        vi.advanceTimersByTime(100);
        store.typeSearch('דוד');
        vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
        http.expectNone(() => true);
        vi.advanceTimersByTime(1);
        const req = http.expectOne((r) => r.url === '/api/conversations');
        expect(req.request.params.get('search')).toBe('דוד');
        req.flush([{ ...row('c1'), snippet: '…הדוד עבר טיפול…' }]);
        expect(store.searching()).toBe(true);
        expect(store.items()[0].snippet).toContain('הדוד');
    });

    it('"only this agent" adds ?agentId= and follows agent changes', () => {
        store.setAgent('a1');
        store.setOnlyAgent(true);
        expectList(`agentId=a1&limit=${HISTORY_LIMIT}`).flush([]);
        store.setAgent('a2');
        expectList(`agentId=a2&limit=${HISTORY_LIMIT}`).flush([]);
        store.setAgent(null); // open chat
        expectList(`agentId=none&limit=${HISTORY_LIMIT}`).flush([]);
        store.setOnlyAgent(false);
        expectList(`limit=${HISTORY_LIMIT}`).flush([]);
    });

    it('a failed load keeps the old list and sets failed', () => {
        store.refresh();
        expectList(`limit=${HISTORY_LIMIT}`).flush([row('c1')]);
        store.refresh();
        expectList(`limit=${HISTORY_LIMIT}`).flush({}, { status: 500, statusText: 'x' });
        expect(store.failed()).toBe(true);
        expect(store.items()).toHaveLength(1);
    });

    it('local updates: upsert at the top, title, touch moves to top, rename and remove call the API', () => {
        store.refresh();
        expectList(`limit=${HISTORY_LIMIT}`).flush([row('c1'), row('c2')]);
        store.upsert({ ...row('c3'), snippet: 'ignored' });
        expect(store.items().map((c) => c._id)).toEqual(['c3', 'c1', 'c2']);
        expect(store.items()[0].snippet).toBeUndefined();
        store.setTitle('c3', 'שאלה על הדוד');
        expect(store.items()[0].title).toBe('שאלה על הדוד');
        store.touch('c2');
        expect(store.items().map((c) => c._id)).toEqual(['c2', 'c3', 'c1']);

        store.rename('c1', 'Renamed').subscribe();
        const patch = http.expectOne({ method: 'PATCH', url: '/api/conversations/c1' });
        expect(patch.request.body).toEqual({ title: 'Renamed' });
        patch.flush({ ...row('c1'), title: 'Renamed' });
        expect(store.items().find((c) => c._id === 'c1')?.title).toBe('Renamed');

        store.remove('c2').subscribe();
        http.expectOne({ method: 'DELETE', url: '/api/conversations/c2' }).flush(null, { status: 204, statusText: 'No Content' });
        expect(store.items().map((c) => c._id)).toEqual(['c3', 'c1']);
    });

    it('upsert skips conversations hidden by the search or the agent filter', () => {
        store.setAgent('a1');
        store.setOnlyAgent(true);
        expectList(`agentId=a1&limit=${HISTORY_LIMIT}`).flush([]);
        store.upsert(row('other', 'a2'));
        expect(store.items()).toEqual([]);
        store.upsert(row('mine', 'a1'));
        expect(store.items().map((c) => c._id)).toEqual(['mine']);
        store.setAgent(null);
        expectList(`agentId=none&limit=${HISTORY_LIMIT}`).flush([]);
        store.upsert(row('mine', 'a1'));
        store.upsert(row('open', null));
        expect(store.items().map((c) => c._id)).toEqual(['open']);
    });
});
