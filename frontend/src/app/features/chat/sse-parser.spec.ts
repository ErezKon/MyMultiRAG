import type { ChatEvent } from '../../core/models';
import { SseParser, parseSseBlock } from './sse-parser';

const encoder = new TextEncoder();
const bytes = (text: string): Uint8Array => encoder.encode(text);
const frame = (type: string, data: unknown): string => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

/** Feed byte chunks and collect every event (including the end flush). */
function parseChunks(chunks: Uint8Array[]): ChatEvent[] {
    const parser = new SseParser();
    return [...chunks.flatMap((c) => parser.push(c)), ...parser.end()];
}

/** Split a byte array at the given offsets. */
function splitAt(all: Uint8Array, ...offsets: number[]): Uint8Array[] {
    const cuts = [0, ...offsets, all.length];
    return cuts.slice(1).map((end, i) => all.slice(cuts[i], end));
}

describe('SseParser', () => {
    it('parses one event per chunk', () => {
        expect(parseChunks([bytes(frame('start', { userMessageId: 'u1' })), bytes(frame('done', { messageId: 'm1' }))])).toEqual([
            { type: 'start', data: { userMessageId: 'u1' } },
            { type: 'done', data: { messageId: 'm1' } },
        ]);
    });

    it('reassembles an event split across chunks (inside the JSON and between the two newlines)', () => {
        const text = frame('token', { text: 'Hello world' });
        const all = bytes(text);
        const parser = new SseParser();
        expect(parser.push(all.slice(0, 20))).toEqual([]);
        expect(parser.push(all.slice(20, all.length - 1))).toEqual([]); // last "\n" still missing
        expect(parser.push(all.slice(all.length - 1))).toEqual([{ type: 'token', data: { text: 'Hello world' } }]);
    });

    it('decodes multi-byte Hebrew characters split across chunks', () => {
        const text = frame('token', { text: 'שלום עולם' }) + frame('title', { title: 'מתי עבר הדוד טיפול?' });
        const all = bytes(text);
        // Cut inside the 2-byte sequences of several Hebrew letters (offsets in the middle of a letter).
        const hebrewStart = all.indexOf(0xd7); // first byte of the first Hebrew letter
        const chunks = splitAt(all, hebrewStart + 1, hebrewStart + 4, hebrewStart + 7, all.length - 20);
        const events = parseChunks(chunks);
        expect(events).toEqual([
            { type: 'token', data: { text: 'שלום עולם' } },
            { type: 'title', data: { title: 'מתי עבר הדוד טיפול?' } },
        ]);
        expect(JSON.stringify(events)).not.toContain('\uFFFD');
    });

    it('decodes correctly even when every byte arrives alone', () => {
        const all = bytes(frame('token', { text: 'דוד חשמל 12-345-67' }));
        expect(parseChunks(splitAt(all, ...Array.from({ length: all.length - 1 }, (_, i) => i + 1)))).toEqual([
            { type: 'token', data: { text: 'דוד חשמל 12-345-67' } },
        ]);
    });

    it('returns several events that arrive in one chunk, in order', () => {
        const sources = [{ n: 1, fileId: 'f1', fileName: 'a.pdf', label: 'Page 1', snippet: 's' }];
        const chunk = bytes(
            frame('start', { userMessageId: 'u' }) +
                frame('tool', { id: 't1', name: 'search_documents', status: 'start', summary: 'Searching documents: boiler' }) +
                frame('token', { text: 'A' }) +
                frame('token', { text: 'B' }) +
                frame('sources', { sources }) +
                frame('done', { messageId: 'm' }),
        );
        const events = new SseParser().push(chunk);
        expect(events.map((e) => e.type)).toEqual(['start', 'tool', 'token', 'token', 'sources', 'done']);
        expect(events[4]).toEqual({ type: 'sources', data: { sources } });
    });

    it('ignores ": ping" comments, also between and inside events', () => {
        const text = ': ping\n\n' + 'event: token\n: ping\ndata: {"text":"x"}\n\n' + ': ping\n\n';
        expect(parseChunks([bytes(text)])).toEqual([{ type: 'token', data: { text: 'x' } }]);
    });

    it('accepts CRLF line endings, also with CR and LF in different chunks', () => {
        const all = bytes('event: token\r\ndata: {"text":"y"}\r\n\r\n');
        const cr = all.lastIndexOf(0x0d);
        expect(parseChunks(splitAt(all, cr + 1))).toEqual([{ type: 'token', data: { text: 'y' } }]);
    });

    it('parses a last event without the trailing blank line at end of stream', () => {
        const parser = new SseParser();
        expect(parser.push(bytes('event: error\ndata: {"message":"failed"}'))).toEqual([]);
        expect(parser.end()).toEqual([{ type: 'error', data: { message: 'failed' } }]);
    });
});

describe('parseSseBlock', () => {
    it('ignores unknown event types, missing data and bad JSON', () => {
        expect(parseSseBlock('event: other\ndata: {}')).toBeNull();
        expect(parseSseBlock('event: token')).toBeNull();
        expect(parseSseBlock('event: token\ndata: {nope')).toBeNull();
        expect(parseSseBlock(': ping')).toBeNull();
    });

    it('joins multi-line data with newlines and accepts "data:" without a space', () => {
        expect(parseSseBlock('event:token\ndata:{"text":\ndata:"z"}')).toEqual({ type: 'token', data: { text: 'z' } });
    });
});
