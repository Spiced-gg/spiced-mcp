import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DEFAULT_API_ORIGIN, resolveApiOrigin, SpicedApiError, SpicedClient, USER_AGENT } from '../src/client.js';
import { REPO_URL, VERSION } from '../src/version.js';
import { mockFetch, ORIGIN } from './helpers.js';

async function failure(promise: Promise<unknown>): Promise<SpicedApiError> {
    try {
        await promise;
    } catch (error) {
        expect(error).toBeInstanceOf(SpicedApiError);
        return error as SpicedApiError;
    }
    throw new Error('expected the request to fail');
}

describe('SpicedClient requests', () => {
    it('sends a GET with the user agent and no credentials', async () => {
        const mock = mockFetch({ '/stats/platform': { body: { games: 1 } } });
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch });

        await expect(client.get('/stats/platform')).resolves.toEqual({ games: 1 });

        const init = mock.inits[0];
        const headers = new Headers(init?.headers);
        expect(init?.method).toBe('GET');
        expect(headers.get('user-agent')).toBe(USER_AGENT);
        expect(headers.get('authorization')).toBeNull();
        expect(headers.get('cookie')).toBeNull();
        expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('identifies itself by version and public repository', () => {
        expect(USER_AGENT).toBe(`spiced-mcp/${VERSION} (+${REPO_URL})`);
        expect(REPO_URL).toBe('https://github.com/Spiced-gg/spiced-mcp');
    });

    it('keeps the version constant in step with package.json', () => {
        const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
        expect(VERSION).toBe(pkg.version);
    });

    it('builds the query string and leaves out empty values', async () => {
        const mock = mockFetch({});
        const client = new SpicedClient({ origin: `${ORIGIN}/`, fetch: mock.fetch });

        await client.get('/catalog/games', { sort: 'new', category: undefined, q: '', limit: 5 }).catch(() => undefined);

        expect(mock.calls).toEqual(['/catalog/games?sort=new&limit=5']);
    });
});

describe('SpicedClient cache', () => {
    it('serves a repeat request from memory inside the window', async () => {
        const mock = mockFetch({ '/stats/platform': { body: { games: 1 } } });
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch });

        await client.get('/stats/platform');
        await client.get('/stats/platform');

        expect(mock.calls).toHaveLength(1);
    });

    it('shares one request between concurrent callers', async () => {
        const mock = mockFetch({ '/stats/platform': { body: { games: 1 } } });
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch });

        await Promise.all([client.get('/stats/platform'), client.get('/stats/platform')]);

        expect(mock.calls).toHaveLength(1);
    });

    it('fetches again once the window has passed', async () => {
        let now = 1_000;
        const mock = mockFetch({ '/stats/platform': { body: { games: 1 } } });
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch, cacheTtlMs: 60_000, now: () => now });

        await client.get('/stats/platform');
        now += 59_000;
        await client.get('/stats/platform');
        expect(mock.calls).toHaveLength(1);

        now += 2_000;
        await client.get('/stats/platform');
        expect(mock.calls).toHaveLength(2);
    });

    it('keys the cache by the full URL', async () => {
        const mock = mockFetch({
            '/catalog/games?limit=1': { body: { games: [] } },
            '/catalog/games?limit=2': { body: { games: [] } }
        });
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch });

        await client.get('/catalog/games', { limit: 1 });
        await client.get('/catalog/games', { limit: 2 });

        expect(mock.calls).toHaveLength(2);
    });

    it('does not cache failures', async () => {
        const mock = mockFetch({});
        const client = new SpicedClient({ origin: ORIGIN, fetch: mock.fetch });

        await failure(client.get('/games/missing'));
        await failure(client.get('/games/missing'));

        expect(mock.calls).toHaveLength(2);
    });
});

describe('SpicedClient errors', () => {
    it('classifies a 404', async () => {
        const mock = mockFetch({ '/games/nope': { status: 404, body: { code: 'NOT_FOUND', message: 'No game exists at this address.' } } });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/games/nope'));
        expect(error.kind).toBe('not_found');
        expect(error.status).toBe(404);
        expect(error.apiCode).toBe('NOT_FOUND');
    });

    it('classifies a 400 and keeps the API message', async () => {
        const mock = mockFetch({
            '/catalog/games?category=nope': { status: 400, body: { code: 'VALIDATION_FAILED', message: 'Unknown category.' } }
        });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/catalog/games', { category: 'nope' }));
        expect(error.kind).toBe('validation');
        expect(error.apiCode).toBe('VALIDATION_FAILED');
        expect(error.message).toBe('Unknown category.');
    });

    it('classifies other HTTP failures, even without a JSON body', async () => {
        const mock = mockFetch({ '/stats/platform': { status: 503, text: 'upstream unavailable' } });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/stats/platform'));
        expect(error.kind).toBe('http');
        expect(error.status).toBe(503);
    });

    it('classifies a network failure without leaking its detail', async () => {
        const mock = mockFetch({ '/stats/platform': { throws: new TypeError('fetch failed: ECONNREFUSED internal-host:443') } });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/stats/platform'));
        expect(error.kind).toBe('network');
        expect(error.message).not.toContain('ECONNREFUSED');
    });

    it('classifies a timeout', async () => {
        const mock = mockFetch({ '/stats/platform': { throws: new DOMException('The operation timed out.', 'TimeoutError') } });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/stats/platform'));
        expect(error.kind).toBe('timeout');
        expect(error.message).toContain('15 seconds');
    });

    it('aborts a request that outlives the timeout', async () => {
        const hanging = ((_input: string | URL | Request, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            })) as typeof fetch;
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: hanging, timeoutMs: 20 }).get('/stats/platform'));
        expect(error.kind).toBe('timeout');
    });

    it('classifies a 200 that is not JSON', async () => {
        const mock = mockFetch({ '/stats/platform': { text: '<html>maintenance</html>' } });
        const error = await failure(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }).get('/stats/platform'));
        expect(error.kind).toBe('bad_response');
    });
});

describe('resolveApiOrigin', () => {
    it('defaults to the public API', () => {
        expect(resolveApiOrigin({})).toBe(DEFAULT_API_ORIGIN);
        expect(resolveApiOrigin({ SPICED_API_ORIGIN: '  ' })).toBe('https://api.spiced.gg');
    });

    it('accepts an override and drops a trailing slash', () => {
        expect(resolveApiOrigin({ SPICED_API_ORIGIN: 'http://localhost:8787/' })).toBe('http://localhost:8787');
        expect(resolveApiOrigin({ SPICED_API_ORIGIN: 'https://staging.example.test/api/' })).toBe('https://staging.example.test/api');
    });

    it('rejects values that are not http or https URLs', () => {
        expect(() => resolveApiOrigin({ SPICED_API_ORIGIN: 'not a url' })).toThrow(/not a valid URL/);
        expect(() => resolveApiOrigin({ SPICED_API_ORIGIN: 'file:///etc/hosts' })).toThrow(/http or https/);
    });
});
