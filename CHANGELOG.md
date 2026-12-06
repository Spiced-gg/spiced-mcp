# Changelog

Notable changes to `@spiced-gg/mcp`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

Add a line under Unreleased in the same commit as any change a user of the server would
notice. `just bump <version>` turns that section into a release.

## [Unreleased]

## [0.2.2] - 2026-12-05

### Added

- Game cards and game detail now include `launchedOn`, the UTC date a game launched, across
  every tool that returns games.

## [0.2.1] - 2026-12-01

### Changed

- `spiced_review_listing` groups fields by where the developer sets them, as the public Spiced
  docs state: on the listing (orientation, the phone-friendly mark) or in the build's
  `platform.json` (minimum size, a display hint that nothing enforces, now linked to builds and
  the manifest reference rather than the listing editor). An unset orientation is reported as
  following the device. Fields the docs do not place are listed with no claim about where they
  are set. The structured output adds `fields`, with `setIn`, `whenNotSet` and `changeAt` for
  each, and `manifestReferenceUrl`.
- The README explains that `npx -y @spiced-gg/mcp` cannot run from inside this repository, and
  a committed `.mcp.json` runs the local build (`node dist/index.js`) instead.

## [0.2.0] - 2026-12-01

### Added

- `spiced_get_game_pulse`: a game's public standing for its developer, by slug. It reports the
  rank under the trending, rated and new orderings (read from the first 120 games the catalog
  returns), rating, shelves, leaderboard players, top score and its verified mark, daily
  challenge dates, and achievement and item counts, with the number of API calls it made (at
  most 10). A game with no rating yet gets no position under rated, since its place there
  only reflects ties. It is public data only and links to the developer dashboard for private
  numbers.
- `spiced_review_listing`: what a game's public store listing has and what is not set, by slug,
  as two lists. Descriptions are reported as present or not and their length in characters,
  never their text. It applies no thresholds and links to the pages for editing the listing
  and managing builds.

### Changed

- The README says how to pin a version, and points developers to the spiced-skills agent
  skill for checking a build before upload.

## [0.1.1] - 2026-11-30

### Changed

- Verified scores are described in the terms the public docs use: an opt-in anti-cheat tier
  where a score is verified when it was submitted with an action log that passed replay.
  A score without the mark is reported as not verified, with no further judgement, and a
  board with no verified scores says nothing about verification.

### Added

- Checks that need no live API: the stdio check runs against a local stub, and a new check
  installs the packed tarball and exercises it.
- A publish gate (`prepublishOnly`) and CI on Node 22 and 24.

## [0.1.0] - 2026-11-30

### Added

- First release. Thirteen read-only tools for the public spiced.gg catalog: game search,
  shelves, game detail, leaderboards, the leaderboard index, game achievements, game items,
  developers, the founding developer program, public player pages, the daily challenge and
  its history, and platform stats.
- Player results keep only what a public player page states. Anything dated to a person is
  a UTC calendar date, and avatar images and recent play activity are left out of every tool.
