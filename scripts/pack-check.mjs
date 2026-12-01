#!/usr/bin/env node
// Checks the package that would ship, not the source tree: packs it into a
// temp directory, installs that tarball into an empty temp project, then runs
// the stdio check (against the local stub API) on the installed bin. Both temp
// directories are removed afterwards, pass or fail.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const stdioCheck = fileURLToPath(new URL('./stdio-check.mjs', import.meta.url));
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const packDir = mkdtempSync(join(tmpdir(), 'spiced-mcp-pack-'));
const appDir = mkdtempSync(join(tmpdir(), 'spiced-mcp-app-'));
let failed = false;

function npm(args, cwd) {
    return execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

try {
    const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', packDir], root));
    const tarball = join(packDir, packed.filename);
    console.log(`packed:    ${packed.filename} (${packed.entryCount} files, ${packed.size} bytes)`);

    writeFileSync(join(appDir, 'package.json'), `${JSON.stringify({ name: 'pack-check', private: true }, null, 2)}\n`);
    npm(['install', tarball, '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-offline', '--loglevel=error'], appDir);

    const installed = JSON.parse(readFileSync(join(appDir, 'node_modules', ...name.split('/'), 'package.json'), 'utf8'));
    if (installed.version !== version) throw new Error(`installed ${installed.version}, expected ${version}`);
    const bin = join(appDir, 'node_modules', '.bin', 'spiced-mcp');
    console.log(`installed: ${name}@${installed.version}, bin at ${bin}\n`);

    // Run the installed bin directly, through its shebang, as a client would.
    const result = spawnSync(process.execPath, [stdioCheck, bin], { cwd: appDir, stdio: 'inherit' });
    failed = result.status !== 0;
} catch (error) {
    failed = true;
    console.error(`pack check error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(appDir, { recursive: true, force: true });
}

if (failed) {
    console.log('\npack check FAILED');
    process.exit(1);
}
console.log('\npack check passed');
