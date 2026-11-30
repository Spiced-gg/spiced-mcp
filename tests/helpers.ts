import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';

import { SpicedClient } from '../src/client.js';
import { createServer } from '../src/server.js';

export const ORIGIN = 'https://api.example.test';

export interface Route {
    status?: number;
    body?: unknown;
    /** Throw instead of answering, to imitate a network failure or a timeout. */
    throws?: Error;
    /** Send this raw text instead of JSON. */
    text?: string;
}

export interface MockFetch {
    fetch: typeof fetch;
    /** Every requested URL, in order, with the origin removed. */
    calls: string[];
    /** The init object of every request, in order. */
    inits: (RequestInit | undefined)[];
}

/** A fetch that answers from a table keyed by path plus query. Anything not in the table is a 404. */
export function mockFetch(routes: Record<string, Route>): MockFetch {
    const calls: string[] = [];
    const inits: (RequestInit | undefined)[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const key = url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url;
        calls.push(key);
        inits.push(init);
        const route = routes[key];
        if (!route) {
            return Response.json({ code: 'NOT_FOUND', message: 'Nothing here.' }, { status: 404 });
        }
        if (route.throws) throw route.throws;
        if (route.text !== undefined) return new Response(route.text, { status: route.status ?? 200 });
        return Response.json(route.body ?? {}, { status: route.status ?? 200 });
    };
    return { fetch: fetchImpl as typeof fetch, calls, inits };
}

export interface Harness extends MockFetch {
    mcp: Client;
    close: () => Promise<void>;
}

/** Connects a real MCP client to the server in-process, with the API replaced by the route table. */
export async function connect(routes: Record<string, Route>): Promise<Harness> {
    const mock = mockFetch(routes);
    return connectWith(new SpicedClient({ origin: ORIGIN, fetch: mock.fetch }), mock);
}

export async function connectWith(spiced: SpicedClient, mock: MockFetch = { fetch, calls: [], inits: [] }): Promise<Harness> {
    const handler = createMcpHandler(() => createServer(spiced));
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init))
    });
    const mcp = new Client({ name: 'test-harness', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await mcp.connect(transport);
    return {
        ...mock,
        mcp,
        close: async () => {
            await mcp.close();
            await handler.close();
        }
    };
}

/** The first text block of a tool result. */
export function textOf(result: { content?: unknown }): string {
    const blocks = Array.isArray(result.content) ? result.content : [];
    const first = blocks[0] as { type?: string; text?: string } | undefined;
    return first?.type === 'text' && typeof first.text === 'string' ? first.text : '';
}

// ---------------------------------------------------------------------------
// Fixtures shaped like the real API's documents
// ---------------------------------------------------------------------------

export function rawCard(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'aaaa1111bbbb2222cccc',
        title: 'Lantern Drift',
        slug: 'lantern-drift',
        developer: { name: 'Paper Boat Games', slug: 'paper-boat' },
        thumbnail: {
            url: 'https://media.example.test/covers/lantern-1280.jpg',
            sources: [
                { url: 'https://media.example.test/covers/lantern-96.jpg', width: 96 },
                { url: 'https://media.example.test/covers/lantern-1280.jpg', width: 1280 }
            ]
        },
        categories: ['puzzle', 'casual'],
        subcategories: ['match'],
        price: { type: 'free' },
        rating: null,
        badges: { placement: null, aiDisclosure: ['art'] },
        hasDemo: false,
        mobileFriendly: true,
        preRelease: false,
        ...overrides
    };
}

export function rawDetail(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...rawCard(),
        shortDescription: 'Guide paper lanterns down a quiet river.',
        fullDescription: 'A slow puzzle game about currents and timing.',
        engine: 'godot',
        contentRating: 'everyone',
        screenshots: ['https://media.example.test/screenshots/lantern-1.jpg'],
        languages: ['en', 'ja'],
        openPlay: true,
        acceptsCashDonations: true,
        ...overrides
    };
}

export const GAME_ID = 'aaaa1111bbbb2222cccc';
