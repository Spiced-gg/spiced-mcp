#!/usr/bin/env node
// Reads and updates CHANGELOG.md. Used by the justfile, the publish gate and CI.
//
//   node scripts/changelog.mjs check          the package.json version has a dated section with at least one entry
//   node scripts/changelog.mjs notes <ver>    print that version's section body (used as release notes)
//   node scripts/changelog.mjs cut <ver>      turn [Unreleased] into [<ver>] - <today> and start a new [Unreleased]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'CHANGELOG.md');
const HEADING = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?[ \t]*$/;

function fail(message) {
    console.error(`changelog: ${message}`);
    process.exit(1);
}

/** Splits the file into a preamble and one entry per `## [name]` heading. */
function parse(text) {
    const lines = text.split('\n');
    const sections = [];
    let preamble = [];
    let current = null;
    for (const line of lines) {
        const match = HEADING.exec(line);
        if (match) {
            current = { name: match[1], date: match[2] ?? null, body: [] };
            sections.push(current);
        } else if (current) {
            current.body.push(line);
        } else {
            preamble.push(line);
        }
    }
    return { preamble, sections };
}

const hasEntry = (section) => section.body.some((line) => /^\s*-\s+\S/.test(line));
const bodyText = (section) => section.body.join('\n').trim();

function read() {
    let text;
    try {
        text = readFileSync(file, 'utf8');
    } catch {
        fail('CHANGELOG.md not found');
    }
    return parse(text);
}

function today() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const [command, arg] = process.argv.slice(2);

if (command === 'check') {
    const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const { sections } = read();
    if (!sections.some((s) => s.name === 'Unreleased')) fail('no [Unreleased] section');
    const section = sections.find((s) => s.name === version);
    if (!section) fail(`no section for ${version}, the version in package.json`);
    if (!section.date) fail(`the ${version} section has no date`);
    if (!hasEntry(section)) fail(`the ${version} section has no entries`);
    console.log(`changelog: ${version} (${section.date}) has notes`);
} else if (command === 'notes') {
    if (!arg) fail('usage: changelog.mjs notes <version>');
    const section = read().sections.find((s) => s.name === arg);
    if (!section) fail(`no section for ${arg}`);
    if (!hasEntry(section)) fail(`the ${arg} section has no entries`);
    console.log(bodyText(section));
} else if (command === 'cut') {
    if (!arg || !/^\d+\.\d+\.\d+$/.test(arg)) fail('usage: changelog.mjs cut <major.minor.patch>');
    const { preamble, sections } = read();
    const unreleased = sections.find((s) => s.name === 'Unreleased');
    if (!unreleased) fail('no [Unreleased] section');
    if (sections.some((s) => s.name === arg)) fail(`a section for ${arg} already exists`);
    if (!hasEntry(unreleased)) fail('[Unreleased] is empty: add at least one entry before cutting a release');
    const out = [...preamble];
    for (const section of sections) {
        if (section === unreleased) {
            out.push('## [Unreleased]', '', `## [${arg}] - ${today()}`, ...section.body);
        } else {
            out.push(`## [${section.name}]${section.date ? ` - ${section.date}` : ''}`, ...section.body);
        }
    }
    writeFileSync(file, out.join('\n'));
    console.log(`changelog: cut ${arg}`);
} else {
    fail('usage: changelog.mjs check | notes <version> | cut <version>');
}
