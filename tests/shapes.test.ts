import { describe, expect, it } from 'vitest';

import {
    calendarDate,
    calendarMonth,
    cardLine,
    cardSchema,
    describePhoneSupport,
    describePrice,
    gameDetailSchema,
    trimCard,
    trimDeveloper,
    trimGameDetail,
    trimChallengeDays,
    trimFoundingProgram,
    trimLeaderboardEntries,
    trimLeaderboardGames,
    trimPlayer
} from '../src/shapes.js';
import { rawCard, rawDetail, rawFounding, rawPlayer } from './helpers.js';

describe('calendarDate', () => {
    it('reduces a full timestamp to its UTC calendar date', () => {
        expect(calendarDate('2026-01-02T03:04:05.000Z')).toBe('2026-01-02');
        expect(calendarDate('2026-01-02T23:59:59Z')).toBe('2026-01-02');
        expect(calendarDate('2026-01-04T23:30:00-05:00')).toBe('2026-01-05');
        expect(calendarDate('2026-01-05T01:00:00+0300')).toBe('2026-01-04');
        expect(calendarDate('2026-01-02T03:04:05')).toBe('2026-01-02');
    });

    it('keeps a date that is already a calendar date', () => {
        expect(calendarDate('2026-01-02')).toBe('2026-01-02');
        expect(calendarDate(' 2026-01-02 ')).toBe('2026-01-02');
    });

    it('leaves out anything that is not a readable date instead of passing it through', () => {
        for (const value of ['', 'yesterday', '2026-02-30', '2026-13-01', '2026-01-02 03:04:05', '1767312000000', 1767312000000, null, undefined, {}]) {
            expect(calendarDate(value), String(value)).toBeUndefined();
        }
    });
});

describe('calendarMonth', () => {
    it('keeps a month, and reduces a date or timestamp to its UTC month', () => {
        expect(calendarMonth('2026-01')).toBe('2026-01');
        expect(calendarMonth('2026-01-31')).toBe('2026-01');
        expect(calendarMonth('2026-01-31T23:30:00-05:00')).toBe('2026-02');
    });

    it('leaves out anything that is not a readable month', () => {
        for (const value of ['', '2026-00', '2026-13', 'January', 202601]) {
            expect(calendarMonth(value), String(value)).toBeUndefined();
        }
    });
});

