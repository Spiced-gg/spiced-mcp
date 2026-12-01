import * as z from 'zod/v4';

/**
 * Output schemas for the tools, and the functions that reduce raw API
 * documents to them. The API's documents are read defensively: a missing or
 * oddly typed field never throws, it is left out or given a neutral value.
 */

export const WEB_ORIGIN = 'https://spiced.gg';

const MAX_DESCRIPTION_CHARS = 6000;
const MAX_LEADERBOARD_ENTRIES = 50;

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

export const leaderboardEntrySchema = z.object({
    rank: z.number(),
    score: z.number(),
    displayName: z.string().describe('Chosen by the player'),
    verified: z.boolean().describe('True when the score passed server-side verification'),
    submittedAt: z.string()
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export function trimLeaderboardEntries(value: unknown): { entries: LeaderboardEntry[]; truncated: boolean } {
    const all = asArray(value);
    const entries = all.slice(0, MAX_LEADERBOARD_ENTRIES).map(item => {
        const raw = asRecord(item);
        return {
            rank: asNumber(raw.rank),
            score: asNumber(raw.score),
            displayName: asString(raw.displayName),
            verified: raw.verified === true,
            submittedAt: asString(raw.submittedAt)
        };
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
    avatarUrl: z.string().optional(),
    foundingDeveloper: z.boolean()
});
export type Developer = z.infer<typeof developerSchema>;

export function trimDeveloper(value: unknown): Developer {
    const raw = asRecord(value);
    const developer: Developer = {
        name: asString(raw.name),
        slug: asString(raw.slug),
        foundingDeveloper: raw.foundingDeveloper === true
    };
    if (typeof raw.avatarUrl === 'string') developer.avatarUrl = raw.avatarUrl;
    return developer;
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
