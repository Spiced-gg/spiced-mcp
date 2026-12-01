import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { QueryParams, SpicedClient } from '../client.js';
import {
    asArray,
    asNumber,
    asRecord,
    asString,
    describePhoneSupport,
    describePrice,
    gameRef,
    gameRefSchema,
    PERSON_DATE_NOTE,
    priceSchema,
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

function stringList(value: unknown): string[] {
    return asArray(value).filter((item): item is string => typeof item === 'string');
}

/** Length in characters, counting each Unicode code point once. */
function characterCount(text: string): number {
    return [...text].length;
}

const textFieldSchema = z.object({
    present: z.boolean().describe('True when the listing has non-blank text here'),
    length: z.number().describe('Length in characters (Unicode code points); 0 when not set')
});

/** The public reference for platform.json, the optional manifest at the root of a build. */
export const MANIFEST_REFERENCE_URL =
    'https://github.com/Spiced-gg/spiced-skills/blob/main/skills/spiced-gg/references/remote-config-and-manifest.md';

/**
 * Where the developer sets a field. Only what the public Spiced docs (spiced-skills, mobile.md and
 * remote-config-and-manifest.md) state: a field they do not place gets no setIn.
 */
const SET_IN = ['listing', 'platform.json'] as const;
type SetIn = (typeof SET_IN)[number];

const listingFieldSchema = z.object({
    field: z.string().describe('The field, as named in present and notSet'),
    set: z.boolean().describe('True when the field has a value'),
    summary: z.string().describe('The same line that appears in present or notSet'),
    setIn: z
        .enum(SET_IN)
        .optional()
        .describe("Where the developer sets it, as the public Spiced docs state: 'listing' or 'platform.json' (the build's manifest). Absent when the public docs do not say."),
    whenNotSet: z.string().optional().describe('What leaving it unset means, as the public Spiced docs state. Absent when the docs do not say.'),
    note: z.string().optional().describe('A fact about the field from the public Spiced docs'),
    changeAt: z.array(z.string()).optional().describe('Links for changing it. Absent when where it is set is not in the public docs.')
});
type ListingField = z.infer<typeof listingFieldSchema>;

const listingSchema = z.object({
    game: gameRefSchema,
    preRelease: z.boolean().describe('True when the game is announced but cannot be played yet'),
    shortDescription: textFieldSchema.describe('Whether the short description is set, and its length. The text itself is never returned.'),
    fullDescription: textFieldSchema.describe('Whether the full description is set, and its length. The text itself is never returned.'),
    screenshots: z.object({ count: z.number() }),
    thumbnail: z.object({ present: z.boolean() }),
    languages: z.array(z.string()),
    contentRating: z.string().optional(),
    categories: z.array(z.string()),
    subcategories: z.array(z.string()),
    engine: z.string().optional(),
    orientation: z.string().optional(),
    mobileFriendly: z
        .boolean()
        .describe('True when the developer has marked the game as playable on phones and tablets. False means not marked, which says nothing about whether it works there.'),
    hasDemo: z.boolean(),
    price: priceSchema,
    minWidth: z.number().optional().describe("Minimum width declared in the build's platform.json, as the API reports it. A display hint that nothing enforces."),
    minHeight: z.number().optional().describe("Minimum height declared in the build's platform.json, as the API reports it. A display hint that nothing enforces."),
    openPlay: z.boolean().optional().describe('The openPlay flag as the API reports it; absent when the API does not send it'),
    acceptsCashDonations: z.boolean().optional().describe('Absent when the API does not send it'),
    aiDisclosure: z.array(z.string()).describe('Parts of the game the developer disclosed as AI-generated'),
    present: z.array(z.string()).describe('Listing fields that have a value'),
    notSet: z.array(z.string()).describe('Listing fields with no value'),
    fields: z.array(listingFieldSchema).describe('Every field in present and notSet, with where it is set and what unset means when the public docs say'),
    editUrl: z.string().describe('Where the developer changes the listing'),
    buildsUrl: z.string().describe('Where the developer manages builds'),
    manifestReferenceUrl: z.string().describe("The public reference for platform.json, the build's optional manifest")
});
type Listing = z.infer<typeof listingSchema>;

function textField(value: unknown): Listing['shortDescription'] {
    return typeof value === 'string' && value.trim() ? { present: true, length: characterCount(value) } : { present: false, length: 0 };
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/**
 * Reads only the public listing fields, then sorts each into present or not set, with where it is set
 * when the public docs say. Description text never leaves this function.
 */
function reviewListing(raw: Record<string, unknown>): Listing {
    const game = gameRef(raw);
    const slug = encodeURIComponent(game.slug);
    const price = { ...asRecord(raw.price), type: asString(asRecord(raw.price).type, 'unknown') };
    const listing: Listing = {
        game,
        preRelease: raw.preRelease === true,
        shortDescription: textField(raw.shortDescription),
        fullDescription: textField(raw.fullDescription),
        screenshots: { count: stringList(raw.screenshots).length },
        thumbnail: { present: asString(asRecord(raw.thumbnail).url).trim() !== '' },
        languages: stringList(raw.languages),
        categories: stringList(raw.categories),
        subcategories: stringList(raw.subcategories),
        mobileFriendly: raw.mobileFriendly === true,
        hasDemo: raw.hasDemo === true,
        price,
        aiDisclosure: stringList(asRecord(raw.badges).aiDisclosure),
        present: [],
        notSet: [],
        fields: [],
        editUrl: `${WEB_ORIGIN}/developers/games/${slug}/edit`,
        buildsUrl: `${WEB_ORIGIN}/developers/games/${slug}/builds`,
        manifestReferenceUrl: MANIFEST_REFERENCE_URL
    };
    const nonBlank = (field: unknown) => (typeof field === 'string' && field.trim() ? field : undefined);
    const contentRating = nonBlank(raw.contentRating);
    const engine = nonBlank(raw.engine);
    const orientation = nonBlank(raw.orientation);
    if (contentRating) listing.contentRating = contentRating;
    if (engine) listing.engine = engine;
    if (orientation) listing.orientation = orientation;
    if (typeof raw.minWidth === 'number' && Number.isFinite(raw.minWidth)) listing.minWidth = raw.minWidth;
    if (typeof raw.minHeight === 'number' && Number.isFinite(raw.minHeight)) listing.minHeight = raw.minHeight;
    if (typeof raw.openPlay === 'boolean') listing.openPlay = raw.openPlay;
    if (typeof raw.acceptsCashDonations === 'boolean') listing.acceptsCashDonations = raw.acceptsCashDonations;

    const changeAt: Record<SetIn, string[]> = {
        listing: [listing.editUrl],
        'platform.json': [listing.buildsUrl, listing.manifestReferenceUrl]
    };
    type Extra = { setIn?: SetIn; whenNotSet?: string; note?: string };
    const sort = (field: string, isSet: boolean, setLabel: string, unsetLabel: string, extra: Extra = {}) => {
        const summary = isSet ? setLabel : unsetLabel;
        (isSet ? listing.present : listing.notSet).push(summary);
        const item: ListingField = { field, set: isSet, summary };
        if (extra.setIn) {
            item.setIn = extra.setIn;
            item.changeAt = changeAt[extra.setIn];
        }
        if (extra.whenNotSet && !isSet) item.whenNotSet = extra.whenNotSet;
        if (extra.note) item.note = extra.note;
        listing.fields.push(item);
    };
    const list = (values: string[]) => values.join(', ');

    sort('Release status', true, `Release status: ${listing.preRelease ? 'coming soon' : 'released'}`, '');
    sort('Short description', listing.shortDescription.present, `Short description (${listing.shortDescription.length} characters)`, 'Short description');
    sort('Full description', listing.fullDescription.present, `Full description (${listing.fullDescription.length} characters)`, 'Full description');
    sort('Screenshots', listing.screenshots.count > 0, `Screenshots (${listing.screenshots.count})`, 'Screenshots (0)');
    sort('Thumbnail', listing.thumbnail.present, 'Thumbnail', 'Thumbnail');
    sort('Languages', listing.languages.length > 0, `Languages: ${list(listing.languages)}`, 'Languages');
    sort('Content rating', Boolean(contentRating), `Content rating: ${contentRating}`, 'Content rating');
    sort('Categories', listing.categories.length > 0, `Categories: ${list(listing.categories)}`, 'Categories');
    sort('Subcategories', listing.subcategories.length > 0, `Subcategories: ${list(listing.subcategories)}`, 'Subcategories');
    sort('Engine', Boolean(engine), `Engine: ${engine}`, 'Engine');
    sort('Orientation', Boolean(orientation), `Orientation: ${orientation}`, 'Orientation', {
        setIn: 'listing',
        whenNotSet: 'the game follows the device'
    });
    const phone = `Phone-friendly mark: ${describePhoneSupport(listing)}`;
    sort('Phone-friendly mark', listing.mobileFriendly, phone, phone, { setIn: 'listing' });
    sort('Demo', listing.hasDemo, 'Demo', 'Demo');
    sort('Price', price.type !== 'unknown', `Price: ${describePrice(price)}`, 'Price');
    sort(
        'Minimum size',
        listing.minWidth !== undefined || listing.minHeight !== undefined,
        `Minimum size: width ${listing.minWidth ?? 'not set'}, height ${listing.minHeight ?? 'not set'}`,
        'Minimum size',
        { setIn: 'platform.json', note: 'a display hint that nothing enforces' }
    );
    sort('Open play', listing.openPlay !== undefined, `Open play: ${yesNo(listing.openPlay === true)}`, 'Open play');
    sort('Accepts cash donations', listing.acceptsCashDonations !== undefined, `Accepts cash donations: ${yesNo(listing.acceptsCashDonations === true)}`, 'Accepts cash donations');
    sort('AI disclosure', listing.aiDisclosure.length > 0, `AI disclosure: ${list(listing.aiDisclosure)}`, 'AI disclosure');
    return listing;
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
        .enum(['listed', 'not_listed', `not_in_first_${CATALOG_SCAN_LIMIT}`, 'no_rating'])
        .describe(
            `listed: the game is in the ordering at rank. not_listed: the catalog returned the whole ordering and the game is not in it. ` +
                `not_in_first_${CATALOG_SCAN_LIMIT}: the catalog has more games than it returned and the game is not among them. ` +
                'no_rating: rated ordering only; the game has no rating yet, so its place there is an artefact of ties and no rank is given.'
        ),
    rank: z.number().optional().describe('1-based position in the ordering, when listed; absent otherwise'),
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

/** Without a rating, a place in the rated ordering only reflects how ties were broken, so it is not reported. */
function unratedPosition(position: Position): Position {
    return { status: 'no_rating', total: position.total, scanned: position.scanned };
}

function describePosition(ordering: Ordering, position: Position): string {
    if (position.status === 'no_rating') return `no rating yet, so no position under ${ordering}`;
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
                const rating = raw.rating ?? null;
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
                    orderings: {
                        trending: positionIn(trending, game.slug),
                        rated: rating === null ? unratedPosition(positionIn(rated, game.slug)) : positionIn(rated, game.slug),
                        new: positionIn(newest, game.slug)
                    },
                    orderingsNote: ORDERINGS_NOTE,
                    rating,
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

    server.registerTool(
        'spiced_review_listing',
        {
            title: 'Review a spiced.gg store listing',
            description:
                'For a developer checking their store listing. By slug, reports what the public listing has and what it does not: ' +
                'short and full description (whether set, and length in characters), screenshot count, thumbnail, languages, content rating, ' +
                'categories and subcategories, engine, orientation, the phone-friendly mark, demo, price, minimum size, open play, cash donations ' +
                'and AI disclosure. Returns two lists, present and not set, plus links to edit the listing and manage builds. ' +
                "Groups fields by where the developer sets them, on the listing or in the build's platform.json, where the public Spiced docs say, " +
                'and says what leaving a field unset means where the docs say. Fields the docs do not place are listed with no claim about where they are set. ' +
                'Facts and counts only: it never returns the description text, applies no thresholds, and does not judge the listing. ' +
                'Report it the same way. ' +
                THIRD_PARTY_NOTE,
            inputSchema: z.object({ slug: slugSchema(GAME_SLUG_DESCRIPTION) }),
            outputSchema: listingSchema,
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ slug }) => {
            try {
                const { raw } = await resolveGame(client, slug);
                const listing = reviewListing(raw);
                const text = listingText(listing);
                return ok(text, listing);
            } catch (error) {
                return fail(error, { kind: 'game', slug });
            }
        }
    );
}

function listingText(listing: Listing): string {
    const describe = (item: ListingField) => {
        const extras = [item.set ? undefined : item.whenNotSet, item.note].filter(Boolean);
        return extras.length > 0 ? `${item.summary} (${extras.join('; ')})` : item.summary;
    };
    const lines = (items: ListingField[]) => {
        const present = items.filter(item => item.set).map(describe);
        const notSet = items.filter(item => !item.set).map(describe);
        return [present.length > 0 ? `Present: ${present.join('; ')}.` : '', notSet.length > 0 ? `Not set: ${notSet.join('; ')}.` : ''].filter(Boolean);
    };
    const onListing = listing.fields.filter(item => item.setIn === 'listing');
    const inManifest = listing.fields.filter(item => item.setIn === 'platform.json');
    const other = listing.fields.filter(item => item.setIn === undefined);
    return [
        `${listing.game.title}: public store listing.`,
        '',
        `On the listing. Edit the listing: ${listing.editUrl}`,
        ...lines(onListing),
        '',
        `In the build's platform.json. Builds: ${listing.buildsUrl}`,
        `Manifest reference: ${listing.manifestReferenceUrl}`,
        ...lines(inManifest),
        '',
        'Other fields (where these are set is not in the public docs).',
        ...lines(other)
    ].join('\n');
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
