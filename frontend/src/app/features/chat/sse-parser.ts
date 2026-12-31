import type { ChatEvent } from '../../core/models';

/** Event types of the chat stream (A5); anything else is ignored. */
const EVENT_TYPES = new Set<ChatEvent['type']>(['start', 'token', 'tool', 'sources', 'title', 'done', 'error']);

/**
 * Incremental parser for the chat SSE stream (A7):
 * - bytes are decoded with one streaming `TextDecoder`, so a multi-byte (Hebrew) character split
 *   across network chunks is reassembled instead of turning into U+FFFD;
 * - text is buffered until a blank line (`\n\n`) closes an event, so events split across chunks
 *   and several events in one chunk both work;
 * - comment lines (`: ping`) and unknown or malformed events are ignored.
 */
export class SseParser {
    private readonly decoder = new TextDecoder('utf-8');
    private buffer = '';

    /** Feed one network chunk; returns the events it completed. */
    push(chunk: Uint8Array): ChatEvent[] {
        this.buffer += this.decoder.decode(chunk, { stream: true });
        return this.drain();
    }

    /** End of stream: flush the decoder and parse a last event that had no trailing blank line. */
    end(): ChatEvent[] {
        this.buffer += this.decoder.decode();
        const events = this.drain();
        const rest = this.buffer.trim();
        this.buffer = '';
        const last = rest ? parseSseBlock(rest) : null;
        return last ? [...events, last] : events;
    }

    private drain(): ChatEvent[] {
        // Normalise CRLF/CR line endings, except a trailing CR whose LF may arrive in the next chunk.
        this.buffer = this.buffer.replace(/\r\n/g, '\n').replace(/\r(?!$)/g, '\n');
        const events: ChatEvent[] = [];
        let boundary = this.buffer.indexOf('\n\n');
        while (boundary !== -1) {
            const event = parseSseBlock(this.buffer.slice(0, boundary));
            if (event) events.push(event);
            this.buffer = this.buffer.slice(boundary + 2);
            boundary = this.buffer.indexOf('\n\n');
        }
        return events;
    }
}

/** Parse one SSE event block (`event:` + `data:` lines); `null` for comments, unknown types or bad JSON. */
export function parseSseBlock(block: string): ChatEvent | null {
    let type = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
    }
    if (!data.length || !EVENT_TYPES.has(type as ChatEvent['type'])) return null;
    try {
        return { type, data: JSON.parse(data.join('\n')) } as ChatEvent;
    } catch {
        return null;
    }
}
