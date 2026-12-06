import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveApiOrigin, SpicedClient } from '../src/client.js';
import { connectWith, type Harness, textOf } from './helpers.js';

/**
 * Opt-in smoke test against the real API: SPICED_LIVE=1 npm run test:live
 * Read-only GETs, one call per tool. The game tools run last so they reuse cached documents.
 */
const live = process.env.SPICED_LIVE === '1';

describe.skipIf(!live)('live API smoke test', () => {
    let harness: Harness;
    let requests = 0;
    let gameSlug = '';
    let developerSlug = '';
    let playerAddress = '';
    let descriptions: string[] = [];

    beforeAll(async () => {
        const counting: typeof fetch = (input, init) => {
            requests += 1;
            return fetch(input, init);
        };
        harness = await connectWith(new SpicedClient({ origin: resolveApiOrigin(), fetch: counting }));
    });

    afterAll(async () => {
        await harness?.close();
        expect(requests).toBeLessThanOrEqual(19);
    });

    async function call(name: string, args: Record<string, unknown> = {}) {
        const result = await harness.mcp.callTool({ name, arguments: args });
        expect(result.isError, `${name}: ${textOf(result)}`).toBeFalsy();
        expect(textOf(result).length, name).toBeGreaterThan(0);
        return result.structuredContent as Record<string, unknown>;
    }

    it('spiced_search_games', async () => {
        const data = await call('spiced_search_games', { sort: 'new', limit: 5 });
        const games = data.games as { slug: string; storeUrl: string; preRelease: boolean; launchedOn?: string; developer: { slug: string } }[];
        expect(games.length).toBeGreaterThan(0);
        expect(games[0]!.launchedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(data.total).toBeGreaterThanOrEqual(games.length);
        const pick = games.find(game => game.developer.slug && !game.preRelease) ?? games[0];
        expect(pick).toBeDefined();
        gameSlug = pick!.slug;
        developerSlug = pick!.developer.slug;
        expect(pick!.storeUrl).toBe(`https://spiced.gg/games/${gameSlug}`);
    });

    it('spiced_list_shelves', async () => {
        const data = await call('spiced_list_shelves');
        expect((data.shelves as unknown[]).length).toBeGreaterThan(0);
    });

    it('spiced_get_game', async () => {
        const data = await call('spiced_get_game', { slug: gameSlug });
        expect(data.slug).toBe(gameSlug);
        expect(typeof data.title).toBe('string');
        expect(Array.isArray(data.languages)).toBe(true);
        descriptions = [data.shortDescription, data.fullDescription].filter((text): text is string => typeof text === 'string' && text.length > 0);
    });

    it('spiced_get_leaderboard', async () => {
        const data = await call('spiced_get_leaderboard', { slug: gameSlug });
        expect(Array.isArray(data.entries)).toBe(true);
        expect(data.period).toBe('all');
    });

    it('spiced_get_game_achievements', async () => {
        const data = await call('spiced_get_game_achievements', { slug: gameSlug });
        expect(Array.isArray(data.achievements)).toBe(true);
        expect(typeof data.hiddenCount).toBe('number');
    });

    it('spiced_get_game_items', async () => {
        const data = await call('spiced_get_game_items', { slug: gameSlug });
        expect(Array.isArray(data.items)).toBe(true);
    });

    it('spiced_get_developer', async () => {
        const data = await call('spiced_get_developer', { slug: developerSlug });
        expect((data.developer as { slug: string }).slug).toBe(developerSlug);
        expect((data.games as unknown[]).length).toBeGreaterThan(0);
    });

    it('spiced_get_daily_challenge', async () => {
        const data = await call('spiced_get_daily_challenge');
        expect(data.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(typeof (data.game as { slug: string }).slug).toBe('string');
    });

    it('spiced_list_leaderboard_games', async () => {
        const data = await call('spiced_list_leaderboard_games', { limit: 10 });
        const games = data.games as { game: { storeUrl: string }; top?: { publicId: string } }[];
        expect(games.length).toBeGreaterThan(0);
        expect(data.total).toBeGreaterThanOrEqual(games.length);
        expect(games[0]!.game.storeUrl).toMatch(/^https:\/\/spiced\.gg\/games\//);
        playerAddress = games.find(entry => entry.top?.publicId)?.top?.publicId ?? '';
        expect(playerAddress).not.toBe('');
    });

    it('spiced_get_player', async () => {
        const data = await call('spiced_get_player', { address: playerAddress });
        expect(data.publicId).toBe(playerAddress);
        expect(Array.isArray(data.placements)).toBe(true);
        expect(data).not.toHaveProperty('recentlyPlayed');
        expect(JSON.stringify(data)).not.toContain('avatars/');
    });

    it('spiced_get_daily_challenge_history', async () => {
        const data = await call('spiced_get_daily_challenge_history', { limit: 5 });
        const days = data.days as { day: string }[];
        expect(days.length).toBeGreaterThan(0);
        expect(days[0]!.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('spiced_get_founding_developers', async () => {
        const data = await call('spiced_get_founding_developers');
        expect(typeof data.open).toBe('boolean');
        expect(data.limit).toBeGreaterThan(0);
        expect(data.rosterCount).toBe((data.roster as unknown[]).length);
        expect(JSON.stringify(data)).not.toContain('avatars/');
    });

    it('spiced_get_platform_stats', async () => {
        const data = await call('spiced_get_platform_stats');
        expect(data.games).toBeGreaterThan(0);
        expect(typeof data.asOf).toBe('string');
    });

    it('spiced_get_game_pulse', async () => {
        const data = await call('spiced_get_game_pulse', { slug: gameSlug });
        expect((data.game as { slug: string }).slug).toBe(gameSlug);
        expect(data.apiCalls).toBeLessThanOrEqual(10);
        const orderings = data.orderings as Record<string, { status: string; total: number }>;
        for (const sort of ['trending', 'rated', 'new']) expect(orderings[sort]!.total).toBeGreaterThan(0);
        expect(data.developerDashboardUrl).toBe(`https://spiced.gg/developers/games/${gameSlug}`);
        expect(JSON.stringify(data)).not.toContain('avatars/');
    });

    it('spiced_review_listing', async () => {
        const data = await call('spiced_review_listing', { slug: gameSlug });
        expect(Array.isArray(data.present)).toBe(true);
        expect(Array.isArray(data.notSet)).toBe(true);
        expect(typeof (data.fullDescription as { length: number }).length).toBe('number');
        const everything = JSON.stringify(data);
        for (const text of descriptions) expect(everything).not.toContain(text.slice(0, 40));
        expect(data.editUrl).toBe(`https://spiced.gg/developers/games/${gameSlug}/edit`);
    });
});
