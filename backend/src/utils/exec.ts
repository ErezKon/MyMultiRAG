import { execFile } from 'node:child_process';

/** Options for {@link run}. */
export interface RunOptions {
    /** Kill the process after this many ms (default 120 s). */
    timeoutMs?: number;
    /** Max bytes of stdout/stderr (default 64 MB). */
    maxBuffer?: number;
}

/** A child process failed (non-zero exit, timeout, missing binary); `message` is short and safe. */
export class ExecError extends Error {
    constructor(
        public readonly command: string,
        message: string,
        public readonly stderr = '',
    ) {
        super(message);
        this.name = 'ExecError';
    }
}

/**
 * Run a binary with an argument array (never a shell string, A7) and return its UTF-8 stdout.
 * @throws ExecError with a short message (`<cmd> failed: <first stderr line>` / timeout / not found).
 */
export function run(command: string, args: string[], opts: RunOptions = {}): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(
            command,
            args,
            { timeout: opts.timeoutMs ?? 120_000, maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true },
            (err, stdout, stderr) => {
                if (!err) return resolve(stdout);
                const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
                let reason: string;
                if (e.code === 'ENOENT') reason = `${command} is not installed`;
                else if (e.killed || e.signal === 'SIGTERM') reason = `${command} timed out`;
                else {
                    const firstLine = String(stderr).split('\n').map((l) => l.trim()).find(Boolean);
                    reason = `${command} failed${firstLine ? `: ${firstLine}` : ''}`;
                }
                reject(new ExecError(command, reason.slice(0, 300), String(stderr)));
            },
        );
    });
}