describe('trimCard', () => {
    it('keeps what an assistant needs and adds the web URLs', () => {
        expect(trimCard(rawCard())).toEqual({
            title: 'Lantern Drift',
            slug: 'lantern-drift',
            developer: { name: 'Paper Boat Games', slug: 'paper-boat' },
            categories: ['puzzle', 'casual'],
            subcategories: ['match'],
            price: { type: 'free' },
            rating: null,
            aiDisclosure: ['art'],
            hasDemo: false,
            mobileFriendly: true,
            preRelease: false,
            launchedOn: '2025-11-28',
            thumbnailUrl: 'https://media.example.test/covers/lantern-1280.jpg',
            storeUrl: 'https://spiced.gg/games/lantern-drift',
            playUrl: 'https://spiced.gg/play/lantern-drift'
        });
    });

    it('drops the raw id, the thumbnail source list and the badge object', () => {
        const card = trimCard(rawCard()) as Record<string, unknown>;
        expect(card).not.toHaveProperty('id');
        expect(card).not.toHaveProperty('thumbnail');
        expect(card).not.toHaveProperty('badges');
        expect(JSON.stringify(card)).not.toContain('lantern-96.jpg');
    });

    it('flags a paid placement without passing its detail through', () => {
        const card = trimCard(rawCard({ badges: { placement: { campaign: 'c-123', slot: 2 }, aiDisclosure: [] } }));
        expect(card.paidPlacement).toBe(true);
        expect(JSON.stringify(card)).not.toContain('c-123');
    });

    it('gives a pre-release game a store URL but no play URL', () => {
        const card = trimCard(rawCard({ preRelease: true }));
        expect(card.storeUrl).toBe('https://spiced.gg/games/lantern-drift');
        expect(card).not.toHaveProperty('playUrl');
    });

    it('leaves optional fields out when the API omits them', () => {
        const { subcategories: _s, mobileFriendly: _m, thumbnail: _t, ...sparse } = rawCard();
        const card = trimCard(sparse);
        expect(card).not.toHaveProperty('subcategories');
        expect(card).not.toHaveProperty('mobileFriendly');
        expect(card).not.toHaveProperty('thumbnailUrl');
    });

    it('reduces the launch timestamp to its UTC calendar date', () => {
        expect(trimCard(rawCard({ launchedAt: '2026-03-14T23:59:59.999Z' })).launchedOn).toBe('2026-03-14');
        // 20:30 on the 14th in New York is 00:30 on the 15th in UTC.
        expect(trimCard(rawCard({ launchedAt: '2026-03-14T20:30:00-04:00' })).launchedOn).toBe('2026-03-15');
        // 08:00 on the 1st in Tokyo is 23:00 on the previous day in UTC.
        expect(trimCard(rawCard({ launchedAt: '2026-03-01T08:00:00+09:00' })).launchedOn).toBe('2026-02-28');
    });

    it('leaves launchedOn out when the launch date is missing, not a string or unreadable', () => {
        const { launchedAt: _l, ...unlaunched } = rawCard();
        for (const value of [unlaunched, rawCard({ launchedAt: null }), rawCard({ launchedAt: 1764326788751 }), rawCard({ launchedAt: 'last Tuesday' }), rawCard({ launchedAt: '2026-02-30T10:00:00Z' })]) {
            const card = trimCard(value);
            expect(card).not.toHaveProperty('launchedOn');
            expect(card).not.toHaveProperty('launchedAt');
        }
    });

    it('passes price variants through', () => {
        expect(trimCard(rawCard({ price: { type: 'paid', amountCents: 300 } })).price).toEqual({ type: 'paid', amountCents: 300 });
        expect(trimCard(rawCard({ price: { type: 'spice', spice: { accepted: true, priceSpice: 150 } } })).price).toEqual({
            type: 'spice',
            spice: { accepted: true, priceSpice: 150 }
        });
    });

    it('never throws on a malformed document and still satisfies the output schema', () => {
        for (const junk of [null, undefined, 42, 'text', [], { title: 7, developer: 'x', categories: 'y', price: null, badges: [] }]) {
            const card = trimCard(junk);
            expect(() => cardSchema.parse(card)).not.toThrow();
        }
    });
});

describe('trimGameDetail', () => {
    it('adds the detail fields to the card', () => {
        const detail = trimGameDetail(rawDetail({ contentFlags: ['violence'], orientation: 'landscape' }));
        expect(detail).toMatchObject({
            slug: 'lantern-drift',
            shortDescription: 'Guide paper lanterns down a quiet river.',
            fullDescription: 'A slow puzzle game about currents and timing.',
            engine: 'godot',
            contentRating: 'everyone',
            contentFlags: ['violence'],
            orientation: 'landscape',
            languages: ['en', 'ja'],
            screenshots: ['https://media.example.test/screenshots/lantern-1.jpg'],
            openPlay: true,
            acceptsCashDonations: true,
            launchedOn: '2025-11-28'
        });
        expect(detail).not.toHaveProperty('launchedAt');
        expect(detail).not.toHaveProperty('descriptionTruncated');
        expect(() => gameDetailSchema.parse(detail)).not.toThrow();
    });

    it('cuts a very long description and says so', () => {
        const detail = trimGameDetail(rawDetail({ fullDescription: 'x'.repeat(20_000) }));
        expect(detail.fullDescription).toHaveLength(6000);
        expect(detail.descriptionTruncated).toBe(true);
    });

    it('copes with the fields a pre-release game lacks', () => {
        const { fullDescription: _f, openPlay: _o, acceptsCashDonations: _a, ...sparse } = rawDetail({ preRelease: true });
        const detail = trimGameDetail(sparse);
        expect(detail).not.toHaveProperty('fullDescription');
        expect(detail).not.toHaveProperty('openPlay');
        expect(detail).not.toHaveProperty('playUrl');
    });
});

