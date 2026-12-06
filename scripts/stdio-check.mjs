#!/usr/bin/env node
// End-to-end check of the built server over stdio, speaking raw JSON-RPC so
// that every byte the server writes to stdout is inspected.
//
//   node scripts/stdio-check.mjs                    checks `node dist/index.js` against a local stub API
//   node scripts/stdio-check.mjs <command> ...      checks any other launch command against the stub
//   node scripts/stdio-check.mjs --live [command]   calls the real API instead (a dozen read-only GETs)
//
// It initializes, lists the tools, calls a few of them, then closes stdin and
// expects a clean exit. By default the server is pointed at a stub HTTP
// server on 127.0.0.1 through SPICED_API_ORIGIN, so the check makes no
// request to api.spiced.gg and asserts exactly which requests the stub saw.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { FIXTURES, startStubApi } from './stub-api.mjs';

const EXPECTED_TOOLS = [
    'spiced_get_daily_challenge',
    'spiced_get_daily_challenge_history',
    'spiced_get_developer',
    'spiced_get_founding_developers',
    'spiced_get_game',
    'spiced_get_game_achievements',
    'spiced_get_game_items',
    'spiced_get_game_pulse',
    'spiced_get_leaderboard',
    'spiced_get_platform_stats',
    'spiced_get_player',
    'spiced_list_leaderboard_games',
    'spiced_list_shelves',
    'spiced_review_listing',
    'spiced_search_games'
];
const STEP_TIMEOUT_MS = 60_000;

const argv = process.argv.slice(2);
const live = argv[0] === '--live';
if (live) argv.shift();
const [command, ...args] = argv.length > 0 ? argv : ['node', fileURLToPath(new URL('../dist/index.js', import.meta.url))];

const stub = live ? undefined : await startStubApi();
const env = stub ? { ...process.env, SPICED_API_ORIGIN: stub.origin } : process.env;

const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env });

const stdoutLines = [];
const pending = new Map();
let stdoutBuffer = '';
let stderrText = '';
const failures = [];

function check(condition, message) {
    if (condition) {
        console.log(`  ok    ${message}`);
    } else {
        failures.push(message);
        console.log(`  FAIL  ${message}`);
    }
}

child.stdout.setEncoding('utf8');
child.stdout.on('data', chunk => {
    stdoutBuffer += chunk;
    let newline;
    while ((newline = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, newline);
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        stdoutLines.push(line);
        try {
            const message = JSON.parse(line);
            if (message && message.id !== undefined && pending.has(message.id)) {
                pending.get(message.id)(message);
                pending.delete(message.id);
            }
        } catch {
            // Recorded in stdoutLines; reported at the end as a protocol violation.
        }
    }
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', chunk => {
    stderrText += chunk;
});

let rejectPending = () => {};
const exited = new Promise(resolve =>
    child.on('exit', code => {
        rejectPending(new Error(`server exited early (exit ${code})`));
        resolve(code);
    })
);
child.on('error', error => {
    console.error(`could not start ${command}: ${error.message}`);
    process.exit(1);
});

