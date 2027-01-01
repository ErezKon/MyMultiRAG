import fs from 'node:fs';
import path from 'node:path';
import { ConfigError, ENV_KEYS, loadConfig } from '../src/config';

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
        expect(c.MODELS_REFRESH_HOURS).toBe(24);
        expect(c.MODELS_FETCH_TIMEOUT_MS).toBe(20_000);
        expect(c.MODEL_CATALOG_URL).toBe('https://models.dev/api.json');
        expect(c.MODELS_EXCLUDE).toEqual([]);
        expect(c.MODELS_INCLUDE).toEqual([]);
        expect(c.OPENAI_USE_RESPONSES_API).toBe('auto');
        expect(c.LLM_MAX_OUTPUT_TOKENS_REASONING).toBe(32_000);
        expect(c.CHUNK_SIZE).toBe(800);
        expect([c.CHAT_ATTACHMENT_MAX_MB, c.CHAT_ATTACHMENTS_MAX_FILES, c.CHAT_ATTACHMENTS_HISTORY_MAX_MB]).toEqual([10, 5, 20]);
        expect(c.WEB_SEARCH_MAX_USES).toBe(5);
        expect(c.EMBEDDING_MODEL).toBe('Xenova/multilingual-e5-small');
        expect(c.MONGODB_URI).toBe('mongodb://rag:p%40ss%2Fword@rag-mongo:27017/rag?authSource=admin');
        expect([...c.allowedEmails]).toEqual(['a@x.com', 'b@x.com']);
        expect(c.isProd).toBe(false);
    });

    it('treats empty strings as unset', () => {
        const c = loadConfig({ ...BASE, PORT: '', OPENAI_API_KEY: '', MODEL_CATALOG_URL: '', MODELS_EXCLUDE: '', MONGODB_URI: '' });
        expect(c.PORT).toBe(3000);
        expect(c.OPENAI_API_KEY).toBeUndefined();
        expect(c.MODEL_CATALOG_URL).toBe('https://models.dev/api.json');
        expect(c.MODELS_EXCLUDE).toEqual([]);
        expect(c.MONGODB_URI).toContain('@rag-mongo:27017');
    });

    it('LEGACY_AGENTS_OWNER is optional and lower-cased', () => {
        expect(loadConfig({ ...BASE }).LEGACY_AGENTS_OWNER).toBeUndefined();
        expect(loadConfig({ ...BASE, LEGACY_AGENTS_OWNER: '' }).LEGACY_AGENTS_OWNER).toBeUndefined();
        expect(loadConfig({ ...BASE, LEGACY_AGENTS_OWNER: ' Me@X.com ' }).LEGACY_AGENTS_OWNER).toBe('me@x.com');
    });

    it('parses numbers, booleans and lists', () => {
        const c = loadConfig({ ...BASE, PORT: '8080', COOKIE_SECURE: 'false', MODELS_EXCLUDE: '*-x, m2,,*-x', NODE_ENV: 'production' });
        expect(c.PORT).toBe(8080);
        expect(c.COOKIE_SECURE).toBe(false);
        expect(c.MODELS_EXCLUDE).toEqual(['*-x', 'm2']);
        expect(c.isProd).toBe(true);
    });

    it('OPENAI_USE_RESPONSES_API is auto, true or false', () => {
        expect(loadConfig({ ...BASE, OPENAI_USE_RESPONSES_API: 'false' }).OPENAI_USE_RESPONSES_API).toBe('false');
        expect(() => loadConfig({ ...BASE, OPENAI_USE_RESPONSES_API: 'maybe' })).toThrow(/OPENAI_USE_RESPONSES_API/);
    });

    it('ignores the removed *_MODELS variables', () => {
        expect(loadConfig({ ...BASE, OPENAI_MODELS: 'a', ANTHROPIC_MODELS: 'b', GEMINI_MODELS: 'c' })).toEqual(loadConfig({ ...BASE }));
    });

    it('validates MODELS_INCLUDE entries and the catalog URL', () => {
        expect(loadConfig({ ...BASE, MODELS_INCLUDE: 'openai:my-model, google:x:y' }).MODELS_INCLUDE).toEqual(['openai:my-model', 'google:x:y']);
        expect(() => loadConfig({ ...BASE, MODELS_INCLUDE: 'my-model' })).toThrow(/MODELS_INCLUDE/);
        expect(() => loadConfig({ ...BASE, MODELS_INCLUDE: 'other:my-model' })).toThrow(/MODELS_INCLUDE/);
        expect(() => loadConfig({ ...BASE, MODEL_CATALOG_URL: 'nope' })).toThrow(/MODEL_CATALOG_URL/);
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

const ENV_EXAMPLE = path.join(__dirname, '..', '.env.example');

// The production image does not contain `.env.example`.
(fs.existsSync(ENV_EXAMPLE) ? describe : describe.skip)('.env.example', () => {
    it('lists exactly the variables of the schema', () => {
        const listed = [...fs.readFileSync(ENV_EXAMPLE, 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
        // NODE_ENV is set by the Docker image, not by the user.
        expect([...listed].sort()).toEqual(ENV_KEYS.filter((k) => k !== 'NODE_ENV').sort());
    });
});
