import type { UrlSegment } from '@angular/router';
import { chatMatcher } from './app.routes';

const segs = (...paths: string[]) => paths.map((path) => ({ path, parameters: {} }) as UrlSegment);

describe('chatMatcher', () => {
    it('matches /chat without a conversation id', () => {
        expect(chatMatcher(segs('chat'))).toEqual({ consumed: segs('chat'), posParams: {} });
    });

    it('matches /chat/:conversationId', () => {
        const result = chatMatcher(segs('chat', 'abc'));
        expect(result?.consumed).toHaveLength(2);
        expect(result?.posParams?.['conversationId'].path).toBe('abc');
    });

    it('does not match other paths', () => {
        expect(chatMatcher(segs('agents'))).toBeNull();
        expect(chatMatcher(segs('chat', 'a', 'b'))).toBeNull();
        expect(chatMatcher([])).toBeNull();
    });
});