describe('trimLeaderboardEntries', () => {
    it('keeps the public id for spiced_get_player and drops avatars', () => {
        const { entries, truncated } = trimLeaderboardEntries([
            {
                rank: 1,
                score: 251,
                displayName: 'river-fox',
                avatarUrl: 'https://media.example.test/avatars/1.jpg',
                publicId: 'AbCdEf123456',
                verified: true,
                submittedAt: '2026-01-02T03:04:05.000Z'
            }
        ]);
        expect(entries).toEqual([
            {
                rank: 1,
                score: 251,
                displayName: 'river-fox',
                publicId: 'AbCdEf123456',
                verified: true,
                submittedAt: '2026-01-02'
            }
        ]);
        expect(truncated).toBe(false);
    });

    it('caps a long board and treats a missing one as empty', () => {
        const many = Array.from({ length: 80 }, (_, index) => ({ rank: index + 1, score: 100 - index, displayName: `p${index}` }));
        const capped = trimLeaderboardEntries(many);
        expect(capped.entries).toHaveLength(50);
        expect(capped.truncated).toBe(true);
        expect(trimLeaderboardEntries(undefined)).toEqual({ entries: [], truncated: false });
    });
});

describe('trimLeaderboardGames', () => {
    it('returns each game as a card with its player count and top score', () => {
        const games = trimLeaderboardGames([
            { game: rawCard(), players: 12, top: { rank: 1, score: 900, displayName: 'river-fox', publicId: 'AbCdEf123456', avatarUrl: 'x' } }
        ]);
        expect(games).toEqual([
            {
                game: trimCard(rawCard()),
                players: 12,
                top: { rank: 1, score: 900, displayName: 'river-fox', publicId: 'AbCdEf123456' }
            }
        ]);
        expect(games[0]!.game.storeUrl).toBe('https://spiced.gg/games/lantern-drift');
    });

    it('omits top when a board has none, and copes with junk', () => {
        expect(trimLeaderboardGames([{ game: rawCard(), players: 0, top: null }])[0]).not.toHaveProperty('top');
        expect(trimLeaderboardGames('nope')).toEqual([]);
        expect(trimLeaderboardGames([42])).toEqual([{ game: trimCard({}), players: 0 }]);
    });
});

describe('trimChallengeDays', () => {
    it('keeps the day, the game card, the player count and the winner', () => {
        const days = trimChallengeDays([
            { day: '2026-01-03', game: rawCard(), players: 2, winner: { rank: 1, score: 298, displayName: 'moth', publicId: 'ZyXwVu654321' } },
            { day: '2026-01-02', game: rawCard({ slug: 'other', title: 'Other' }), players: 0 }
        ]);
        expect(days[0]).toEqual({
            day: '2026-01-03',
            game: trimCard(rawCard()),
            players: 2,
            winner: { rank: 1, score: 298, displayName: 'moth', publicId: 'ZyXwVu654321' }
        });
        expect(days[1]).not.toHaveProperty('winner');
        expect(days[1]!.game.playUrl).toBe('https://spiced.gg/play/other');
    });
});

describe('trimFoundingProgram', () => {
    it('reports the numbers as stated and the roster without avatars', () => {
        expect(trimFoundingProgram(rawFounding())).toEqual({
            open: true,
            claimed: 5,
            limit: 20,
            rosterCount: 2,
            roster: [
                { name: 'Paper Boat Games', slug: 'paper-boat', foundedAt: '2026-01-01', publishedGames: 2 },
                { name: 'Quiet Kiln', slug: 'quiet-kiln', foundedAt: '2026-01-05', publishedGames: 1 }
            ]
        });
    });

    it('reads a malformed document as closed and empty', () => {
        expect(trimFoundingProgram({ open: 'yes', cohort: 7, roster: {} })).toEqual({
            open: false,
            claimed: 0,
            limit: 0,
            rosterCount: 0,
            roster: []
        });
    });
});

