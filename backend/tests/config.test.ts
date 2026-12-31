import { ConfigError, loadConfig } from '../src/config';

const BASE = {
    MONGO_INITDB_ROOT_USERNAME: 'rag',
    MONGO_INITDB_ROOT_PASSWORD: 'p@ss/word',
    GOOGLE_CLIENT_ID: 'cid',
    ALLOWED_EMAILS: 'A@x.com,b@x.com, a@x.com ,',
    SESSION_SECRET: 's'.repeat(32),
};

describe('loadConfig', () => {
    it('applies defaults and derived values', () => {
        const c = loadConfig({ ...BASE });
        expect(c.PORT).toBe(3000);
        expect(c.LOG_LEVEL).toBe('info');
        expect(c.COOKIE_SECURE).toBe(true);
        expect(c.ANTHROPIC_MODELS).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']);
        expect(c.OPENAI_MODELS).toEqual([]);
        expect(c.CHUNK_SIZE).toBe(800);
        expect(c.EMBEDDING_MODEL).toBe('Xenova/multilingual-e5-small');
        expect(c.MONGODB_URI).toBe('mongodb://rag:p%40ss%2Fword@rag-mongo:27017/rag?authSource=admin');
        expect([...c.allowedEmails]).toEqual(['a@x.com', 'b@x.com']);
        expect(c.isProd).toBe(false);
    });

    it('treats empty strings as unset', () => {
        const c = loadConfig({ ...BASE, PORT: '', OPENAI_API_KEY: '', ANTHROPIC_MODELS: '', MONGODB_URI: '' });
        expect(c.PORT).toBe(3000);
        expect(c.OPENAI_API_KEY).toBeUndefined();
        expect(c.ANTHROPIC_MODELS).toHaveLength(3);
        expect(c.MONGODB_URI).toContain('@rag-mongo:27017');
    });

    it('parses numbers, booleans and lists', () => {
        const c = loadConfig({ ...BASE, PORT: '8080', COOKIE_SECURE: 'false', OPENAI_MODELS: 'm1, m2,,m1', NODE_ENV: 'production' });
        expect(c.PORT).toBe(8080);
        expect(c.COOKIE_SECURE).toBe(false);
        expect(c.OPENAI_MODELS).toEqual(['m1', 'm2']);
        expect(c.isProd).toBe(true);
    });

    it.each(['GOOGLE_CLIENT_ID', 'ALLOWED_EMAILS', 'SESSION_SECRET', 'MONGO_INITDB_ROOT_PASSWORD'])(
        'fails clearly when %s is missing',
        (name) => {
            const env: Record<string, string> = { ...BASE };
            delete env[name];
            expect(() => loadConfig(env)).toThrow(ConfigError);
            expect(() => loadConfig(env)).toThrow(new RegExp(name));
        },
    );

    it('lists every problem at once', () => {
        try {
            loadConfig({ SESSION_SECRET: 'short', PORT: 'abc', COOKIE_SECURE: 'maybe' });
            fail('expected ConfigError');
        } catch (err) {
            const issues = (err as ConfigError).issues.join('\n');
            expect(issues).toMatch(/SESSION_SECRET: must be at least 32 characters/);
            expect(issues).toMatch(/PORT/);
            expect(issues).toMatch(/COOKIE_SECURE/);
            expect(issues).toMatch(/GOOGLE_CLIENT_ID: is required/);
        }
    });

    it('rejects an empty allow-list and overlap >= chunk size', () => {
        expect(() => loadConfig({ ...BASE, ALLOWED_EMAILS: ' , ' })).toThrow(/ALLOWED_EMAILS/);
        expect(() => loadConfig({ ...BASE, CHUNK_SIZE: '100', CHUNK_OVERLAP: '100' })).toThrow(/CHUNK_OVERLAP/);
    });
});
