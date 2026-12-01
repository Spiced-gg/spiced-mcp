import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { SpicedApiError, type SpicedClient } from '../client.js';
import {
    asRecord,
    cardLines,
    cardSchema,
    developerSchema,
    foundingProgramSchema,
    trimCards,
    trimDeveloper,
    trimFoundingProgram
} from '../shapes.js';
import { fail, ok, READ_ONLY_ANNOTATIONS, slugSchema, THIRD_PARTY_NOTE } from './common.js';

/** Developer tools: a developer's public profile and games, and the founding developer program. */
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

    server.registerTool(
        'spiced_get_founding_developers',
        {
            title: 'Get the spiced.gg founding developer program',
            description:
                'Get the spiced.gg founding developer program as of this call: whether it is open, how many seats are claimed out of the limit, ' +
                'and the roster of founding developers with their slug and the date they joined. The numbers can change at any time, ' +
                "and the roster may not list every claimed seat. Pass a roster slug to spiced_get_developer for that developer's games. " +
                THIRD_PARTY_NOTE,
            outputSchema: foundingProgramSchema,
            annotations: READ_ONLY_ANNOTATIONS
        },
        async () => {
            try {
                const raw = asRecord(await client.get('/founding'));
                if (typeof raw.open !== 'boolean') throw new SpicedApiError('bad_response', 'The founding program document has no open flag');
                const program = trimFoundingProgram(raw);
                const status = program.open ? 'open' : 'closed';
                const lines = [
                    `As of this call, the spiced.gg founding developer program is ${status}, with ${program.claimed} of ${program.limit} seats claimed.`,
                    program.rosterCount === 0
                        ? 'The roster lists no developers.'
                        : `The roster lists ${program.rosterCount} developers (it may not list every claimed seat):`,
                    ...program.roster.map(
                        developer =>
                            `- ${developer.name} (slug: ${developer.slug})${developer.foundedAt ? `, joined ${developer.foundedAt}` : ''}, ${developer.publishedGames} published games`
                    )
                ];
                return ok(lines.join('\n'), program);
            } catch (error) {
                return fail(error, { kind: 'general' });
            }
        }
    );
}