describe('trimPlayer', () => {
    it('keeps the public profile, achievements and placements, and nothing else', () => {
        const player = trimPlayer(rawPlayer());
        expect(player).toEqual({
            publicId: 'AbCdEf123456',
            slug: 'river-fox',
            displayName: 'river-fox',
            memberSince: '2026-01',
            platformAchievements: [
                { key: 'first-steps', name: 'First Steps', description: 'Play your first game.', earnedAt: '2026-01-02' }
            ],
            hiddenPlatformAchievements: 0,
            gameAchievementsTotal: 1,
            gameAchievements: [
                {
                    game: { title: 'Lantern Drift', slug: 'lantern-drift', storeUrl: 'https://spiced.gg/games/lantern-drift' },
                    total: 6,
                    earnedCount: 3,
                    earned: [
                        { key: 'first_light', name: 'First Light', description: 'Float your first lantern.', earnedAt: '2026-01-03' },
                        { key: 'calm_water', name: 'Calm Water', description: 'Finish a river without a collision.', earnedAt: '2026-01-04' }
                    ],
                    hiddenEarned: 1
                }
            ],
            placementsTotal: 1,
            placements: [
                {
                    game: { title: 'Lantern Drift', slug: 'lantern-drift', storeUrl: 'https://spiced.gg/games/lantern-drift' },
                    rank: 2,
                    score: 189,
                    verified: true,
                    submittedAt: '2026-01-04'
                }
            ]
        });
        const json = JSON.stringify(player);
        expect(json).not.toContain('avatars/');
        expect(json).not.toContain('coverUrl');
        expect(player).not.toHaveProperty('recentlyPlayed');
    });

    it('omits slug when the player has not claimed one', () => {
        const { slug: _slug, ...unclaimed } = rawPlayer();
        expect(trimPlayer(unclaimed)).not.toHaveProperty('slug');
    });

    it('counts an achievement marked hidden but never names it', () => {
        const player = trimPlayer(
            rawPlayer({
                achievements: [{ id: 'secret-door', name: 'Secret Door', description: 'Shh.', earnedAt: '2026-01-02T00:00:00.000Z', hidden: true }],
                gameAchievements: [
                    {
                        gameTitle: 'Lantern Drift',
                        gameSlug: 'lantern-drift',
                        total: 6,
                        earnedLive: 2,
                        earned: [{ key: 'deep_current', name: 'Deep Current', description: 'Shh.', earnedAt: '2026-01-03T00:00:00.000Z', hidden: true }],
                        hiddenEarned: 1
                    }
                ]
            })
        );
        expect(player.platformAchievements).toEqual([]);
        expect(player.hiddenPlatformAchievements).toBe(1);
        expect(player.gameAchievements[0]!.earned).toEqual([]);
        expect(player.gameAchievements[0]!.hiddenEarned).toBe(2);
        const json = JSON.stringify(player);
        expect(json).not.toContain('Secret Door');
        expect(json).not.toContain('Deep Current');
    });

    it('reads a malformed page as an empty profile', () => {
        expect(trimPlayer({ achievements: 'many', gameAchievements: null, placements: [null] })).toEqual({
            publicId: '',
            displayName: '',
            platformAchievements: [],
            hiddenPlatformAchievements: 0,
            gameAchievementsTotal: 0,
            gameAchievements: [],
            placementsTotal: 1,
            placements: [
                { game: { title: '', slug: '', storeUrl: 'https://spiced.gg/games/' }, rank: 0, score: 0, verified: false }
            ]
        });
    });
});

