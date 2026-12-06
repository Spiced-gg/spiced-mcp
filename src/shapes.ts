import * as z from 'zod/v4';

/**
 * Output schemas for the tools, and the functions that reduce raw API
 * documents to them. The API's documents are read defensively: a missing or
 * oddly typed field never throws, it is left out or given a neutral value.
 */

export const WEB_ORIGIN = 'https://spiced.gg';

const MAX_DESCRIPTION_CHARS = 6000;
const MAX_LEADERBOARD_ENTRIES = 50;
/** Default cap on the placements and per-game achievement entries of a player page. */
export const DEFAULT_PLAYER_LIST_LIMIT = 50;

type Raw = Record<string, unknown>;

export function asRecord(value: unknown): Raw {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : {};
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback = ''): string {
    return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringList(value: unknown): string[] {
    return asArray(value).filter((item): item is string => typeof item === 'string');
}

// ---------------------------------------------------------------------------
// Dates tied to a person
// ---------------------------------------------------------------------------

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;
const YEAR_MONTH = /^(\d{4})-(\d{2})$/;

function isRealDay(year: number, month: number, day: number): boolean {
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Reduces any timestamp tied to a player or a developer account to its UTC
 * calendar date, YYYY-MM-DD. Every such field goes through here, so no tool can
 * return a time of day for a person. A value that is not a recognisable date
 * gives undefined, never the raw value.
 */
export function calendarDate(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    const dateOnly = DATE_ONLY.exec(text);
    if (dateOnly) {
        return isRealDay(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])) ? text : undefined;
    }
    const dateTime = DATE_TIME.exec(text);
    if (!dateTime || !isRealDay(Number(dateTime[1]), Number(dateTime[2]), Number(dateTime[3]))) return undefined;
    // Without an offset the API's convention is UTC; JavaScript would read it as local time.
    const instant = Date.parse(dateTime[4] ? text : `${text}Z`);
    return Number.isNaN(instant) ? undefined : new Date(instant).toISOString().slice(0, 10);
}

/** The same, reduced to the UTC month, YYYY-MM. Used where the API already reports only a month. */
export function calendarMonth(value: unknown): string | undefined {
    if (typeof value === 'string') {
        const yearMonth = YEAR_MONTH.exec(value.trim());
        if (yearMonth) return isRealDay(Number(yearMonth[1]), Number(yearMonth[2]), 1) ? value.trim() : undefined;
    }
    return calendarDate(value)?.slice(0, 7);
}

export const PERSON_DATE_NOTE = 'UTC calendar date, YYYY-MM-DD, with no time of day. Absent when the API gave no readable date.';

export function storeUrl(slug: string): string {
    return `${WEB_ORIGIN}/games/${encodeURIComponent(slug)}`;
}

export function playUrl(slug: string): string {
    return `${WEB_ORIGIN}/play/${encodeURIComponent(slug)}`;
}

// ---------------------------------------------------------------------------
// Game cards
// ---------------------------------------------------------------------------

export const priceSchema = z
    .looseObject({ type: z.string().describe('free, paid or spice') })
    .describe('Price as the API reports it. paid adds amountCents; spice adds a spice object with priceSpice.');

export const cardSchema = z.object({
    title: z.string(),
    slug: z.string().describe('Stable identifier to pass to the other spiced_ tools'),
    developer: z.object({
        name: z.string(),
        slug: z.string().describe('Pass to spiced_get_developer. Empty when the developer has no public page.')
    }),
    categories: z.array(z.string()),
    subcategories: z.array(z.string()).optional(),
    price: priceSchema,
    rating: z.unknown().describe('Rating as the API reports it; null when the game has no rating yet'),
    aiDisclosure: z.array(z.string()).describe('Parts of the game the developer disclosed as AI-generated'),
    paidPlacement: z.boolean().optional().describe('Present and true when this listing is a paid placement'),
    hasDemo: z.boolean(),
    mobileFriendly: z
        .boolean()
        .optional()
        .describe(
            'True when the developer has marked the game as playable on phones and tablets. ' +
                'Absent means not marked, which says nothing about whether it works there.'
        ),
    preRelease: z.boolean().describe('True for announced games that cannot be played yet'),
    launchedOn: z
        .string()
        .optional()
        .describe(
            'UTC calendar date the game launched on spiced.gg, YYYY-MM-DD, with no time of day. ' +
                'Absent for games that have not launched yet or when the API gave no readable date.'
        ),
    thumbnailUrl: z.string().optional(),
    storeUrl: z.string().describe('Store page to link people to'),
    playUrl: z.string().optional().describe('Play page; omitted for pre-release games')
});
export type Card = z.infer<typeof cardSchema>;

