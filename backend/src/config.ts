import * as dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Central configuration. Every environment variable of the backend is read HERE and nowhere else.
 * Adding a variable means: this file + `.env.example` + the backend README table.
 */

/** Treat empty strings (e.g. `OPENAI_API_KEY=` in `.env`) as "not set" so defaults apply. */
const blankToUndefined = (v: unknown): unknown =>
    typeof v === 'string' && v.trim() === '' ? undefined : v;

const optionalString = () => z.preprocess(blankToUndefined, z.string().trim().optional());
const requiredString = () => z.preprocess(blankToUndefined, z.string({ message: 'is required' }).trim().min(1, 'is required'));
const optionalUrl = () => z.preprocess(blankToUndefined, z.url().optional());
const int = (def: number, min = 1) => z.preprocess(blankToUndefined, z.coerce.number().int().min(min).default(def));
const str = (def: string) => z.preprocess(blankToUndefined, z.string().trim().default(def));

/** Comma-separated list → trimmed, de-duplicated, non-empty items. */
const csvList = (def = '') =>
    z.preprocess(
        blankToUndefined,
        z
            .string()
            .default(def)
            .transform((s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))]),
    );

const bool = (def: boolean) =>
    z.preprocess(
        blankToUndefined,
        z
            .enum(['true', 'false', '1', '0', 'yes', 'no'], { message: 'must be true or false' })
            .default(def ? 'true' : 'false')
            .transform((v) => v === 'true' || v === '1' || v === 'yes'),
    );

const EnvSchema = z
    .object({
        NODE_ENV: str('development'),
        PORT: int(3000),
        LOG_LEVEL: z.preprocess(blankToUndefined, z.enum(['debug', 'info', 'warn', 'error']).default('info')),

        MONGO_INITDB_ROOT_USERNAME: requiredString(),
        MONGO_INITDB_ROOT_PASSWORD: requiredString(),
        MONGODB_URI: optionalString(),

        OPENAI_API_KEY: optionalString(),
        OPENAI_BASE_URL: optionalUrl(),
        /** `auto` = Responses API unless `OPENAI_BASE_URL` is set (see `usesResponsesApi`). */
        OPENAI_USE_RESPONSES_API: z.preprocess(blankToUndefined, z.enum(['auto', 'true', 'false']).default('auto')),
        ANTHROPIC_API_KEY: optionalString(),
        ANTHROPIC_BASE_URL: optionalUrl(),
        GOOGLE_API_KEY: optionalString(),
        DEFAULT_MODEL: optionalString(),
        MODELS_REFRESH_HOURS: int(24),
        MODELS_FETCH_TIMEOUT_MS: int(20_000),
        MODEL_CATALOG_URL: z.preprocess(blankToUndefined, z.url().default('https://models.dev/api.json')),
        /** Model id patterns to hide (`*` = any characters). */
        MODELS_EXCLUDE: csvList(),
        /** `provider:id` entries to offer although the catalog does not know them. */
        MODELS_INCLUDE: csvList().refine((list) => list.every((x) => /^(openai|anthropic|google):\S+$/.test(x)), {
            message: 'every entry must look like provider:id (provider: openai, anthropic or google)',
        }),
        LLM_MAX_OUTPUT_TOKENS: int(8192),
        /** Output cap used instead when a reasoning level is active. */
        LLM_MAX_OUTPUT_TOKENS_REASONING: int(32_000),
        LLM_REQUEST_TIMEOUT_MS: int(120_000),
        AGENT_MAX_STEPS: int(12),
        CHAT_HISTORY_MAX_MESSAGES: int(20, 0),
        /** Open-chat attachments: per file, per message, and re-sent with the history per request. */
        CHAT_ATTACHMENT_MAX_MB: int(10),
        CHAT_ATTACHMENTS_MAX_FILES: int(5),
        CHAT_ATTACHMENTS_HISTORY_MAX_MB: int(20, 0),
        /** Web searches per answer in an open chat (Anthropic only; the others have no such limit). */
        WEB_SEARCH_MAX_USES: int(5),

        GOOGLE_CLIENT_ID: requiredString(),
        GOOGLE_PICKER_API_KEY: optionalString(),
        GOOGLE_APP_ID: optionalString(),
        ALLOWED_EMAILS: z.preprocess(
            blankToUndefined,
            z
                .string({ message: 'is required' })
                .transform((s) => [...new Set(s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))])
                .refine((list) => list.length > 0, 'must contain at least one email'),
        ),
        /** Owner given to agents created before agents had owners; unset = first `ALLOWED_EMAILS` entry. */
        LEGACY_AGENTS_OWNER: z.preprocess(blankToUndefined, z.string().trim().toLowerCase().optional()),

        SESSION_SECRET: z.preprocess(
            blankToUndefined,
            z.string({ message: 'is required' }).min(32, 'must be at least 32 characters'),
        ),
        SESSION_TTL_DAYS: int(7),
        COOKIE_SECURE: bool(true),

        UPLOAD_DIR: str('/app/data/uploads'),
        MAX_UPLOAD_MB: int(50),
        MAX_FILES_PER_UPLOAD: int(20),

        EMBEDDING_MODEL: str('Xenova/multilingual-e5-small'),
        EMBEDDING_CACHE_DIR: str('/app/data/models'),
        CHUNK_SIZE: int(800, 50),
        CHUNK_OVERLAP: int(120, 0),
        RETRIEVAL_TOP_K: int(8),
        FULL_CONTEXT_MAX_CHARS: int(60_000, 0),

        VISION_MODEL: optionalString(),
        OCR_LANGS: str('heb+eng'),
        OCR_MAX_PAGES: int(200),
        PDF_RENDER_DPI: int(150, 36),
    })
    .refine((e) => e.CHUNK_OVERLAP < e.CHUNK_SIZE, {
        path: ['CHUNK_OVERLAP'],
        message: 'must be smaller than CHUNK_SIZE',
    });