describe('trimPlayer list cap', () => {
    function pageWith(count: number): Record<string, unknown> {
        return rawPlayer({
            gameAchievements: Array.from({ length: count }, (_, index) => ({
                gameTitle: `Game ${index}`,
                gameSlug: `game-${index}`,
                total: 4,
                earnedLive: 1,
                earned: []
            })),
            placements: Array.from({ length: count }, (_, index) => ({
                gameTitle: `Game ${index}`,
                gameSlug: `game-${index}`,
                rank: index + 1,
                score: 1000 - index
            }))
        });
    }

    it('returns every entry under the cap', () => {
        const player = trimPlayer(pageWith(3));
        expect(player.placements).toHaveLength(3);
        expect(player.placementsTotal).toBe(3);
        expect(player.gameAchievements).toHaveLength(3);
        expect(player.gameAchievementsTotal).toBe(3);
    });

    it('returns every entry at the cap of 50', () => {
        const player = trimPlayer(pageWith(50));
        expect(player.placements).toHaveLength(50);
        expect(player.placementsTotal).toBe(50);
        expect(player.gameAchievements).toHaveLength(50);
        expect(player.gameAchievementsTotal).toBe(50);
    });

    it('cuts each list to 50 over the cap, keeping the API order and the totals', () => {
        const player = trimPlayer(pageWith(80));
        expect(player.placements).toHaveLength(50);
        expect(player.placementsTotal).toBe(80);
        expect(player.placements[49]!.game.slug).toBe('game-49');
        expect(player.gameAchievements).toHaveLength(50);
        expect(player.gameAchievementsTotal).toBe(80);
    });

    it('applies a smaller limit when one is given', () => {
        const player = trimPlayer(pageWith(80), 5);
        expect(player.placements).toHaveLength(5);
        expect(player.gameAchievements).toHaveLength(5);
        expect(player.placementsTotal).toBe(80);
    });
});

describe('trimDeveloper', () => {
    it('keeps only the public profile fields, and never the avatar URL', () => {
        expect(
            trimDeveloper({
                name: 'Paper Boat Games',
                slug: 'paper-boat',
                avatarUrl: 'https://media.example.test/avatars/pb.jpg',
                foundingDeveloper: true,
                email: 'owner@example.test'
            })
        ).toEqual({
            name: 'Paper Boat Games',
            slug: 'paper-boat',
            foundingDeveloper: true
        });
    });
});

describe('text summaries', () => {
    it('describes each price type', () => {
        expect(describePrice({ type: 'free' })).toBe('free');
        expect(describePrice({ type: 'paid', amountCents: 300 })).toBe('paid (300 cents)');
        expect(describePrice({ type: 'spice', spice: { priceSpice: 150 } })).toBe('150 Spice');
        expect(describePrice({ type: 'barter' })).toBe('barter');
    });

    it('writes one line per card with the slug and store URL', () => {
        expect(cardLine(trimCard(rawCard()))).toBe(
            '- Lantern Drift (slug: lantern-drift) by Paper Boat Games [puzzle, casual], free, marked as playable on phones and tablets, https://spiced.gg/games/lantern-drift'
        );
    });
});

describe('phone support', () => {
    function withoutMobileFriendly(): Record<string, unknown> {
        const { mobileFriendly: _m, ...rest } = rawCard();
        return rest;
    }

    it('keeps true and words it as marked', () => {
        const card = trimCard(rawCard({ mobileFriendly: true }));
        expect(card.mobileFriendly).toBe(true);
        expect(describePhoneSupport(card)).toBe('marked as playable on phones and tablets');
        expect(cardLine(card)).toContain(', marked as playable on phones and tablets, ');
    });

    it('omits the field when the API omits it and words it as not marked', () => {
        const card = trimCard(withoutMobileFriendly());
        expect(card).not.toHaveProperty('mobileFriendly');
        expect(describePhoneSupport(card)).toBe('not marked as phone-friendly');
        expect(cardLine(card)).toContain(', not marked as phone-friendly, ');
    });

    it('treats an explicit false as not marked and never reports a false', () => {
        const card = trimCard(rawCard({ mobileFriendly: false }));
        expect(card).not.toHaveProperty('mobileFriendly');
        expect(describePhoneSupport(card)).toBe('not marked as phone-friendly');
    });

    it('never words the unmarked case as a plain negative', () => {
        const line = cardLine(trimCard(withoutMobileFriendly())).toLowerCase();
        expect(line).not.toMatch(/phone-friendly: no|not phone-friendly|does not work/);
    });

    it('explains the meaning of absent in the output schema', () => {
        const description = cardSchema.shape.mobileFriendly.description ?? '';
        expect(description).toContain('marked the game as playable on phones and tablets');
        expect(description).toContain('Absent means not marked');
    });
});
