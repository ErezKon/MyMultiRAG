import { IngestQueue } from '../src/ingestion/queue';

/** A processor whose calls can be released one at a time. */
function controlledProcessor() {
    const calls: string[] = [];
    let active = 0;
    let maxActive = 0;
    const pending: Array<() => void> = [];
    const processor = (agentId: string, fileId: string) => {
        calls.push(`${agentId}:${fileId}`);
        active++;
        maxActive = Math.max(maxActive, active);
        return new Promise<void>((resolve) =>
            pending.push(() => {
                active--;
                resolve();
            }),
        );
    };
    const releaseAll = async () => {
        while (pending.length) {
            pending.shift()!();
            await new Promise((r) => setImmediate(r));
        }
    };
    return { processor, calls, releaseAll, maxActive: () => maxActive };
}

describe('IngestQueue', () => {
    it('processes FIFO, one at a time, and invalidates the agent after each file', async () => {
        const p = controlledProcessor();
        const invalidated: string[] = [];
        const q = new IngestQueue(p.processor, (a) => invalidated.push(a));
        q.enqueue('a1', 'f1');
        q.enqueue('a1', 'f2');
        q.enqueue('a2', 'f3');
        expect(p.calls).toEqual(['a1:f1']);
        await p.releaseAll();
        await q.onIdle();
        expect(p.calls).toEqual(['a1:f1', 'a1:f2', 'a2:f3']);
        expect(p.maxActive()).toBe(1);
        expect(invalidated).toEqual(['a1', 'a1', 'a2']);
    });

    it('de-duplicates waiting jobs but re-runs a file enqueued while it is processing', async () => {
        const p = controlledProcessor();
        const q = new IngestQueue(p.processor);
        q.enqueue('a', 'f1'); // starts immediately
        q.enqueue('a', 'f2');
        q.enqueue('a', 'f2'); // duplicate of a waiting job → ignored
        q.enqueue('a', 'f1'); // f1 is running, not waiting → queued again
        expect(q.size).toBe(2);
        await p.releaseAll();
        await q.onIdle();
        expect(p.calls).toEqual(['a:f1', 'a:f2', 'a:f1']);
    });

    it('keeps going after a processor or invalidator failure', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const seen: string[] = [];
        const q = new IngestQueue(
            async (_a, f) => {
                seen.push(f);
                if (f === 'bad') throw new Error('boom');
            },
            () => {
                throw new Error('hook boom');
            },
        );
        q.enqueue('a', 'bad');
        q.enqueue('a', 'good');
        await q.onIdle();
        expect(seen).toEqual(['bad', 'good']);
    });

    it('setInvalidator replaces the hook (Phase 4 wiring)', async () => {
        const q = new IngestQueue(async () => undefined);
        const hook = jest.fn();
        q.setInvalidator(hook);
        q.enqueue('agent', 'file');
        await q.onIdle();
        expect(hook).toHaveBeenCalledWith('agent');
    });
});