function trimPrice(value: unknown): z.infer<typeof priceSchema> {
    const raw = asRecord(value);
    return { ...raw, type: asString(raw.type, 'unknown') };
}

/** Reduces an API game card to what an assistant needs, and adds the web URLs. */
export function trimCard(value: unknown): Card {
    const raw = asRecord(value);
    const developer = asRecord(raw.developer);
    const badges = asRecord(raw.badges);
    const slug = asString(raw.slug);
    const preRelease = raw.preRelease === true;
    const thumbnailUrl = asString(asRecord(raw.thumbnail).url);

    const card: Card = {
        title: asString(raw.title),
        slug,
        developer: { name: asString(developer.name), slug: asString(developer.slug) },
        categories: stringList(raw.categories),
        price: trimPrice(raw.price),
        rating: raw.rating ?? null,
        aiDisclosure: stringList(badges.aiDisclosure),
        hasDemo: raw.hasDemo === true,
        preRelease,
        storeUrl: storeUrl(slug)
    };
    if (Array.isArray(raw.subcategories)) card.subcategories = stringList(raw.subcategories);
    if (badges.placement !== null && badges.placement !== undefined) card.paidPlacement = true;
    // Only ever true or left out: "not marked" must not read as "does not work on phones".
    if (raw.mobileFriendly === true) card.mobileFriendly = true;
    const launchedOn = calendarDate(raw.launchedAt);
    if (launchedOn) card.launchedOn = launchedOn;
    if (thumbnailUrl) card.thumbnailUrl = thumbnailUrl;
    if (!preRelease) card.playUrl = playUrl(slug);
    return card;
}

export function trimCards(value: unknown): Card[] {
    return asArray(value).map(trimCard);
}

// ---------------------------------------------------------------------------
// Game detail
// ---------------------------------------------------------------------------

export const gameDetailSchema = cardSchema.extend({
    shortDescription: z.string().optional(),
    fullDescription: z.string().optional(),
    descriptionTruncated: z.boolean().optional().describe('True when fullDescription was cut to keep the response small'),
    engine: z.string().optional(),
    contentRating: z.string().optional(),
    contentFlags: z.array(z.string()).optional(),
    languages: z.array(z.string()),
    screenshots: z.array(z.string()).describe('Screenshot image URLs'),
    orientation: z.string().optional(),
    openPlay: z.boolean().optional(),
    acceptsCashDonations: z.boolean().optional()
});
export type GameDetail = z.infer<typeof gameDetailSchema>;

export function trimGameDetail(value: unknown): GameDetail {
    const raw = asRecord(value);
    const detail: GameDetail = {
        ...trimCard(raw),
        languages: stringList(raw.languages),
        screenshots: stringList(raw.screenshots)
    };
    if (typeof raw.shortDescription === 'string') detail.shortDescription = raw.shortDescription;
    if (typeof raw.fullDescription === 'string') {
        if (raw.fullDescription.length > MAX_DESCRIPTION_CHARS) {
            detail.fullDescription = raw.fullDescription.slice(0, MAX_DESCRIPTION_CHARS);
            detail.descriptionTruncated = true;
        } else {
            detail.fullDescription = raw.fullDescription;
        }
    }
    if (typeof raw.engine === 'string') detail.engine = raw.engine;
    if (typeof raw.contentRating === 'string') detail.contentRating = raw.contentRating;
    if (Array.isArray(raw.contentFlags)) detail.contentFlags = stringList(raw.contentFlags);
    if (typeof raw.orientation === 'string') detail.orientation = raw.orientation;
    if (typeof raw.openPlay === 'boolean') detail.openPlay = raw.openPlay;
    if (typeof raw.acceptsCashDonations === 'boolean') detail.acceptsCashDonations = raw.acceptsCashDonations;
    return detail;
}

/** The short reference to a game that the per-game tools attach to their results. */
export const gameRefSchema = z.object({
    title: z.string(),
    slug: z.string(),
    storeUrl: z.string()
});
export type GameRef = z.infer<typeof gameRefSchema>;

export function gameRef(value: unknown): GameRef {
    const raw = asRecord(value);
    const slug = asString(raw.slug);
    return { title: asString(raw.title), slug, storeUrl: storeUrl(slug) };
}

