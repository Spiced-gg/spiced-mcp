import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { SpicedApiError, type SpicedClient } from '../client.js';
import { DEFAULT_PLAYER_LIST_LIMIT, type Player, playerSchema, trimPlayer, VERIFIED_NOTE } from '../shapes.js';
import { fail, listLimit, ok, playerAddressSchema, READ_ONLY_ANNOTATIONS, THIRD_PARTY_NOTE } from './common.js';

/** A public id goes in as one encoded segment; @slug keeps its literal @ and encodes the slug. */
export function playerPath(address: string): string {
    return address.startsWith('@')
        ? `/players/@${encodeURIComponent(address.slice(1))}`
        : `/players/${encodeURIComponent(address)}`;
}

/** A list heading that states the total and how many are shown when the list was cut. */
function heading(label: string, shown: number, total: number): string {
    return shown < total ? `${label} (showing ${shown} of ${total}):` : `${label}:`;
}

function summarize(player: Player): string {
    const slug = player.slug ? `, slug @${player.slug}` : '';
    const memberSince = player.memberSince ? `, member since ${player.memberSince}` : '';
    const lines = [`${player.displayName} (public id ${player.publicId}${slug})${memberSince}.`];

    const platformNames = player.platformAchievements.map(achievement => achievement.name);
    const hiddenPlatform = player.hiddenPlatformAchievements > 0 ? `, plus ${player.hiddenPlatformAchievements} hidden` : '';
    lines.push(
        platformNames.length === 0 && hiddenPlatform === ''
            ? 'Platform achievements: none earned.'
            : `Platform achievements: ${platformNames.join(', ') || 'none listed'}${hiddenPlatform}.`
    );

    if (player.gameAchievements.length > 0) {
        lines.push(heading('Game achievements', player.gameAchievements.length, player.gameAchievementsTotal));
        for (const entry of player.gameAchievements) {
            const hidden = entry.hiddenEarned > 0 ? `, ${entry.hiddenEarned} of them hidden` : '';
            lines.push(`- ${entry.game.title} (slug: ${entry.game.slug}): ${entry.earnedCount} of ${entry.total} earned${hidden}`);
        }
    }

    if (player.placements.length > 0) {
        lines.push(heading('Leaderboard placements', player.placements.length, player.placementsTotal));
        for (const placement of player.placements) {
            const verified = placement.verified ? ' (verified)' : '';
            lines.push(`- #${placement.rank} in ${placement.game.title} (slug: ${placement.game.slug}): ${placement.score}${verified}`);
        }
        if (player.placements.some(placement => placement.verified)) lines.push(VERIFIED_NOTE);
    } else {
        lines.push('No leaderboard placements.');
    }
    return lines.join('\n');
}

/** Player tools: one public player page, looked up by address. There is no way to list or search players. */
export function registerPlayerTools(server: McpServer, client: SpicedClient): void {
    server.registerTool(
        'spiced_get_player',
        {
            title: 'Get a spiced.gg player page',
            description:
                "Get one player's public standings and achievements on spiced.gg: display name, the month they joined, " +
                'platform achievements, achievement progress per game, and leaderboard placements. ' +
                'Dates are UTC calendar dates with no time of day. ' +
                "Report the results as standings and achievements, without describing the person's habits, schedule or preferences. " +
                'The address is the publicId on a leaderboard row (from spiced_get_leaderboard, spiced_list_leaderboard_games or ' +
                'spiced_get_daily_challenge_history), or @ followed by the slug in a profile link. ' +
                'This is a lookup only: there is no way to search for or list players. ' +
                `Placements and per-game achievement entries are capped at limit each (default ${DEFAULT_PLAYER_LIST_LIMIT}); ` +
                'placementsTotal and gameAchievementsTotal say how many the page has. ' +
                'Hidden achievements are counted, never named. Report only what the page states. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({ address: playerAddressSchema(), limit: listLimit(DEFAULT_PLAYER_LIST_LIMIT) }),
            outputSchema: playerSchema,
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ address, limit }) => {
            try {
                const player = trimPlayer(await client.get(playerPath(address)), limit);
                if (!player.publicId) throw new SpicedApiError('bad_response', 'The player page has no public id');
                return ok(summarize(player), player);
            } catch (error) {
                return fail(error, { kind: 'player', address });
            }
        }
    );
}
