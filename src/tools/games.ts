import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { SpicedApiError, type SpicedClient } from '../client.js';
import {
    achievementSchema,
    asNumber,
    asRecord,
    asString,
    describePhoneSupport,
    describePrice,
    gameDetailSchema,
    gameRef,
    gameRefSchema,
    itemSchema,
    leaderboardEntrySchema,
    trimAchievements,
    trimGameDetail,
    trimItems,
    trimLeaderboardEntries,
    VERIFIED_NOTE
} from '../shapes.js';
import { fail, GAME_SLUG_DESCRIPTION, ok, READ_ONLY_ANNOTATIONS, slugSchema, THIRD_PARTY_NOTE } from './common.js';

const slugInput = z.object({ slug: slugSchema(GAME_SLUG_DESCRIPTION) });

function gamePath(slug: string): string {
    return `/games/${encodeURIComponent(slug)}`;
}

/**
 * The leaderboard, achievement and item endpoints are keyed by game id, not
 * slug. This fetches the game by slug (served from the cache when the game
 * was looked at recently) and returns its raw document and id.
 */
export async function resolveGame(client: Pick<SpicedClient, 'get'>, slug: string): Promise<{ raw: Record<string, unknown>; id: string }> {
    const raw = asRecord(await client.get(gamePath(slug)));
    const id = asString(raw.id);
    if (!id) throw new SpicedApiError('bad_response', 'The game document has no id');
    return { raw, id };
}

/** Per-game tools: detail, leaderboard, achievements and in-game items. */
export function registerGameTools(server: McpServer, client: SpicedClient): void {
    server.registerTool(
        'spiced_get_game',
        {
            title: 'Get a spiced.gg game',
            description:
                'Get full detail for one spiced.gg game by slug: descriptions, engine, content rating, languages, price, screenshots, ' +
                'plus the store URL and, for released games, the play URL. ' +
                THIRD_PARTY_NOTE,
            inputSchema: slugInput,
            outputSchema: gameDetailSchema,
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const game = trimGameDetail(await client.get(gamePath(slug)));
                const lines = [
                    `${game.title} by ${game.developer.name || 'an unnamed developer'}${game.preRelease ? ' (coming soon)' : ''}`,
                    game.shortDescription,
                    `Categories: ${game.categories.join(', ') || 'none'}`,
                    `Engine: ${game.engine ?? 'not stated'}. Content rating: ${game.contentRating ?? 'not stated'}. Price: ${describePrice(game.price)}.`,
                    `Languages: ${game.languages.join(', ') || 'not stated'}`,
                    `Phones and tablets: ${describePhoneSupport(game)}`,
                    `Store page: ${game.storeUrl}`,
                    game.playUrl ? `Play: ${game.playUrl}` : undefined
                ];
                return ok(lines.filter(Boolean).join('\n'), game);
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );

    server.registerTool(
        'spiced_get_leaderboard',
        {
            title: 'Get a spiced.gg leaderboard',
            description:
                'Get the public leaderboard for one spiced.gg game by slug. period all (the default) is the all-time board; ' +
                'period daily is the scores posted today (UTC), which is empty for most games on most days. ' +
                "Ranks change as people play. Each entry carries the player's publicId; pass it to spiced_get_player to see their public page. " +
                'Report entries as ranks and scores, not as a description of the players. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({
                slug: slugSchema(GAME_SLUG_DESCRIPTION),
                period: z.enum(['all', 'daily']).default('all').describe('all for the all-time board, daily for scores posted today')
            }),
            outputSchema: z.object({
                game: gameRefSchema,
                period: z.enum(['all', 'daily']),
                entries: z.array(leaderboardEntrySchema),
                count: z.number(),
                truncated: z.boolean().describe('True when the board had more entries than were returned')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug, period }) => {
            try {
                const { raw, id } = await resolveGame(client, slug);
                const board = asRecord(await client.get(`/games/${encodeURIComponent(id)}/leaderboard`));
                // One document carries both boards: `entries` is all-time, `today` holds the day's scores.
                const { entries, truncated } = trimLeaderboardEntries(period === 'daily' ? board.today : board.entries);
                const game = gameRef(raw);
                const label = period === 'daily' ? "today's" : 'all-time';
                const text =
                    entries.length === 0
                        ? period === 'daily'
                          ? `${game.title} has no leaderboard scores today.`
                          : `${game.title} has no leaderboard entries yet.`
                        : [
                              `${game.title}, ${label} leaderboard (${entries.length} entries):`,
                              ...entries.map(
                                  entry =>
                                      `${entry.rank}. ${entry.displayName}: ${entry.score}${entry.verified ? ' (verified)' : ''}, public id ${entry.publicId}`
                              ),
                              ...(entries.some(entry => entry.verified) ? [VERIFIED_NOTE] : [])
                          ].join('\n');
                return ok(text, { game, period, entries, count: entries.length, truncated });
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );

    server.registerTool(
        'spiced_get_game_achievements',
        {
            title: 'Get spiced.gg game achievements',
            description:
                'List the achievements one spiced.gg game defines, by slug. Hidden achievements are not listed; hiddenCount says how many there are. ' +
                THIRD_PARTY_NOTE,
            inputSchema: slugInput,
            outputSchema: z.object({
                game: gameRefSchema,
                achievements: z.array(achievementSchema),
                count: z.number(),
                hiddenCount: z.number().describe('Achievements the developer keeps secret until earned')
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const { raw, id } = await resolveGame(client, slug);
                const doc = asRecord(await client.get(`/games/${encodeURIComponent(id)}/achievements`));
                const achievements = trimAchievements(doc.achievements);
                const hiddenCount = asNumber(doc.hiddenCount);
                const game = gameRef(raw);
                const text =
                    achievements.length === 0 && hiddenCount === 0
                        ? `${game.title} has no achievements.`
                        : [
                              `${game.title}: ${achievements.length} listed achievements, ${hiddenCount} hidden.`,
                              ...achievements.map(achievement => `- ${achievement.name}: ${achievement.description}`)
                          ].join('\n');
                return ok(text, { game, achievements, count: achievements.length, hiddenCount });
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );

    server.registerTool(
        'spiced_get_game_items',
        {
            title: 'Get spiced.gg game items',
            description:
                'List the in-game items one spiced.gg game offers, by slug. Many games have none. Items are returned as the API reports them. ' +
                THIRD_PARTY_NOTE,
            inputSchema: slugInput,
            outputSchema: z.object({
                game: gameRefSchema,
                items: z.array(itemSchema),
                count: z.number()
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const { raw, id } = await resolveGame(client, slug);
                const doc = asRecord(await client.get(`/games/${encodeURIComponent(id)}/items`));
                const items = trimItems(doc.items);
                const game = gameRef(raw);
                const text =
                    items.length === 0
                        ? `${game.title} has no in-game items.`
                        : `${game.title} has ${items.length} in-game items. See the structured result for details.`;
                return ok(text, { game, items, count: items.length });
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );
}
