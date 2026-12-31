import type { Observable, Subscription } from 'rxjs';
import type { Agent } from '../../core/models';
import { hasActiveFiles } from './agent-files.util';

export const POLL_INTERVAL_MS = 3000;

/**
 * Re-fetches an agent every `intervalMs` **only while** one of its files is `pending`/`processing`.
 *
 * Call `update(agent)` with every new agent state (from a poll, an upload, a re-index, …): it
 * cancels any pending timer and in-flight request (fresh data wins) and schedules the next poll
 * only if there is still work in progress. `stop()` ends it for good (component destroy).
 * Requests never overlap: the next timer starts after the previous response.
 */
export class AgentPoller {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private inFlight: Subscription | null = null;
    private stopped = false;

    /**
     * @param fetch      loads the current agent
     * @param onAgent    receives each polled agent (normally sets state, which calls `update()` again)
     * @param onError    return `false` to stop polling after a failed request (default: keep polling)
     */
    constructor(
        private readonly fetch: () => Observable<Agent>,
        private readonly onAgent: (agent: Agent) => void,
        private readonly onError: (err: unknown) => boolean = () => true,
        private readonly intervalMs = POLL_INTERVAL_MS,
    ) {}

    /** True while a poll is scheduled or running. */
    get active(): boolean {
        return this.timer !== null || this.inFlight !== null;
    }

    update(agent: Agent | null | undefined): void {
        this.cancel();
        if (!this.stopped && hasActiveFiles(agent)) this.schedule();
    }

    stop(): void {
        this.stopped = true;
        this.cancel();
    }

    private schedule(): void {
        this.timer = setTimeout(() => {
            this.timer = null;
            const sub = this.fetch().subscribe({
                next: (agent) => {
                    this.inFlight = null;
                    this.onAgent(agent);
                },
                error: (err: unknown) => {
                    this.inFlight = null;
                    if (!this.stopped && this.onError(err) !== false) this.schedule();
                },
            });
            // A synchronous source has already completed (and maybe rescheduled) inside subscribe().
            if (!sub.closed) this.inFlight = sub;
        }, this.intervalMs);
    }

    private cancel(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.inFlight?.unsubscribe();
        this.inFlight = null;
    }
}