// ---------------------------------------------------------------------------
// Leaderboards, achievements, items
// ---------------------------------------------------------------------------

/**
 * Wording follows the public Spiced docs (spiced-skills, leaderboards-and-verified.md).
 * Verified is a mark a score can carry, not a judgement about scores without it.
 */
export const VERIFIED_DESCRIPTION =
    'True when the score has the Verified mark. Verified is an opt-in anti-cheat tier: the developer sets an anti-cheat manifest for the game, ' +
    'and a score is verified when it was submitted with an action log that passed replay against that manifest. ' +
    'False means not verified. A game that has not opted in has no verified scores, and a score submitted without a log is not verified.';

/** Summary line added under a list of scores when at least one carries the Verified mark. */
export const VERIFIED_NOTE =
    "Scores marked (verified) came with an action log that passed the game's anti-cheat replay; the others are not verified.";

const PUBLIC_ID_DESCRIPTION = "The player's public id. Pass it to spiced_get_player to see their public page.";

export const leaderboardEntrySchema = z.object({
    rank: z.number(),
    score: z.number(),
    displayName: z.string().describe('Chosen by the player'),
    publicId: z.string().describe(PUBLIC_ID_DESCRIPTION),
    verified: z.boolean().describe(VERIFIED_DESCRIPTION),
    submittedAt: z.string().optional().describe(`Day the score was submitted. ${PERSON_DATE_NOTE}`)
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export function trimLeaderboardEntries(value: unknown): { entries: LeaderboardEntry[]; truncated: boolean } {
    const all = asArray(value);
    const entries = all.slice(0, MAX_LEADERBOARD_ENTRIES).map(item => {
        const raw = asRecord(item);
        const entry: LeaderboardEntry = {
            rank: asNumber(raw.rank),
            score: asNumber(raw.score),
            displayName: asString(raw.displayName),
            publicId: asString(raw.publicId),
            verified: raw.verified === true
        };
        const submittedAt = calendarDate(raw.submittedAt);
        if (submittedAt) entry.submittedAt = submittedAt;
        return entry;
    });
    return { entries, truncated: all.length > entries.length };
}

export const achievementSchema = z.object({
    key: z.string(),
    name: z.string(),
    description: z.string()
});
export type Achievement = z.infer<typeof achievementSchema>;

export function trimAchievements(value: unknown): Achievement[] {
    return asArray(value).map(item => {
        const raw = asRecord(item);
        return { key: asString(raw.key), name: asString(raw.name), description: asString(raw.description) };
    });
}

export const itemSchema = z.record(z.string(), z.unknown());

export function trimItems(value: unknown): Raw[] {
    return asArray(value).map(asRecord);
}

// ---------------------------------------------------------------------------
// Developers
// ---------------------------------------------------------------------------

export const developerSchema = z.object({
    name: z.string(),
    slug: z.string(),
    foundingDeveloper: z.boolean()
});
export type Developer = z.infer<typeof developerSchema>;

/** Avatar URLs are left out on purpose: no tool returns them. */
export function trimDeveloper(value: unknown): Developer {
    const raw = asRecord(value);
    return {
        name: asString(raw.name),
        slug: asString(raw.slug),
        foundingDeveloper: raw.foundingDeveloper === true
    };
}

// ---------------------------------------------------------------------------
// Leaderboard index and daily challenge history
// ---------------------------------------------------------------------------

/** One player's score, as shown at the top of a board or as a day's winner. */
export const playerScoreSchema = z.object({
    rank: z.number(),
    score: z.number(),
    displayName: z.string().describe('Chosen by the player'),
    publicId: z.string().describe(PUBLIC_ID_DESCRIPTION)
});
export type PlayerScore = z.infer<typeof playerScoreSchema>;

function trimPlayerScore(value: unknown): PlayerScore | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const raw = asRecord(value);
    return {
        rank: asNumber(raw.rank),
        score: asNumber(raw.score),
        displayName: asString(raw.displayName),
        publicId: asString(raw.publicId)
    };
}

export const leaderboardGameSchema = z.object({
    game: cardSchema,
    players: z.number().describe('Number of players with a score on this game'),
    top: playerScoreSchema.optional().describe('The first-place score, when there is one')
});
export type LeaderboardGame = z.infer<typeof leaderboardGameSchema>;

export function trimLeaderboardGames(value: unknown): LeaderboardGame[] {
    return asArray(value).map(item => {
        const raw = asRecord(item);
        const entry: LeaderboardGame = { game: trimCard(raw.game), players: asNumber(raw.players) };
        const top = trimPlayerScore(raw.top);
        if (top) entry.top = top;
        return entry;
    });
}

export const challengeDaySchema = z.object({
    day: z.string().describe('Challenge day, YYYY-MM-DD'),
    game: cardSchema,
    players: z.number().describe('Number of players who posted a score that day'),
    winner: playerScoreSchema.optional().describe("The day's first-place score; absent when nobody played")
});
export type ChallengeDay = z.infer<typeof challengeDaySchema>;

export function trimChallengeDays(value: unknown): ChallengeDay[] {
    return asArray(value).map(item => {
        const raw = asRecord(item);
        const day: ChallengeDay = { day: asString(raw.day), game: trimCard(raw.game), players: asNumber(raw.players) };
        const winner = trimPlayerScore(raw.winner);
        if (winner) day.winner = winner;
        return day;
    });
}

// ---------------------------------------------------------------------------
// Founding developer program
// ---------------------------------------------------------------------------

export const foundingProgramSchema = z.object({
    open: z.boolean().describe('Whether the program was accepting developers at the time of the call'),
    claimed: z.number().describe('Seats claimed, as the API reports it'),
    limit: z.number().describe('Total seats in the program'),
    rosterCount: z.number().describe('Developers listed on the roster, which can be fewer than claimed'),
    roster: z.array(
        z.object({
            name: z.string(),
            slug: z.string().describe('Pass to spiced_get_developer'),
            foundedAt: z.string().optional().describe(`Day the developer joined the program. ${PERSON_DATE_NOTE}`),
            publishedGames: z.number()
        })
    )
});
export type FoundingProgram = z.infer<typeof foundingProgramSchema>;

export function trimFoundingProgram(value: unknown): FoundingProgram {
    const raw = asRecord(value);
    const cohort = asRecord(raw.cohort);
    const roster = asArray(raw.roster).map(item => {
        const entry = asRecord(item);
        const developer = asRecord(entry.developer);
        const member: FoundingProgram['roster'][number] = {
            name: asString(developer.name),
            slug: asString(developer.slug),
            publishedGames: asNumber(entry.publishedGames)
        };
        const foundedAt = calendarDate(entry.foundedAt);
        if (foundedAt) member.foundedAt = foundedAt;
        return member;
    });
    return {
        open: raw.open === true,
        claimed: asNumber(cohort.claimed),
        limit: asNumber(cohort.limit),
        rosterCount: roster.length,
        roster
    };
}

// ---------------------------------------------------------------------------
// Player pages
// ---------------------------------------------------------------------------

export const earnedAchievementSchema = z.object({
    key: z.string(),
    name: z.string(),
    description: z.string(),
    earnedAt: z.string().optional().describe(`Day the achievement was earned. ${PERSON_DATE_NOTE}`)
});
export type EarnedAchievement = z.infer<typeof earnedAchievementSchema>;

/** Splits earned achievements into the ones that may be named and a count of hidden ones, which never are. */
function splitEarned(value: unknown): { visible: EarnedAchievement[]; hidden: number } {
    const visible: EarnedAchievement[] = [];
    let hidden = 0;
    for (const item of asArray(value)) {
        const raw = asRecord(item);
        if (raw.hidden === true) {
            hidden += 1;
            continue;
        }
        const achievement: EarnedAchievement = {
            key: asString(raw.key, asString(raw.id)),
            name: asString(raw.name),
            description: asString(raw.description)
        };
        const earnedAt = calendarDate(raw.earnedAt);
        if (earnedAt) achievement.earnedAt = earnedAt;
        visible.push(achievement);
    }
    return { visible, hidden };
}

export const playerSchema = z.object({
    publicId: z.string(),
    slug: z.string().optional().describe('Profile slug, present only when the player has claimed one'),
    displayName: z.string().describe('Chosen by the player'),
    memberSince: z.string().optional().describe('UTC month the player joined, YYYY-MM. Absent when the API gave no readable date.'),
    platformAchievements: z.array(earnedAchievementSchema).describe('spiced.gg platform achievements the player has earned'),
    hiddenPlatformAchievements: z.number().describe('Hidden platform achievements earned; never named'),
    gameAchievementsTotal: z.number().describe('Games with achievement progress on the page, which can exceed the entries returned'),
    gameAchievements: z.array(
        z.object({
            game: gameRefSchema,
            total: z.number().describe('Achievements the game currently offers'),
            earnedCount: z.number().describe('Achievements earned in this game, as the API counts them, hidden ones included'),
            earned: z.array(earnedAchievementSchema).describe('Earned achievements that are not hidden'),
            hiddenEarned: z.number().describe('Hidden achievements earned in this game; never named')
        })
    ),
    placementsTotal: z.number().describe('Leaderboard placements on the page, which can exceed the entries returned'),
    placements: z.array(
        z.object({
            game: gameRefSchema,
            rank: z.number(),
            score: z.number(),
            verified: z.boolean().describe(VERIFIED_DESCRIPTION),
            submittedAt: z.string().optional().describe(`Day the score was submitted. ${PERSON_DATE_NOTE}`)
        })
    )
});
export type Player = z.infer<typeof playerSchema>;

/**
 * Reduces a player page to the public profile, achievements and placements.
 * Everything else on the page, such as recent play activity and avatar URLs, is left out.
 * Placements and per-game achievement entries are cut to `limit` each, and the totals say how many exist.
 */
export function trimPlayer(value: unknown, limit = DEFAULT_PLAYER_LIST_LIMIT): Player {
    const raw = asRecord(value);
    const platform = splitEarned(raw.achievements);
    const allGameAchievements = asArray(raw.gameAchievements);
    const allPlacements = asArray(raw.placements);
    const player: Player = {
        publicId: asString(raw.publicId),
        displayName: asString(raw.displayName),
        platformAchievements: platform.visible,
        hiddenPlatformAchievements: platform.hidden,
        gameAchievementsTotal: allGameAchievements.length,
        gameAchievements: allGameAchievements.slice(0, limit).map(item => {
            const entry = asRecord(item);
            const earned = splitEarned(entry.earned);
            return {
                game: gameRef({ title: entry.gameTitle, slug: entry.gameSlug }),
                total: asNumber(entry.total),
                earnedCount: asNumber(entry.earnedLive, earned.visible.length + earned.hidden),
                earned: earned.visible,
                hiddenEarned: asNumber(entry.hiddenEarned) + earned.hidden
            };
        }),
        placementsTotal: allPlacements.length,
        placements: allPlacements.slice(0, limit).map(item => {
            const entry = asRecord(item);
            const placement: Player['placements'][number] = {
                game: gameRef({ title: entry.gameTitle, slug: entry.gameSlug }),
                rank: asNumber(entry.rank),
                score: asNumber(entry.score),
                verified: entry.verified === true
            };
            const submittedAt = calendarDate(entry.submittedAt);
            if (submittedAt) placement.submittedAt = submittedAt;
            return placement;
        })
    };
    const memberSince = calendarMonth(raw.memberSince);
    if (memberSince) player.memberSince = memberSince;
    if (typeof raw.slug === 'string' && raw.slug) player.slug = raw.slug;
    return player;
}

// ---------------------------------------------------------------------------
// Text summaries
// ---------------------------------------------------------------------------

export function describePrice(price: Card['price']): string {
    if (price.type === 'free') return 'free';
    if (price.type === 'paid' && typeof price.amountCents === 'number') return `paid (${price.amountCents} cents)`;
    if (price.type === 'spice') {
        const amount = asRecord(price.spice).priceSpice;
        return typeof amount === 'number' ? `${amount} Spice` : 'priced in Spice';
    }
    return price.type;
}

/** Phone support is opt-in by the developer, so the negative case is "not marked", never "no". */
export function describePhoneSupport(card: Pick<Card, 'mobileFriendly'>): string {
    return card.mobileFriendly === true ? 'marked as playable on phones and tablets' : 'not marked as phone-friendly';
}

export function cardLine(card: Card): string {
    const developer = card.developer.name ? ` by ${card.developer.name}` : '';
    const categories = card.categories.length > 0 ? ` [${card.categories.join(', ')}]` : '';
    const status = card.preRelease ? ', coming soon' : '';
    return `- ${card.title} (slug: ${card.slug})${developer}${categories}, ${describePrice(card.price)}${status}, ${describePhoneSupport(card)}, ${card.storeUrl}`;
}

export function cardLines(cards: Card[]): string {
    return cards.map(cardLine).join('\n');
}

export { asArray, asNumber, asString };
