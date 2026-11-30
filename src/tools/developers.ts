import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { SpicedClient } from '../client.js';
import { asRecord, cardLines, cardSchema, developerSchema, trimCards, trimDeveloper } from '../shapes.js';
import { fail, ok, READ_ONLY_ANNOTATIONS, slugSchema, THIRD_PARTY_NOTE } from './common.js';

/** Developer tools: a developer's public profile and the games they have published. */
export function registerDeveloperTools(server: McpServer, client: SpicedClient): void {
    server.registerTool(
        'spiced_get_developer',
        {
            title: 'Get a spiced.gg developer',
            description:
                'Get a spiced.gg developer by slug: their public profile and the games they have published. ' +
                'Developer slugs are in the developer.slug field of game results. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({
                slug: slugSchema('Developer slug, taken from developer.slug in spiced_search_games or spiced_get_game results')
            }),
            outputSchema: z.object({
                developer: developerSchema,
                games: z.array(cardSchema),
                count: z.number()
            }),
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const raw = asRecord(await client.get(`/developers/${encodeURIComponent(slug)}`));
                const developer = trimDeveloper(raw.developer);
                const games = trimCards(raw.games);
                const founding = developer.foundingDeveloper ? ', a founding developer' : '';
                const header = `${developer.name} (slug: ${developer.slug})${founding}, has ${games.length} published games:`;
                return ok([header, cardLines(games)].filter(Boolean).join('\n'), { developer, games, count: games.length });
            } catch (error) {
                return fail(error, { kind: 'developer', slug });
            }
        }
    );
}
