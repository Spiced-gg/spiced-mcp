import { afterEach, describe, expect, it } from 'vitest';

import { connect, GAME_ID, type Harness, rawCard, rawDetail, type Route, textOf } from './helpers.js';

let harness: Harness | undefined;

async function start(routes: Record<string, Route>): Promise<Harness> {
    harness = await connect(routes);
    return harness;
}

afterEach(async () => {
    await harness?.close();
    harness = undefined;
});

const OTHER_A = rawCard({ id: 'other-a', slug: 'quiet-kiln', title: 'Quiet Kiln' });
const OTHER_B = rawCard({ id: 'other-b', slug: 'river-run', title: 'River Run' });
const THIS = rawCard();

function catalog(sort: string, games: unknown[], total = games.length): Record<string, Route> {
    return { [`/catalog/games?sort=${sort}&limit=120`]: { body: { games, sort, total } } };
}

/** Every route spiced_get_game_pulse reads, for a game that has something everywhere. */
function pulseRoutes(overrides: Record<string, Route> = {}): Record<string, Route> {
    return {
        '/games/lantern-drift': { body: rawDetail({ rating: null }) },
        ...catalog('trending', [OTHER_A, OTHER_B, OTHER_A, THIS]),
        ...catalog('rated', [THIS, OTHER_A]),
        ...catalog('new', [OTHER_B, THIS]),
        '/catalog/shelves': {
            body: {
                hero: [{ id: 'h1', slug: 'river-run', title: 'River Run' }],
                shelves: [
                    { id: 'new-releases', title: 'New releases', containsPaidPlacement: false, items: [OTHER_A, THIS] },
                    { id: 'coming-soon', title: 'Coming soon', containsPaidPlacement: false, items: [OTHER_B] }
                ]
            }
        },
        [`/games/${GAME_ID}/leaderboard`]: {
            body: {
                entries: [
                    {
                        rank: 1,
                        score: 251,
                        displayName: 'river-fox',
                        publicId: 'AbCdEf123456',
                        verified: true,
                        submittedAt: '2026-01-02T21:43:17.123Z',
                        avatarUrl: 'https://media.example.test/avatars/x/face-256.jpg'
                    },
                    { rank: 2, score: 100, displayName: 'quiet-owl', publicId: 'ZyXwVu654321', verified: false }
                ],
                today: []
            }
        },
        '/leaderboards/games': {
            body: {
                games: [
                    { game: OTHER_A, players: 13, top: { rank: 1, score: 9000, displayName: 'x', publicId: 'p1' } },
                    { game: THIS, players: 10, top: { rank: 1, score: 251, displayName: 'river-fox', publicId: 'AbCdEf123456' } }
                ]
            }
        },
        '/daily-challenge/history': {
            body: {
                days: [
                    { day: '2026-01-05', game: OTHER_A, players: 3 },
                    { day: '2026-01-04', game: THIS, players: 4 },
                    { day: '2026-01-02', game: THIS, players: 2 }
                ]
            }
        },
        [`/games/${GAME_ID}/achievements`]: {
            body: {
                achievements: [
                    { key: 'a', name: 'A', description: 'a' },
                    { key: 'b', name: 'B', description: 'b' },
                    { key: 'c', name: 'C', description: 'c' }
                ],
                hiddenCount: 1
            }
        },
        [`/games/${GAME_ID}/items`]: { body: { items: [{ key: 'lamp' }, { key: 'boat' }] } },
        ...overrides
    };
}

type PulseOut = {
    game: { slug: string };
    orderings: Record<'trending' | 'rated' | 'new', { status: string; rank?: number; total: number; scanned: number }>;
    rating: unknown;
    shelves: { id: string; title: string }[];
    featuredInHero: boolean;
    leaderboard: {
        hasLeaderboard: boolean;
        players: number;
        playersSource: string;
        top?: { rank: number; score: number; verified: boolean; submittedAt?: string; displayName: string; publicId: string };
    };
    dailyChallenge: { dates: string[]; historyDays: number };
    achievements: { total: number; hidden: number };
    items: { count: number };
    apiCalls: number;
    developerDashboardUrl: string;
};

const JUDGEMENT = /\b(well|good|great|bad|poor|strong|weak|impressive|healthy|struggl\w*|excellent|solid|better|worse)\b/i;

