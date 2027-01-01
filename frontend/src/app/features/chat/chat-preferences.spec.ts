import { ChatPreferences } from './chat-preferences';

describe('ChatPreferences reasoning', () => {
    const KEY = 'rag.chat.reasoning';
    let prefs: ChatPreferences;

    beforeEach(() => {
        localStorage.clear();
        prefs = new ChatPreferences();
    });

    it('remembers one level per model in one JSON map; null forgets it', () => {
        expect(prefs.reasoningFor('m1')).toBeNull();
        prefs.setReasoning('m1', 'high');
        prefs.setReasoning('m2', 'low');
        expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ m1: 'high', m2: 'low' });
        prefs.setReasoning('m1', null);
        expect(prefs.reasoningFor('m1')).toBeNull();
        expect(prefs.reasoningFor('m2')).toBe('low');
        prefs.setReasoning('m2', null);
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    it.each(['not json', '[]', 'null', '{"m1":5}'])('ignores a damaged value: %s', (stored) => {
        localStorage.setItem(KEY, stored);
        expect(prefs.reasoningFor('m1')).toBeNull();
        prefs.setReasoning('m1', 'max');
        expect(prefs.reasoningFor('m1')).toBe('max');
    });
});

describe('ChatPreferences agent and web search', () => {
    beforeEach(() => localStorage.clear());

    it('open chat is stored as "open" and read as null; nothing stored is undefined', () => {
        const prefs = new ChatPreferences();
        expect(prefs.agentId).toBeUndefined();
        prefs.agentId = null;
        expect(localStorage.getItem('rag.chat.agentId')).toBe('open');
        expect(prefs.agentId).toBeNull();
        prefs.agentId = 'a1';
        expect(prefs.agentId).toBe('a1');
    });

    it('web search is off until turned on', () => {
        const prefs = new ChatPreferences();
        expect(prefs.webSearch).toBe(false);
        prefs.webSearch = true;
        expect(new ChatPreferences().webSearch).toBe(true);
        prefs.webSearch = false;
        expect(localStorage.getItem('rag.chat.webSearch')).toBeNull();
    });
});
