import { config } from '../config';

/** Minimal tagged logger. Never pass secrets (API keys, cookies, tokens) to it. */
export interface Logger {
    debug: (message: string) => void;
    info: (message: string) => void;
    warn: (message: string) => void;
    error: (message: string, err?: unknown) => void;
}

type Level = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Render an error compactly (message + stack only at debug level). */
function describe(err: unknown): string {
    if (err instanceof Error) {
        return config.LOG_LEVEL === 'debug' && err.stack ? err.stack : `${err.name}: ${err.message}`;
    }
    return String(err);
}

/**
 * Create a logger whose lines are prefixed with a timestamp, the level and `tag`.
 * @param tag Display tag, e.g. `"[auth]"`.
 */
export function getLogger(tag: string): Logger {
    const write = (level: Level, message: string): void => {
        if (LEVELS[level] < LEVELS[config.LOG_LEVEL]) return;
        const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${tag} ${message}`;
        if (level === 'error') console.error(line);
        else if (level === 'warn') console.warn(line);
        else console.log(line);
    };
    return {
        debug: (m) => write('debug', m),
        info: (m) => write('info', m),
        warn: (m) => write('warn', m),
        error: (m, err) => write('error', err === undefined ? m : `${m} — ${describe(err)}`),
    };
}