describe('spiced_get_game_pulse', () => {
    it('reports the public standing of a typical game, with the call count', async () => {
        const { mcp, calls } = await start(pulseRoutes());
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(result.isError, textOf(result)).toBeFalsy();
        const data = result.structuredContent as PulseOut;

        expect(data.orderings.trending).toEqual({ status: 'listed', rank: 4, total: 4, scanned: 4 });
        expect(data.orderings.rated).toEqual({ status: 'listed', rank: 1, total: 2, scanned: 2 });
        expect(data.orderings.new).toEqual({ status: 'listed', rank: 2, total: 2, scanned: 2 });
        expect(data.rating).toBeNull();
        expect(data.shelves).toEqual([{ id: 'new-releases', title: 'New releases' }]);
        expect(data.featuredInHero).toBe(false);
        expect(data.leaderboard).toEqual({
            hasLeaderboard: true,
            players: 10,
            playersSource: 'leaderboard_index',
            top: { rank: 1, score: 251, displayName: 'river-fox', publicId: 'AbCdEf123456', verified: true, submittedAt: '2026-01-02' }
        });
        expect(data.dailyChallenge).toEqual({ dates: ['2026-01-04', '2026-01-02'], historyDays: 3 });
        expect(data.achievements).toEqual({ total: 4, hidden: 1 });
        expect(data.items).toEqual({ count: 2 });
        expect(data.apiCalls).toBe(10);
        expect(calls).toHaveLength(10);
        expect(data.developerDashboardUrl).toBe('https://spiced.gg/developers/games/lantern-drift');

        const text = textOf(result);
        expect(text).toContain('public standing only');
        expect(text).toContain('not your analytics');
        expect(text).toContain('https://spiced.gg/developers/games/lantern-drift');
        expect(text).toContain('4 of 4 under trending');
        expect(text).toContain('1 of 2 under rated');
        expect(text).toContain('first 120 games');
        expect(text).toContain('Rating: none yet.');
        expect(text).toContain('Shelves: New releases.');
        expect(text).toContain('Leaderboard: 10 players. Top score 251 by river-fox (public id AbCdEf123456), verified, submitted 2026-01-02.');
        expect(text).toContain('Daily challenge on 2026-01-04, 2026-01-02');
        expect(text).toContain('Achievements: 4 (1 hidden). Items: 2.');
        expect(text).toContain('API calls: 10.');
        expect(text).not.toMatch(JUDGEMENT);
        expect(text).not.toMatch(/\d{2}:\d{2}/);
        expect(JSON.stringify(result)).not.toContain('avatars/');
        expect(text).not.toContain('Quiet Kiln');
        expect(text).not.toContain('Paper Boat');
    });

    it('says public standing only and links the dashboard in its description', async () => {
        const { mcp } = await start({});
        const { tools } = await mcp.listTools();
        const description = tools.find(tool => tool.name === 'spiced_get_game_pulse')?.description ?? '';
        expect(description).toContain('public standing only');
        expect(description).toContain('not the developer analytics');
        expect(description).toContain('https://spiced.gg/developers/games/<slug>');
    });

    it('reports a game with no leaderboard, no rating and on no shelf', async () => {
        const { mcp } = await start(
            pulseRoutes({
                '/catalog/shelves': { body: { hero: [], shelves: [{ id: 'new-releases', title: 'New releases', items: [OTHER_A] }] } },
                [`/games/${GAME_ID}/leaderboard`]: { body: { entries: [], today: [] } },
                '/leaderboards/games': { body: { games: [{ game: OTHER_A, players: 3 }] } },
                '/daily-challenge/history': { body: { days: [{ day: '2026-01-05', game: OTHER_A, players: 3 }] } },
                [`/games/${GAME_ID}/achievements`]: { body: { achievements: [], hiddenCount: 0 } },
                [`/games/${GAME_ID}/items`]: { body: { items: [] } }
            })
        );
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(result.isError, textOf(result)).toBeFalsy();
        const data = result.structuredContent as PulseOut;
        expect(data.shelves).toEqual([]);
        expect(data.leaderboard).toEqual({ hasLeaderboard: false, players: 0, playersSource: 'board_entries' });
        expect(data.dailyChallenge.dates).toEqual([]);

        const text = textOf(result);
        expect(text).toContain('Rating: none yet.');
        expect(text).toContain('Shelves: on no shelf.');
        expect(text).toContain('Leaderboard: none.');
        expect(text).toContain('Daily challenge: not in the 1 days of history');
        expect(text).toContain('Achievements: 0 (0 hidden). Items: 0.');
    });

    it('counts board entries, and says so, when the game is not in the leaderboard index', async () => {
        const { mcp } = await start(pulseRoutes({ '/leaderboards/games': { body: { games: [] } } }));
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        const data = result.structuredContent as PulseOut;
        expect(data.leaderboard.players).toBe(2);
        expect(data.leaderboard.playersSource).toBe('board_entries');
        expect(textOf(result)).toContain('Leaderboard: 2 entries on the all-time board.');
    });

    it('reports a top score without the mark as not verified, and a rating as the API gives it', async () => {
        const { mcp } = await start(
            pulseRoutes({
                '/games/lantern-drift': { body: rawDetail({ rating: 4.5 }) },
                [`/games/${GAME_ID}/leaderboard`]: { body: { entries: [{ rank: 1, score: 7, displayName: 'a', publicId: 'b' }] } }
            })
        );
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        const data = result.structuredContent as PulseOut;
        expect(data.rating).toBe(4.5);
        expect(data.leaderboard.top?.verified).toBe(false);
        expect(textOf(result)).toContain('Rating: 4.5, as the API reports it.');
        expect(textOf(result)).toContain('Top score 7 by a (public id b), not verified.');
    });

    it('says not in the first 120, not not listed, when the catalog has more games than it returned', async () => {
        const { mcp } = await start(
            pulseRoutes({
                ...catalog('trending', [OTHER_A, OTHER_B], 130),
                ...catalog('rated', [OTHER_A, OTHER_B])
            })
        );
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        const data = result.structuredContent as PulseOut;
        expect(data.orderings.trending).toEqual({ status: 'not_in_first_120', total: 130, scanned: 2 });
        expect(data.orderings.rated).toEqual({ status: 'not_listed', total: 2, scanned: 2 });
        expect(textOf(result)).toContain('not in the first 120 under trending (130 games)');
        expect(textOf(result)).toContain('not listed under rated (2 games)');
    });

    it('never makes more than 10 requests, and reuses the cache on a second call', async () => {
        const { mcp, calls } = await start(pulseRoutes());
        const first = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect((first.structuredContent as PulseOut).apiCalls).toBeLessThanOrEqual(10);
        expect(calls.length).toBeLessThanOrEqual(10);
        expect(new Set(calls).size).toBe(calls.length);

        await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(calls.length).toBeLessThanOrEqual(10);
    });

    it('gives the same helpful error as the other game tools for an unknown slug', async () => {
        const { mcp, calls } = await start({});
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'no-such-game' } });
        expect(result.isError).toBe(true);
        const game = await mcp.callTool({ name: 'spiced_get_game', arguments: { slug: 'no-such-game' } });
        expect(textOf(result)).toBe(textOf(game));
        expect(textOf(result)).toContain('spiced_search_games');
        expect(calls).toEqual(['/games/no-such-game', '/games/no-such-game']);
    });

    it('reports a malformed game document as unreadable', async () => {
        const { mcp } = await start({ '/games/lantern-drift': { body: ['not', 'a', 'game'] } });
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain('could not be read');
    });

    it('reports a response that is not JSON as unreadable', async () => {
        const { mcp } = await start(pulseRoutes({ '/daily-challenge/history': { text: '<html>oops</html>' } }));
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain('could not be read');
    });

    it('treats oddly shaped lists as empty rather than failing', async () => {
        const { mcp } = await start(
            pulseRoutes({
                '/catalog/shelves': { body: { shelves: 'none', hero: 7 } },
                '/leaderboards/games': { body: { games: null } },
                [`/games/${GAME_ID}/items`]: { body: { items: { lamp: 1 } } }
            })
        );
        const result = await mcp.callTool({ name: 'spiced_get_game_pulse', arguments: { slug: 'lantern-drift' } });
        expect(result.isError, textOf(result)).toBeFalsy();
        const data = result.structuredContent as PulseOut;
        expect(data.shelves).toEqual([]);
        expect(data.featuredInHero).toBe(false);
        expect(data.items.count).toBe(0);
        expect(data.leaderboard.playersSource).toBe('board_entries');
    });
});
