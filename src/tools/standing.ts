import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { QueryParams, SpicedClient } from '../client.js';
import {
    asArray,
    asNumber,
    asRecord,
    asString,
    gameRef,
    gameRefSchema,
    PERSON_DATE_NOTE,
    trimLeaderboardEntries,
    VERIFIED_DESCRIPTION,
    WEB_ORIGIN
} from '../shapes.js';
import { fail, GAME_SLUG_DESCRIPTION, ok, READ_ONLY_ANNOTATIONS, slugSchema, THIRD_PARTY_NOTE } from './common.js';
import { resolveGame } from './games.js';

/** The catalog returns at most this many games per ordering, with no paging. */
export const CATALOG_SCAN_LIMIT = 120;
/** The most API requests spiced_get_game_pulse may make in one call. */
export const PULSE_MAX_API_CALLS = 10;

const ORDERINGS = ['trending', 'rated', 'new'] as const;
type Ordering = (typeof ORDERINGS)[number];

const PUBLIC_ONLY_NOTE =
    'This is public standing only, the same facts anyone can see on spiced.gg. It is not the developer analytics: ' +
    'plays, players, revenue and other private numbers are on the developer dashboard.';

const ORDERINGS_NOTE =
    `Orderings are read from the first ${CATALOG_SCAN_LIMIT} games the catalog returns. ` +
    `When the catalog has more games than that, a game outside them reads as not in the first ${CATALOG_SCAN_LIMIT}.`;

export function developerDashboardUrl(slug: string): string {
    return `${WEB_ORIGIN}/developers/games/${encodeURIComponent(slug)}`;
}

/** Wraps a client so a tool can state how many requests it made. Cache hits are counted too. */
function countingGet(client: SpicedClient) {
    let calls = 0;
    return {
        get: (path: string, query?: QueryParams) => {
            calls += 1;
            return client.get(path, query);
        },
        count: () => calls
    };
}

const positionSchema = z.object({
    status: z
        .enum(['listed', 'not_listed', `not_in_first_${CATALOG_SCAN_LIMIT}`])
        .describe(
            `listed: the game is in the ordering at rank. not_listed: the catalog returned the whole ordering and the game is not in it. ` +
                `not_in_first_${CATALOG_SCAN_LIMIT}: the catalog has more games than it returned and the game is not among them.`
        ),
    rank: z.number().optional().describe('1-based position in the ordering, when listed'),
    total: z.number().describe('Number of games in the ordering, as the catalog reports it'),
    scanned: z.number().describe(`Number of games the catalog returned, at most ${CATALOG_SCAN_LIMIT}`)
});
type Position = z.infer<typeof positionSchema>;

function positionIn(doc: unknown, slug: string): Position {
    const raw = asRecord(doc);
    const slugs = asArray(raw.games).map(card => asString(asRecord(card).slug));
    const total = asNumber(raw.total, slugs.length);
    const index = slugs.indexOf(slug);
    if (index >= 0) return { status: 'listed', rank: index + 1, total, scanned: slugs.length };
    return {
        status: total > slugs.length ? `not_in_first_${CATALOG_SCAN_LIMIT}` : 'not_listed',
        total,
        scanned: slugs.length
    };
}

function describePosition(ordering: Ordering, position: Position): string {
    if (position.status === 'listed') return `${position.rank} of ${position.total} under ${ordering}`;
    if (position.status === 'not_listed') return `not listed under ${ordering} (${position.total} games)`;
    return `not in the first ${CATALOG_SCAN_LIMIT} under ${ordering} (${position.total} games)`;
}

function describeRating(rating: unknown): string {
    if (rating === null || rating === undefined) return 'none yet';
    if (typeof rating === 'number' || typeof rating === 'string') return `${rating}, as the API reports it`;
    return `${JSON.stringify(rating)}, as the API reports it`;
}