type ParsedEnv = z.infer<typeof EnvSchema>;

/** Name of every variable the backend reads (a test compares them with `.env.example`). */
export const ENV_KEYS: readonly string[] = Object.keys(EnvSchema.shape);

/** Fully resolved, typed configuration. */
export interface AppConfig extends Omit<ParsedEnv, 'MONGODB_URI' | 'ALLOWED_EMAILS'> {
    MONGODB_URI: string;
    /** Lower-cased allow-list of Google accounts. */
    allowedEmails: Set<string>;
    isProd: boolean;
}

/** Thrown when the environment is invalid; the message lists every problem. */
export class ConfigError extends Error {
    constructor(public readonly issues: string[]) {
        super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
        this.name = 'ConfigError';
    }
}

/**
 * Parse and validate an environment object. Pure — used by tests with a custom env.
 * @throws ConfigError listing every invalid/missing variable.
 */
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
    const result = EnvSchema.safeParse(env);
    if (!result.success) {
        const issues = result.error.issues.map((i) => `${i.path.join('.') || '(env)'}: ${i.message}`);
        throw new ConfigError(issues);
    }
    const { MONGODB_URI, ALLOWED_EMAILS, ...rest } = result.data;
    const user = encodeURIComponent(rest.MONGO_INITDB_ROOT_USERNAME);
    const pass = encodeURIComponent(rest.MONGO_INITDB_ROOT_PASSWORD);
    return {
        ...rest,
        MONGODB_URI: MONGODB_URI ?? `mongodb://${user}:${pass}@rag-mongo:27017/rag?authSource=admin`,
        allowedEmails: new Set(ALLOWED_EMAILS),
        isProd: rest.NODE_ENV === 'production',
    };
}

// Local development convenience: load backend/.env when present (never overrides real env vars).
// Skipped under jest so tests never depend on a developer's secrets.
if (process.env.NODE_ENV !== 'test') {
    dotenv.config({ quiet: true });
}

function initConfig(): AppConfig {
    try {
        return loadConfig(process.env);
    } catch (err) {
        if (err instanceof ConfigError && process.env.NODE_ENV !== 'test') {
            // Fail fast with a readable message instead of a stack trace.
            console.error(err.message);
            process.exit(1);
        }
        throw err;
    }
}

/** The process-wide configuration, validated once at import time (fail fast). */
export const config: AppConfig = initConfig();
