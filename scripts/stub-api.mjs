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
    preRelease: false,
    launchedAt: '2026-01-01T23:30:00.000Z'
};

/** A second card with no launchedAt, as for a game that has not launched yet. */
const UNLAUNCHED_CARD = {
    ...CARD,
    id: 'dddd3333eeee4444ffff',
    title: 'Harbor Lights',
    slug: 'harbor-lights',
    preRelease: true,
    launchedAt: undefined
};

const DETAIL = {
    ...CARD,
    shortDescription: 'Guide paper lanterns down a quiet river.',
    fullDescription: 'A slow puzzle game about currents and timing.',
    engine: 'godot',
    contentRating: 'everyone',
    screenshots: [],
    languages: ['en'],
    openPlay: true,
    acceptsCashDonations: false
};

const catalog = sort => ({ games: [CARD, UNLAUNCHED_CARD], sort, total: 2 });

/** Responses keyed by path plus query string, exactly as the server requests them. */
export const FIXTURES = {
    '/stats/platform': { games: 4242, players: 31337, asOf: '2026-01-01T00:00:00.000Z' },
    '/catalog/games?sort=new&limit=3': catalog('new'),
    '/games/lantern-drift': DETAIL,
    '/catalog/games?sort=trending&limit=120': catalog('trending'),
    '/catalog/games?sort=rated&limit=120': catalog('rated'),
    '/catalog/games?sort=new&limit=120': catalog('new'),
    '/catalog/shelves': { hero: [], shelves: [{ id: 'new-releases', title: 'New releases', containsPaidPlacement: false, items: [CARD] }] },
    [`/games/${CARD.id}/leaderboard`]: {
        entries: [{ rank: 1, score: 42, displayName: 'river-fox', publicId: 'AbCdEf123456', verified: false, submittedAt: '2026-01-02' }],
        today: []
    },
    '/leaderboards/games': { games: [{ game: CARD, players: 1, top: { rank: 1, score: 42, displayName: 'river-fox', publicId: 'AbCdEf123456' } }] },
    '/daily-challenge/history': { days: [{ day: '2026-01-02', game: CARD, players: 1 }] },
    [`/games/${CARD.id}/achievements`]: { achievements: [{ key: 'first_light', name: 'First Light', description: 'Float a lantern.' }], hiddenCount: 0 },
    [`/games/${CARD.id}/items`]: { items: [] }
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
