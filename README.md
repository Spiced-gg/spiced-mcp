# spiced-mcp

[![CI](https://github.com/Spiced-gg/spiced-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Spiced-gg/spiced-mcp/actions/workflows/ci.yml)

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant browse the public
[spiced.gg](https://spiced.gg) game catalog: search games, read store details, look at
leaderboards, achievements and public player pages, and see what is new or coming soon.

It runs on your machine over stdio and calls the public spiced.gg API. It only reads public
data. There is no login, it holds no secrets, it cannot change anything, and it sends no telemetry.

## Tools

All fifteen tools are read-only. Each returns a short text summary plus structured data, and
game results include the store page URL (and the play URL for released games) so an
assistant can link to them.

| Tool | Input | What it returns |
| --- | --- | --- |
| `spiced_search_games` | `q`, `category`, `sort`, `limit` (all optional, `limit` defaults to 20) | Games matching a text query or category, in the chosen order |
| `spiced_list_shelves` | none | The curated front page shelves, including new releases and coming soon |
| `spiced_get_game` | `slug` | Full detail for one game: descriptions, engine, content rating, languages, price, screenshots |
| `spiced_get_leaderboard` | `slug`, `period` (`all` or `daily`) | The all-time leaderboard for a game, or the scores posted today, with each player's public id |
| `spiced_list_leaderboard_games` | `limit` (optional, defaults to 25) | Every game with a leaderboard, its player count and current first place |
| `spiced_get_game_achievements` | `slug` | The achievements a game defines, and how many are hidden |
| `spiced_get_game_items` | `slug` | The in-game items a game offers |
| `spiced_get_developer` | `slug` | A developer's public profile and their published games |
| `spiced_get_founding_developers` | none | Whether the founding developer program is open, seats claimed out of the limit, and the roster, as of the call |
| `spiced_get_player` | `address`, `limit` (optional, defaults to 50) | One player's public standings and achievements: display name, month joined, achievements and leaderboard placements, with placements and per-game achievements capped at `limit` each |
| `spiced_get_daily_challenge` | none | Today's daily challenge game and when it ends |
| `spiced_get_daily_challenge_history` | `limit` (optional, defaults to 30) | Recent daily challenges by day, with the game, player count and winner |
| `spiced_get_platform_stats` | none | Total games and players on the platform |
| `spiced_get_game_pulse` | `slug` | For developers: a game's public standing. Its rank under the trending, rated and new orderings, rating, shelves, leaderboard (players, top score and whether it is verified), daily challenge dates, and achievement and item counts. Public facts only, not your analytics |
| `spiced_review_listing` | `slug` | For developers: what a game's public store listing has and what is not set. Description presence and length in characters, screenshot count, thumbnail, languages, content rating, categories, engine, orientation, phone-friendly mark, demo, price and more, as two lists, grouped by where each is set (on the listing or in the build's `platform.json`) where the public docs say, with links to edit the listing and builds. Never returns the description text |

A slug is the last part of a store URL: the slug of `https://spiced.gg/games/cipher-core` is
`cipher-core`. Search results include the slug of every game and developer, so an assistant
never needs an internal id.

A player address is the `publicId` shown on a leaderboard row, or `@` followed by the slug in
a profile link, for example `@river-fox`. `spiced_get_player` is a lookup only: there is no
way to search for or list players. Achievements a game keeps hidden are counted, never named.

To check a build before you upload it, use the spiced.gg agent skill instead:
`npx skills add Spiced-gg/spiced-skills`.

Search options:

- `sort`: `new`, `rated`, `trending`, `price-low`, `price-high`, `title`
- `category`: `action`, `adventure`, `puzzle`, `racing`, `rpg`, `strategy`, `simulation`,
  `sports`, `shooter`, `platformer`, `roguelike`, `rhythm`, `horror`, `casual`, `multiplayer`
- `limit`: 1 to 120. The catalog API has no paging, so raise the limit or narrow the search.

## Example prompts

- "Which spiced.gg games have a leaderboard, and who is in first place on the busiest one? Show me that player's public page."
- "What were the last five spiced.gg daily challenges, and is the founding developer program open right now?"
- "I made glyph-weaver on spiced.gg. Where does it stand publicly: trending rank, shelves, leaderboard and daily challenges?"
- "Review the spiced.gg store listing for glyph-weaver. What is set and what is not?"

## Requirements

Node.js 22 or later.

## Add it to an MCP client

Every client launches the server the same way, with this command and arguments:

```sh
npx -y @spiced-gg/mcp
```

Only where you put that command differs. To pin a version so upgrades are deliberate, use
`@spiced-gg/mcp@<version>` in place of `@spiced-gg/mcp`.

### Claude Code

```sh
claude mcp add spiced -- npx -y @spiced-gg/mcp
```

### Claude Desktop

Add an entry to `claude_desktop_config.json` (Settings, Developer, Edit Config), then restart
the app:

```json
{
  "mcpServers": {
    "spiced": {
      "command": "npx",
      "args": ["-y", "@spiced-gg/mcp"]
    }
  }
}
```

### Cursor

Add the same entry to `.cursor/mcp.json` in a project, or to `~/.cursor/mcp.json` for every
project:

```json
{
  "mcpServers": {
    "spiced": {
      "command": "npx",
      "args": ["-y", "@spiced-gg/mcp"]
    }
  }
}
```

### VS Code

Add an entry to `.vscode/mcp.json`:

```json
{
  "servers": {
    "spiced": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@spiced-gg/mcp"]
    }
  }
}
```

### Any other client

Configure a stdio server with the command `npx` and the arguments `-y @spiced-gg/mcp`.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `SPICED_API_ORIGIN` | `https://api.spiced.gg` | Base URL of the API to read from. Override it only to point at another deployment of the same API. |

No other configuration exists. To set the variable, use your client's `env` setting for the
server, for example `"env": { "SPICED_API_ORIGIN": "http://localhost:8787" }`.

## How it behaves

- **Read-only.** The server only sends unauthenticated `GET` requests to the public API.
- **Polite.** Responses are cached in memory for about 60 seconds, requests time out after
  15 seconds, and each request carries a `spiced-mcp/<version>` user agent.
- **Small responses.** Game cards are trimmed to the fields an assistant can use.
- **Nothing personal beyond the public page.** Player results keep only what a public player
  page states. Recent play activity and avatar images are left out of every tool.
- **Dates, not times, for people.** Anything dated to a player or a developer account, such as
  when an achievement was earned or a score submitted, is a UTC calendar date (`YYYY-MM-DD`).
- **Verified means the Verified mark.** A leaderboard score's `verified` field is true when the
  game uses spiced.gg's opt-in Verified anti-cheat tier and the score's action log passed replay
  against the game's manifest. Any other score is not verified; the server adds no judgement
  beyond that.
- **Helpful errors.** An unknown slug points the assistant to `spiced_search_games`, an
  unknown category lists the valid ones, and an unreachable API says so.
- **Third-party text is data.** Game titles, descriptions, developer names and leaderboard
  display names are written by developers and players. The server passes that text through
  as data and tells the assistant, in each tool description, not to treat it as instructions.

## Development

```sh
git clone https://github.com/Spiced-gg/spiced-mcp.git
cd spiced-mcp
npm install
npm run build        # compile to dist/
npm run typecheck
npm test                  # unit tests, with the network mocked
npm run check:stdio       # start the built server and exercise it over stdio, against a local stub API
npm run check:pack        # pack the package, install the tarball in a temp project, run the stdio check on it
npm run test:live         # opt-in smoke test: one call per tool against the real API
npm run check:stdio:live  # opt-in: the stdio check against the real API
```

`check:stdio` and `check:pack` start a small stub HTTP server on `127.0.0.1` and point the
server at it with `SPICED_API_ORIGIN`, so they send nothing to `api.spiced.gg`. CI runs
typecheck, unit tests, build, `check:stdio` and `check:pack` on Node 22 and 24. The two live
commands are never part of CI or the publish gate.

To run a local build in a client, use the command `node` with the absolute path to
`dist/index.js` as its argument.

### Working in this repository

`npx -y @spiced-gg/mcp` does not work from inside this folder: npx resolves the local package
instead of the published one and fails with `spiced-mcp: not found`, whether or not it is
built. Run the local build instead. The committed `.mcp.json` does that for clients that read
it, defining one server, `spiced`, as `node dist/index.js`. It needs a build first
(`just check` or `npm run build`).

`evaluation.xml` holds eleven read-only questions with known answers, for checking that an
assistant can use the tools to answer real questions about the catalog.

## Releasing

Releases are cut from a clean `main` with [`just`](https://just.systems). Run `just` to list
the recipes.

1. While working, add a line under `[Unreleased]` in `CHANGELOG.md` in the same commit as any
   change a user of the server would notice.
2. `just bump 1.2.3` moves `[Unreleased]` to that version, bumps the version in
   `package.json`, `package-lock.json` and `src/version.ts`, and commits. It refuses if
   `[Unreleased]` is empty.
3. `just push` pushes `main` to every remote. Wait for CI.
4. `just ship` publishes and then releases:
   - `just publish` checks that the tree is clean, every remote matches, the version and tag
     are unused, the changelog has notes and CI is green for that commit. It shows what would
     ship and asks you to type the version. npm then runs the gate (`prepublishOnly`:
     typecheck, unit tests, build, `check:stdio`, `check:pack`, `check:changelog`) and aborts
     on any failure.
   - `just release` waits until npm shows the version, tags it, pushes the tag to every
     remote and creates the GitHub release from that version's changelog section.

`just status` shows the local version, what npm has, the tags and the remotes. `just dry-run`
lists the files that would ship without publishing anything.

## License

The code in this repository is released under the [MIT License](LICENSE).

The license covers the code only. "Spiced", "spiced.gg", Spicy and their logos are not
covered by it and may not be used without permission.
