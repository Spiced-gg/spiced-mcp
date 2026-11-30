import { REPO_URL, VERSION } from './version.js';

export const DEFAULT_API_ORIGIN = 'https://api.spiced.gg';
export const USER_AGENT = `spiced-mcp/${VERSION} (+${REPO_URL})`;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 200;

export type ApiErrorKind = 'not_found' | 'validation' | 'http' | 'timeout' | 'network' | 'bad_response';

/** A failed API call, already classified so tools can write a helpful message. */
export class SpicedApiError extends Error {
    readonly kind: ApiErrorKind;
    readonly status: number | undefined;
    /** The `code` field from the API's error body, when there was one. */
    readonly apiCode: string | undefined;

    constructor(kind: ApiErrorKind, message: string, options: { status?: number; apiCode?: string } = {}) {
        super(message);
        this.name = 'SpicedApiError';
        this.kind = kind;
        this.status = options.status;
        this.apiCode = options.apiCode;
    }
}

export type QueryParams = Record<string, string | number | undefined>;

export interface SpicedClientOptions {
    origin?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
    cacheTtlMs?: number;
    now?: () => number;
}

interface CacheEntry {
    expires: number;
    value: Promise<unknown>;
}

/** Reads SPICED_API_ORIGIN, falling back to the public API. Throws on a value that is not an http(s) URL. */
export function resolveApiOrigin(env: Record<string, string | undefined> = process.env): string {
    const raw = env.SPICED_API_ORIGIN?.trim();
    if (!raw) return DEFAULT_API_ORIGIN;
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new Error(`SPICED_API_ORIGIN is not a valid URL: ${raw}`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error(`SPICED_API_ORIGIN must be an http or https URL: ${raw}`);
    }
    return url.origin + url.pathname.replace(/\/+$/, '');
}

/**
 * The only place this server talks to the network. GET only, no credentials,
 * with a timeout and a short in-memory cache keyed by full URL.
 */
export class SpicedClient {
    readonly origin: string;
    readonly #fetch: typeof fetch;
    readonly #timeoutMs: number;
    readonly #cacheTtlMs: number;
    readonly #now: () => number;
    readonly #cache = new Map<string, CacheEntry>();

    constructor(options: SpicedClientOptions = {}) {
        this.origin = (options.origin ?? DEFAULT_API_ORIGIN).replace(/\/+$/, '');
        this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
        this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        this.#cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
        this.#now = options.now ?? Date.now;
    }

    /** GET a JSON document. `path` must start with a slash; callers encode path segments. */
    get(path: string, query: QueryParams = {}): Promise<unknown> {
        const url = this.#buildUrl(path, query);
        const now = this.#now();
        const hit = this.#cache.get(url);
        if (hit && hit.expires > now) return hit.value;

        const value = this.#request(url);
        if (this.#cacheTtlMs > 0) {
            this.#prune(now);
            this.#cache.set(url, { expires: now + this.#cacheTtlMs, value });
            // Failures are never served from the cache.
            value.catch(() => {
                if (this.#cache.get(url)?.value === value) this.#cache.delete(url);
            });
        }
        return value;
    }

    #buildUrl(path: string, query: QueryParams): string {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== '') params.set(key, String(value));
        }
        const search = params.toString();
        return `${this.origin}${path}${search ? `?${search}` : ''}`;
    }

    #prune(now: number): void {
        for (const [key, entry] of this.#cache) {
            if (entry.expires <= now) this.#cache.delete(key);
        }
        while (this.#cache.size >= MAX_CACHE_ENTRIES) {
            const oldest = this.#cache.keys().next().value;
            if (oldest === undefined) break;
            this.#cache.delete(oldest);
        }
    }

    async #request(url: string): Promise<unknown> {
        let response: Response;
        try {
            response = await this.#fetch(url, {
                method: 'GET',
                headers: { accept: 'application/json', 'user-agent': USER_AGENT },
                signal: AbortSignal.timeout(this.#timeoutMs)
            });
        } catch (error) {
            const name = error instanceof Error ? error.name : '';
            if (name === 'TimeoutError' || name === 'AbortError') {
                throw new SpicedApiError('timeout', `No response within ${Math.round(this.#timeoutMs / 1000)} seconds`);
            }
            throw new SpicedApiError('network', 'The request could not be completed');
        }

        let body: unknown;
        let parsed = true;
        try {
            body = await response.json();
        } catch {
            parsed = false;
        }

        if (!response.ok) {
            const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
            const apiCode = typeof record.code === 'string' ? record.code : undefined;
            const apiMessage = typeof record.message === 'string' ? record.message : `HTTP ${response.status}`;
            const kind: ApiErrorKind = response.status === 404 ? 'not_found' : response.status === 400 ? 'validation' : 'http';
            throw new SpicedApiError(kind, apiMessage, { status: response.status, apiCode });
        }
        if (!parsed) {
            throw new SpicedApiError('bad_response', 'The response was not valid JSON', { status: response.status });
        }
        return body;
    }
}
