/**
 * Per-request source registry. Every passage shown to the model (search hit, read segment,
 * full-context segment) gets a stable citation number `n`; the model cites `[n]`, and only the
 * cited sources are attached to the answer.
 */

/** A passage registered for citation. */
export interface CollectedSource {
    n: number;
    fileId: string;
    fileName: string;
    label: string;
    snippet: string;
    /** `true` when the passage came from a tool call (vs. the inlined full text). */
    retrieved: boolean;
}

export interface SourceInput {
    /** Identity of the passage within the request (e.g. `chunk:<id>` or `seg:<fileId>:<index>`). */
    key: string;
    fileId: string;
    fileName: string;
    label: string;
    text: string;
    retrieved: boolean;
}

const SNIPPET_CHARS = 200;

/** Whitespace-collapsed preview of a passage (≤ ~200 chars). */
export function makeSnippet(text: string, max = SNIPPET_CHARS): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export class SourceCollector {
    private readonly byKey = new Map<string, CollectedSource>();
    private readonly list: CollectedSource[] = [];

    /** Register a passage; returns its citation number (the same number for the same key). */
    register(input: SourceInput): number {
        const existing = this.byKey.get(input.key);
        if (existing) {
            // A passage first seen in the inlined full text and later returned by a tool counts as retrieved.
            if (input.retrieved) existing.retrieved = true;
            return existing.n;
        }
        const source: CollectedSource = {
            n: this.list.length + 1,
            fileId: input.fileId,
            fileName: input.fileName,
            label: input.label,
            snippet: makeSnippet(input.text),
            retrieved: input.retrieved,
        };
        this.byKey.set(input.key, source);
        this.list.push(source);
        return source.n;
    }

    /** All registered sources, ordered by `n`. */
    all(): CollectedSource[] {
        return [...this.list];
    }

    get size(): number {
        return this.list.length;
    }
}

/** Citation numbers appearing in an answer: `[3]`, `[1, 2]`, `[1][4]`. */
export function citedNumbers(answer: string): Set<number> {
    const found = new Set<number>();
    for (const match of answer.matchAll(/\[(\d{1,4}(?:\s*,\s*\d{1,4})*)\]/g)) {
        for (const part of match[1].split(',')) found.add(Number(part.trim()));
    }
    return found;
}

/** The public shape stored on the message and sent in the `sources` SSE event. */
export type PublicSource = Omit<CollectedSource, 'retrieved'> & { kind: 'file' };

/**
 * Sources to attach to an answer: those whose `[n]` appears in the answer (ordered by `n`). When
 * nothing is cited, every passage returned by a tool call, at most `max` (8).
 */
export function selectSources(answer: string, sources: CollectedSource[], max = 8): PublicSource[] {
    const cited = citedNumbers(answer);
    const chosen = cited.size > 0 ? sources.filter((s) => cited.has(s.n)) : sources.filter((s) => s.retrieved).slice(0, max);
    return chosen.map(({ retrieved: _r, ...rest }) => ({ ...rest, kind: 'file' }));
}