let nextId = 1;
function request(method, params) {
    const id = nextId++;
    const reply = new Promise((resolve, reject) => {
        rejectPending = reject;
        const timer = setTimeout(() => reject(new Error(`no reply to ${method} within ${STEP_TIMEOUT_MS / 1000}s`)), STEP_TIMEOUT_MS);
        pending.set(id, message => {
            clearTimeout(timer);
            resolve(message);
        });
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return reply;
}
function notify(method) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
}

try {
    console.log(`checking: ${command} ${args.join(' ')}`);
    console.log(stub ? `api:      local stub at ${stub.origin}` : 'api:      live (SPICED_API_ORIGIN or https://api.spiced.gg)');

    const init = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'stdio-check', version: '1.0.0' }
    });
    check(init.result?.serverInfo?.name === 'spiced-mcp', `initialize answered as spiced-mcp ${init.result?.serverInfo?.version ?? ''}`);
    check(Boolean(init.result?.capabilities?.tools), 'server declares the tools capability');
    notify('notifications/initialized');

    const list = await request('tools/list', {});
    const tools = list.result?.tools ?? [];
    check(
        JSON.stringify(tools.map(tool => tool.name).sort()) === JSON.stringify(EXPECTED_TOOLS),
        `tools/list returned the ${EXPECTED_TOOLS.length} expected tools (got ${tools.length})`
    );
    check(
        tools.every(tool => tool.inputSchema?.type === 'object' && tool.outputSchema?.type === 'object'),
        'every tool has an input schema and an output schema'
    );
    check(
        tools.every(
            tool =>
                tool.annotations?.readOnlyHint === true &&
                tool.annotations?.destructiveHint === false &&
                tool.annotations?.idempotentHint === true &&
                tool.annotations?.openWorldHint === true
        ),
        'every tool is annotated read-only, non-destructive, idempotent, open world'
    );

    const stats = await request('tools/call', { name: 'spiced_get_platform_stats', arguments: {} });
    check(stats.result?.isError !== true, 'spiced_get_platform_stats succeeded');
    check(typeof stats.result?.structuredContent?.games === 'number', 'spiced_get_platform_stats returned structured content');
    check(stats.result?.content?.[0]?.type === 'text', 'spiced_get_platform_stats returned a text summary');

    const search = await request('tools/call', { name: 'spiced_search_games', arguments: { limit: 3 } });
    check(search.result?.isError !== true, 'spiced_search_games succeeded');
    check(Array.isArray(search.result?.structuredContent?.games), 'spiced_search_games returned structured content');
    const searched = search.result?.structuredContent?.games ?? [];
    check(/^\d{4}-\d{2}-\d{2}$/.test(searched[0]?.launchedOn ?? ''), `the newest game carries a launchedOn date (${searched[0]?.launchedOn})`);
    check(searched.every(game => !('launchedAt' in game)), 'no game card carries the raw launchedAt');
    if (stub) {
        check(searched.some(game => !('launchedOn' in game)), 'a card without launchedAt has no launchedOn');
        check(searched[0]?.launchedOn === '2026-01-01', 'launchedOn is the UTC date of the stub launchedAt');
    }

    // Against the stub this is lantern-drift; with --live it is the newest real game.
    const slug = search.result?.structuredContent?.games?.[0]?.slug ?? 'lantern-drift';
    const pulse = await request('tools/call', { name: 'spiced_get_game_pulse', arguments: { slug } });
    check(pulse.result?.isError !== true, 'spiced_get_game_pulse succeeded');
    check(typeof pulse.result?.structuredContent?.apiCalls === 'number', 'spiced_get_game_pulse returned structured content');
    check(pulse.result?.structuredContent?.apiCalls <= 10, `spiced_get_game_pulse made at most 10 API calls (${pulse.result?.structuredContent?.apiCalls})`);

    const listing = await request('tools/call', { name: 'spiced_review_listing', arguments: { slug } });
    check(listing.result?.isError !== true, 'spiced_review_listing succeeded');
    check(Array.isArray(listing.result?.structuredContent?.notSet), 'spiced_review_listing returned structured content');
    check(
        !JSON.stringify(listing.result ?? {}).includes(FIXTURES['/games/lantern-drift'].fullDescription),
        'spiced_review_listing returned no description text'
    );

    child.stdin.end();
    const code = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve('timeout'), 10_000))]);
    check(code === 0, `server exited cleanly when stdin closed (exit ${code})`);

    const badLines = stdoutLines.filter(line => {
        try {
            const message = JSON.parse(line);
            return !(message && message.jsonrpc === '2.0');
        } catch {
            return true;
        }
    });
    check(stdoutBuffer === '', 'stdout ended on a complete line');
    check(badLines.length === 0, `stdout carried only JSON-RPC messages (${stdoutLines.length} lines, ${badLines.length} bad)`);
    for (const line of badLines) console.log(`        not protocol: ${line.slice(0, 200)}`);
    check(stderrText.includes('running on stdio'), 'startup banner went to stderr');

    if (stub) {
        check(stderrText.includes(`reading ${stub.origin}`), 'server read from the local stub, not the real API');
        check(stats.result?.structuredContent?.games === FIXTURES['/stats/platform'].games, 'platform stats came from the stub fixture');
        const expected = [
            'GET /stats/platform',
            'GET /catalog/games?sort=new&limit=3',
            'GET /games/lantern-drift',
            'GET /catalog/games?sort=trending&limit=120',
            'GET /catalog/games?sort=rated&limit=120',
            'GET /catalog/games?sort=new&limit=120',
            'GET /catalog/shelves',
            'GET /games/aaaa1111bbbb2222cccc/leaderboard',
            'GET /leaderboards/games',
            'GET /daily-challenge/history',
            'GET /games/aaaa1111bbbb2222cccc/achievements',
            'GET /games/aaaa1111bbbb2222cccc/items'
        ];
        // The pulse requests run in parallel, so compare them as a set after the first three.
        // spiced_review_listing reads the game document the pulse call cached, so it adds no request.
        const ordered = stub.requests.slice(0, 3);
        const parallel = stub.requests.slice(3).sort();
        check(
            JSON.stringify([...ordered, ...parallel]) === JSON.stringify([...expected.slice(0, 3), ...expected.slice(3).sort()]),
            `stub saw exactly the expected requests (${stub.requests.join(', ') || 'none'})`
        );
    }
} catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.log(`  FAIL  ${failures.at(-1)}`);
} finally {
    if (child.exitCode === null) child.kill();
    await stub?.close();
}

if (failures.length > 0) {
    console.log(`\nstdio check FAILED (${failures.length})`);
    if (stderrText) console.log(`server stderr:\n${stderrText}`);
    process.exit(1);
}
console.log('\nstdio check passed');
