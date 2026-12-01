// A tiny local stand-in for the spiced.gg API, used by the stdio and pack
// checks so that neither the publish gate nor CI sends a request to
// api.spiced.gg. It serves fixed fixture documents for the few paths the
// checks call, answers anything else with 404, and records every request so
// the checks can assert exactly what the server asked for.

import { createServer } from 'node:http';

const CARD = {
    id: 'aaaa1111bbbb2222cccc',
    title: 'Lantern Drift',
    slug: 'lantern-drift',
    developer: { name: 'Paper Boat Games', slug: 'paper-boat' },
    thumbnail: { url: 'https://media.example.test/covers/lantern-1280.jpg', sources: [] },
    categories: ['puzzle'],
    subcategories: [],
    price: { type: 'free' },
    rating: null,
    badges: { placement: null, aiDisclosure: [] },
    hasDemo: false,
    mobileFriendly: true,
    preRelease: false
};

/** Responses keyed by path plus query string, exactly as the server requests them. */
export const FIXTURES = {
    '/stats/platform': { games: 4242, players: 31337, asOf: '2026-01-01T00:00:00.000Z' },
    '/catalog/games?sort=new&limit=3': { games: [CARD], sort: 'new', total: 1 }
};

/**
 * Starts the stub on a random free port on 127.0.0.1.
 * Returns its origin, the list of requests it has received, and a close function.
 */
export async function startStubApi() {
    const requests = [];
    const server = createServer((req, res) => {
        const url = req.url ?? '/';
        requests.push(`${req.method} ${url}`);
        const body = req.method === 'GET' ? FIXTURES[url] : undefined;
        const status = req.method !== 'GET' ? 405 : body ? 200 : 404;
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body ?? { message: status === 405 ? 'Method Not Allowed' : 'Not Found' }));
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    return {
        origin: `http://127.0.0.1:${port}`,
        requests,
        close: () =>
            new Promise(resolve => {
                server.closeAllConnections();
                server.close(() => resolve());
            })
    };
}
