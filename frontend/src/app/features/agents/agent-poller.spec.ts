import { HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import type { Agent, AgentFile, FileStatus } from '../../core/models';
import { AgentPoller, POLL_INTERVAL_MS } from './agent-poller';

function file(id: string, status: FileStatus): AgentFile {
    return {
        _id: id, originalName: `${id}.pdf`, ext: '.pdf', mimeType: 'application/pdf', size: 10, source: 'upload',
        status, segmentCount: 0, charCount: 0, extraction: null, uploadedAt: '2026-12-20T00:00:00Z',
    };
}

function agent(...statuses: FileStatus[]): Agent {
    return {
        _id: 'a1', name: 'בית', description: '', systemPrompt: '', createdAt: '', updatedAt: '',
        files: statuses.map((s, i) => file(`f${i}`, s)),
    };
}

describe('AgentPoller', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('does not poll when no file is pending/processing', () => {
        const fetch = vi.fn(() => of(agent('ready')));
        const poller = new AgentPoller(fetch, vi.fn());
        poller.update(agent('ready', 'error'));
        poller.update(agent());
        poller.update(null);
        vi.advanceTimersByTime(POLL_INTERVAL_MS * 5);
        expect(fetch).not.toHaveBeenCalled();
        expect(poller.active).toBe(false);
    });

    it('polls every 3 s while a file is processing and stops once all are done', () => {
        const responses = [agent('processing', 'ready'), agent('pending'), agent('ready', 'ready')];
        const fetch = vi.fn(() => of(responses.shift()!));
        const poller: AgentPoller = new AgentPoller(fetch, (a) => poller.update(a));

        poller.update(agent('pending'));
        vi.advanceTimersByTime(POLL_INTERVAL_MS - 1);
        expect(fetch).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(fetch).toHaveBeenCalledTimes(1); // → processing: keep going
        vi.advanceTimersByTime(POLL_INTERVAL_MS);
        expect(fetch).toHaveBeenCalledTimes(2); // → pending: keep going
        vi.advanceTimersByTime(POLL_INTERVAL_MS);
        expect(fetch).toHaveBeenCalledTimes(3); // → all ready: stop
        expect(poller.active).toBe(false);
        vi.advanceTimersByTime(POLL_INTERVAL_MS * 5);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('stop() (component destroy) cancels the timer and the request in flight', () => {
        const response = new Subject<Agent>();
        const onAgent = vi.fn();
        const fetch = vi.fn(() => response);
        const poller = new AgentPoller(fetch, onAgent);

        poller.update(agent('processing'));
        vi.advanceTimersByTime(POLL_INTERVAL_MS);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(response.observed).toBe(true);

        poller.stop();
        expect(response.observed).toBe(false);
        response.next(agent('ready'));
        expect(onAgent).not.toHaveBeenCalled();

        poller.update(agent('processing')); // ignored after stop
        vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('a new state from elsewhere restarts the interval and drops the stale request', () => {
        const stale = new Subject<Agent>();
        const onAgent = vi.fn();
        const fetch = vi.fn(() => stale);
        const poller = new AgentPoller(fetch, onAgent);

        poller.update(agent('processing'));
        vi.advanceTimersByTime(POLL_INTERVAL_MS);
        poller.update(agent('pending', 'processing')); // e.g. an upload response
        expect(stale.observed).toBe(false);
        vi.advanceTimersByTime(POLL_INTERVAL_MS - 1);
        expect(fetch).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('keeps polling after a transient error, stops when onError returns false', () => {
        const fetch = vi.fn(() => throwError(() => new HttpErrorResponse({ status: 503 })));
        const onError = vi.fn((err: unknown) => (err as HttpErrorResponse).status !== 404);
        const poller = new AgentPoller(fetch, vi.fn(), onError);

        poller.update(agent('processing'));
        vi.advanceTimersByTime(POLL_INTERVAL_MS * 2);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(poller.active).toBe(true);

        fetch.mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 404 })));
        vi.advanceTimersByTime(POLL_INTERVAL_MS);
        expect(fetch).toHaveBeenCalledTimes(3);
        expect(poller.active).toBe(false);
        vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
        expect(fetch).toHaveBeenCalledTimes(3);
    });
});
