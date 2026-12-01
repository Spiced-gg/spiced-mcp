# Changelog

Notable changes to `@spiced-gg/mcp`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

Add a line under Unreleased in the same commit as any change a user of the server would
notice. `just bump <version>` turns that section into a release.

## [Unreleased]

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
