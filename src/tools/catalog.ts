import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { SpicedClient } from '../client.js';
import {
    asNumber,
    asRecord,
    asString,
    cardLine,
    cardLines,
    cardSchema,
    challengeDaySchema,
    leaderboardGameSchema,
    trimCard,
    trimCards,
    trimChallengeDays,
    trimLeaderboardGames
} from '../shapes.js';
import { CATEGORIES, fail, ok, READ_ONLY_ANNOTATIONS, SORTS, THIRD_PARTY_NOTE } from './common.js';

/** The lists below come back whole from the API; this caps what is returned, and the output says how many exist. */
const listLimit = (defaultValue: number) =>
    z.number().int().min(1).max(100).default(defaultValue).describe('Maximum number of entries to return, 1 to 100');

/** Catalog-wide tools: search, curated shelves, leaderboards, the daily challenge and platform totals. */
export function registerCatalogTools(server: McpServer, client: SpicedClient): void {
    server.registerTool(
        'spiced_search_games',
        {
            title: 'Search spiced.gg games',
            description:
                'Search or browse the public spiced.gg game catalog. All arguments are optional: with none it lists the newest games. ' +
                'Returns trimmed game cards with a slug for the other spiced_ tools and a store URL to link to. ' +
                'There is no paging; if total is larger than returned, raise limit (up to 120) or narrow the search. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({
                q: z.string().max(200).optional().describe('Free text matched against game titles and developer names'),
                category: z.string().max(40).optional().describe(`One of: ${CATEGORIES.join(', ')}`),
                sort: z.enum(SORTS).default('new').describe('Result order'),
                limit: z.number().int().min(1).max(120).default(20).describe('Maximum number of games to return')
            }),
            outputSchema: z.object({
                games: z.array(cardSchema),
                returned: z.number(),
                total: z.number().describe('Number of games that match, which can exceed returned'),
                sort: z.string().describe('Order the API applied')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ q, category, sort, limit }) => {
            try {
                const raw = asRecord(
                    await client.get('/catalog/games', {
                        sort,
                        category: category?.trim().toLowerCase(),
                        q: q?.trim(),
                        limit
                    })
                );
                const games = trimCards(raw.games);
                const total = asNumber(raw.total, games.length);
                const appliedSort = asString(raw.sort, sort);
                const header =
                    games.length === 0
                        ? 'No games matched. Try a shorter query or drop the category.'
                        : `${games.length} of ${total} matching games, sorted by ${appliedSort}:`;
                return ok([header, cardLines(games)].filter(Boolean).join('\n'), {
                    games,
                    returned: games.length,
                    total,
                    sort: appliedSort
                });
            } catch (error) {
                return fail(error, { kind: 'search' });
            }
        }
    );

    server.registerTool(
        'spiced_list_shelves',
        {
            title: 'List spiced.gg shelves',
            description:
                'List the curated shelves from the spiced.gg front page, such as new releases and coming soon, with the games on each. ' +
                'Games marked preRelease are announced but not playable yet. ' +
                THIRD_PARTY_NOTE,
            outputSchema: z.object({
                shelves: z.array(
                    z.object({
                        id: z.string(),
                        title: z.string(),
                        subtitle: z.string().optional(),
                        containsPaidPlacement: z.boolean(),
                        items: z.array(cardSchema)
                    })
                )
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async () => {
            try {
                const raw = asRecord(await client.get('/catalog/shelves'));
                const list = Array.isArray(raw.shelves) ? raw.shelves : [];
                const shelves = list.map(entry => {
                    const shelf = asRecord(entry);
                    return {
                        id: asString(shelf.id),
                        title: asString(shelf.title),
                        ...(typeof shelf.subtitle === 'string' ? { subtitle: shelf.subtitle } : {}),
                        containsPaidPlacement: shelf.containsPaidPlacement === true,
                        items: trimCards(shelf.items)
                    };
                });
                const text =
                    shelves.length === 0
                        ? 'There are no shelves right now.'
                        : shelves
                              .map(shelf => `${shelf.title} (id: ${shelf.id}, ${shelf.items.length} games)\n${cardLines(shelf.items)}`)
                              .join('\n\n');
                return ok(text, { shelves });
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );

    server.registerTool(
        'spiced_get_daily_challenge',
        {
            title: 'Get the spiced.gg daily challenge',
            description:
                "Get today's daily challenge on spiced.gg: the featured game, the day it applies to and when it ends (UTC). " +
                'For the scores posted today, call spiced_get_leaderboard with period daily. ' +
                THIRD_PARTY_NOTE,
            outputSchema: z.object({
                day: z.string().describe('Challenge day, YYYY-MM-DD'),
                endsAt: z.string().describe('ISO 8601 time the challenge ends'),
                game: cardSchema
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async () => {
            try {
                const raw = asRecord(await client.get('/daily-challenge'));
                const game = trimCard(raw.game);
                const day = asString(raw.day);
                const endsAt = asString(raw.endsAt);
                return ok(`Daily challenge for ${day} (ends ${endsAt}):\n${cardLine(game)}`, { day, endsAt, game });
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );

    server.registerTool(
        'spiced_list_leaderboard_games',
        {
            title: 'List spiced.gg games with leaderboards',
            description:
                'List every spiced.gg game that has a leaderboard, with how many players have a score and the current first place. ' +
                "First place carries the player's publicId for spiced_get_player. For a full board, call spiced_get_leaderboard with the slug. " +
                'Ranks change as people play. Report first place as a standing, not as a description of the player. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({ limit: listLimit(25) }),
            outputSchema: z.object({
                games: z.array(leaderboardGameSchema),
                returned: z.number(),
                total: z.number().describe('Number of games with a leaderboard, which can exceed returned')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ limit }) => {
            try {
                const all = trimLeaderboardGames(asRecord(await client.get('/leaderboards/games')).games);
                const games = all.slice(0, limit);
                const text =
                    games.length === 0
                        ? 'No spiced.gg games have a leaderboard yet.'
                        : [
                              `${games.length} of ${all.length} games with a leaderboard:`,
                              ...games.map(({ game, players, top }) => {
                                  const leader = top ? `, first place ${top.displayName} with ${top.score} (public id ${top.publicId})` : '';
                                  return `- ${game.title} (slug: ${game.slug}): ${players} players${leader}`;
                              })
                          ].join('\n');
                return ok(text, { games, returned: games.length, total: all.length });
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );

    server.registerTool(
        'spiced_get_daily_challenge_history',
        {
            title: 'Get spiced.gg daily challenge history',
            description:
                'List recent spiced.gg daily challenges by day, newest first, with the game for each day, how many people played, ' +
                "and the winner when there was one. Winners carry a publicId for spiced_get_player. For today's challenge, use spiced_get_daily_challenge. " +
                "Report a winner as that day's result, not as a description of the player. " +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({ limit: listLimit(30) }),
            outputSchema: z.object({
                days: z.array(challengeDaySchema),
                returned: z.number(),
                total: z.number().describe('Number of days the API returned, which can exceed returned')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ limit }) => {
            try {
                const all = trimChallengeDays(asRecord(await client.get('/daily-challenge/history')).days);
                const days = all.slice(0, limit);
                const text =
                    days.length === 0
                        ? 'There is no daily challenge history yet.'
                        : [
                              `${days.length} of ${all.length} daily challenges:`,
                              ...days.map(({ day, game, players, winner }) => {
                                  const result = winner
                                      ? `won by ${winner.displayName} with ${winner.score} (public id ${winner.publicId})`
                                      : 'no winner';
                                  return `- ${day}: ${game.title} (slug: ${game.slug}), ${players} players, ${result}`;
                              })
                          ].join('\n');
                return ok(text, { days, returned: days.length, total: all.length });
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );

    server.registerTool(
        'spiced_get_platform_stats',
        {
            title: 'Get spiced.gg platform stats',
            description: 'Get the public spiced.gg totals: number of games, number of players, and when those counts were taken.',
            outputSchema: z.object({
                games: z.number(),
                players: z.number(),
                asOf: z.string().describe('ISO 8601 time the counts were taken')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async () => {
            try {
                const raw = asRecord(await client.get('/stats/platform'));
                const stats = { games: asNumber(raw.games), players: asNumber(raw.players), asOf: asString(raw.asOf) };
                return ok(`spiced.gg has ${stats.games} games and ${stats.players} players (as of ${stats.asOf}).`, stats);
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );
}