const pulseSchema = z.object({
    game: gameRefSchema,
    orderings: z.object({ trending: positionSchema, rated: positionSchema, new: positionSchema }),
    orderingsNote: z.string(),
    rating: z.unknown().describe('Rating as the API reports it; null when the game has no rating yet'),
    shelves: z
        .array(z.object({ id: z.string(), title: z.string() }))
        .describe('Front page shelves the game currently appears on'),
    featuredInHero: z.boolean().describe('True when the game is in the front page hero carousel'),
    leaderboard: z.object({
        hasLeaderboard: z.boolean(),
        players: z.number(),
        playersSource: z
            .enum(['leaderboard_index', 'board_entries'])
            .describe(
                'leaderboard_index: the player count the leaderboard index states for this game. ' +
                    'board_entries: the game is not in the index, so this is the number of entries its all-time board returned.'
            ),
        top: z
            .object({
                rank: z.number(),
                score: z.number(),
                displayName: z.string().describe('Chosen by the player'),
                publicId: z.string().describe("The player's public id. Pass it to spiced_get_player to see their public page."),
                verified: z.boolean().describe(VERIFIED_DESCRIPTION),
                submittedAt: z.string().optional().describe(`Day the score was submitted. ${PERSON_DATE_NOTE}`)
            })
            .optional()
            .describe('The first entry on the all-time board, when there is one')
    }),
    dailyChallenge: z.object({
        dates: z.array(z.string()).describe('Days, YYYY-MM-DD, on which this game was the daily challenge, newest first'),
        historyDays: z.number().describe('Number of days of history the API returned')
    }),
    achievements: z.object({
        total: z.number().describe('Listed plus hidden'),
        hidden: z.number()
    }),
    items: z.object({ count: z.number() }),
    apiCalls: z.number().describe(`API requests this call made, at most ${PULSE_MAX_API_CALLS}. Some may be answered from the short in-memory cache.`),
    developerDashboardUrl: z.string().describe("The developer's own numbers for this game, behind their login")
});
type Pulse = z.infer<typeof pulseSchema>;

