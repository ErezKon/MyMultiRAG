/** An HTTP response outside 2xx. */
export class HttpStatusError extends Error {
    constructor(
        public readonly status: number,
        message: string,
    ) {
        super(message);
        this.name = 'HttpStatusError';
    }
}

export interface GetJsonOptions {
    headers?: Record<string, string>;
    timeoutMs: number;
}

/** Why a request failed, in a few words (`fetch` hides the useful part in `cause`). */
function reasonOf(err: unknown): string {
    const { name, cause } = (err ?? {}) as { name?: string; cause?: { code?: unknown } };
    if (name === 'TimeoutError') return 'timed out';
    if (name === 'SyntaxError') return 'response is not valid JSON';
    return typeof cause?.code === 'string' ? cause.code : 'request failed';
}

/**
 * GET a URL and parse the JSON body. The timeout covers the whole exchange, body included.
 * Error messages hold only origin + path: never the query, the headers or the response body.
 * @throws HttpStatusError on a non-2xx status, Error on network failure, timeout or invalid JSON
 */
export async function getJson<T>(url: string, { headers, timeoutMs }: GetJsonOptions): Promise<T> {
    const { origin, pathname } = new URL(url);
    const target = `GET ${origin}${pathname}`;
    let res: Response;
    try {
        res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) return (await res.json()) as T;
    } catch (err) {
        throw new Error(`${target}: ${reasonOf(err)}`);
    }
    throw new HttpStatusError(res.status, `${target}: HTTP ${res.status}`);
}
