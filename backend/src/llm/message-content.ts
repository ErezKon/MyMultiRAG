/**
 * Plain text of a chat message's `content`: either a string (OpenAI) or an array of content
 * blocks (Anthropic/Gemini, incl. streamed chunks). Only `text` blocks count; tool-use, image,
 * thinking and other blocks are ignored. Gemini returns its thoughts as `text` blocks marked
 * `thought: true`; they are ignored too (reasoning text is never shown or stored).
 */
export function contentToText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => {
                if (typeof part === 'string') return part;
                if (part && typeof part === 'object' && (part as { type?: string }).type === 'text' && !(part as { thought?: boolean }).thought) {
                    return String((part as { text?: unknown }).text ?? '');
                }
                return '';
            })
            .join('');
    }
    return '';
}
