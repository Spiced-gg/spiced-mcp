import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveApiOrigin, SpicedClient } from '../src/client.js';
import { connectWith, type Harness, textOf } from './helpers.js';

/**
 * Opt-in smoke test against the real API: SPICED_LIVE=1 npm run test:live
 * Read-only GETs, one call per tool, about nine requests in total.
 */
const live = process.env.SPICED_LIVE === '1';

describe.skipIf(!live)('live API smoke test', () => {
    let harness: Harness;
    let requests = 0;
    let gameSlug = '';
    let developerSlug = '';

    beforeAll(async () => {
        const counting: typeof fetch = (input, init) => {
            requests += 1;
            return fetch(input, init);
        };
        harness = await connectWith(new SpicedClient({ origin: resolveApiOrigin(), fetch: counting }));
    });

    afterAll(async () => {
        await harness?.close();
        expect(requests).toBeLessThanOrEqual(12);
    });

    async function call(name: string, args: Record<string, unknown> = {}) {
        const result = await harness.mcp.callTool({ name, arguments: args });
        expect(result.isError, `${name}: ${textOf(result)}`).toBeFalsy();
        expect(textOf(result).length, name).toBeGreaterThan(0);
        return result.structuredContent as Record<string, unknown>;
    }

    it('spiced_search_games', async () => {
        const data = await call('spiced_search_games', { limit: 5 });
        const games = data.games as { slug: string; storeUrl: string; preRelease: boolean; developer: { slug: string } }[];
        expect(games.length).toBeGreaterThan(0);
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

    it('spiced_get_platform_stats', async () => {
        const data = await call('spiced_get_platform_stats');
        expect(data.games).toBeGreaterThan(0);
        expect(typeof data.asOf).toBe('string');
    });
});