/** Developer-facing tools that read only public data: a game's public standing and what its listing has. */
export function registerStandingTools(server: McpServer, client: SpicedClient): void {
    server.registerTool(
        'spiced_get_game_pulse',
        {
            title: 'Get the public standing of a spiced.gg game',
            description:
                'For a developer asking how their game is doing, as far as the public can see. By slug, reports the game\'s position ' +
                'under the trending, rated and new orderings, its rating, the front page shelves it is on, its leaderboard (players, top score ' +
                'and whether that score is verified), the days it was the daily challenge, and its achievement and item counts. ' +
                `${PUBLIC_ONLY_NOTE} Point the developer to ${WEB_ORIGIN}/developers/games/<slug> for their own numbers. ` +
                'Report these as facts, without judging them or comparing the game with other games or developers. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({ slug: slugSchema(GAME_SLUG_DESCRIPTION) }),
            outputSchema: pulseSchema,
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const api = countingGet(client);
                const { raw, id } = await resolveGame(api, slug);
                const gameId = encodeURIComponent(id);
                const [trending, rated, newest, shelvesDoc, board, index, history, achievementsDoc, itemsDoc] = await Promise.all([
                    ...ORDERINGS.map(sort => api.get('/catalog/games', { sort, limit: CATALOG_SCAN_LIMIT })),
                    api.get('/catalog/shelves'),
                    api.get(`/games/${gameId}/leaderboard`),
                    api.get('/leaderboards/games'),
                    api.get('/daily-challenge/history'),
                    api.get(`/games/${gameId}/achievements`),
                    api.get(`/games/${gameId}/items`)
                ]);

                const game = gameRef(raw);
                const isThisGame = (card: unknown) => asString(asRecord(card).slug) === game.slug;

                const shelvesRaw = asRecord(shelvesDoc);
                const shelves = asArray(shelvesRaw.shelves)
                    .map(asRecord)
                    .filter(shelf => asArray(shelf.items).some(isThisGame))
                    .map(shelf => ({ id: asString(shelf.id), title: asString(shelf.title) }));
                const featuredInHero = asArray(shelvesRaw.hero).some(isThisGame);

                const boardRaw = asRecord(board);
                const boardEntries = asArray(boardRaw.entries);
                const indexRow = asArray(asRecord(index).games)
                    .map(asRecord)
                    .find(row => isThisGame(row.game));
                const leaderboard: Pulse['leaderboard'] = indexRow
                    ? { hasLeaderboard: true, players: asNumber(indexRow.players), playersSource: 'leaderboard_index' }
                    : { hasLeaderboard: boardEntries.length > 0, players: boardEntries.length, playersSource: 'board_entries' };
                // trimLeaderboardEntries reduces submittedAt to a calendar date and drops anything else, avatars included.
                const first = trimLeaderboardEntries(boardEntries.slice(0, 1)).entries[0];
                if (first) leaderboard.top = first;

                const days = asArray(asRecord(history).days).map(asRecord);
                const dailyChallenge = {
                    dates: days.filter(day => isThisGame(day.game)).map(day => asString(day.day)),
                    historyDays: days.length
                };

                const achievementsRaw = asRecord(achievementsDoc);
                const hidden = asNumber(achievementsRaw.hiddenCount);
                const achievements = { total: asArray(achievementsRaw.achievements).length + hidden, hidden };
                const items = { count: asArray(asRecord(itemsDoc).items).length };

                const pulse: Pulse = {
                    game,
                    orderings: { trending: positionIn(trending, game.slug), rated: positionIn(rated, game.slug), new: positionIn(newest, game.slug) },
                    orderingsNote: ORDERINGS_NOTE,
                    rating: raw.rating ?? null,
                    shelves,
                    featuredInHero,
                    leaderboard,
                    dailyChallenge,
                    achievements,
                    items,
                    apiCalls: api.count(),
                    developerDashboardUrl: developerDashboardUrl(game.slug)
                };
                return ok(pulseText(pulse), pulse);
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );
}

function pulseText(pulse: Pulse): string {
    const { game, leaderboard, dailyChallenge } = pulse;
    const players =
        leaderboard.playersSource === 'leaderboard_index'
            ? `${leaderboard.players} players`
            : `${leaderboard.players} entries on the all-time board`;
    const top = leaderboard.top
        ? ` Top score ${leaderboard.top.score} by ${leaderboard.top.displayName} (public id ${leaderboard.top.publicId}), ` +
          `${leaderboard.top.verified ? 'verified' : 'not verified'}${leaderboard.top.submittedAt ? `, submitted ${leaderboard.top.submittedAt}` : ''}.`
        : '';
    return [
        `${game.title}: public standing only. This is what anyone can see on spiced.gg, not your analytics. ` +
            `Your own numbers: ${pulse.developerDashboardUrl}`,
        `Orderings: ${ORDERINGS.map(ordering => describePosition(ordering, pulse.orderings[ordering])).join('; ')}. ${pulse.orderingsNote}`,
        `Rating: ${describeRating(pulse.rating)}.`,
        `Shelves: ${pulse.shelves.length > 0 ? pulse.shelves.map(shelf => shelf.title).join(', ') : 'on no shelf'}. ` +
            `Front page hero: ${pulse.featuredInHero ? 'featured' : 'not featured'}.`,
        leaderboard.hasLeaderboard ? `Leaderboard: ${players}.${top}` : 'Leaderboard: none.',
        dailyChallenge.dates.length > 0
            ? `Daily challenge on ${dailyChallenge.dates.join(', ')} (in the ${dailyChallenge.historyDays} days of history the API returned).`
            : `Daily challenge: not in the ${dailyChallenge.historyDays} days of history the API returned.`,
        `Achievements: ${pulse.achievements.total} (${pulse.achievements.hidden} hidden). Items: ${pulse.items.count}.`,
        `API calls: ${pulse.apiCalls}.`
    ].join('\n');
}
