# Release tooling for this package. Run `just` to list the recipes.
#
# The order is: bump -> push -> (CI green) -> ship. `ship` is publish then release.
# npm versions are permanent, so `publish` checks everything it can and then asks you
# to type the version. `release` only runs once npm shows that version.

set shell := ["bash", "-euo", "pipefail", "-c"]

pkg     := `node -p "require('./package.json').name"`
version := `node -p "require('./package.json').version"`
gh_repo := "Spiced-gg/spiced-mcp"
remotes := "origin github"
branch  := "main"

# List the recipes.
default:
    @just --list --unsorted

# The offline gate: typecheck, unit tests, build, stdio check, pack check, changelog check.
check:
    npm run typecheck
    npm test
    npm run build
    npm run check:stdio
    npm run check:pack
    npm run check:changelog

# The opt-in live test: one read-only call per tool against the real API.
live:
    npm run test:live

# Where things stand: local version, npm, tags and remotes. Reads only.
status:
    #!/usr/bin/env bash
    set -euo pipefail
    echo "package        {{pkg}}"
    echo "local version  {{version}}"
    echo "npm latest     $(npm view '{{pkg}}' version 2>/dev/null || echo 'not published')"
    on_npm=$(npm view '{{pkg}}@{{version}}' version 2>/dev/null || true)
    echo "{{version}} on npm   $([ "$on_npm" = '{{version}}' ] && echo yes || echo no)"
    echo "latest tag     $(git describe --tags --abbrev=0 2>/dev/null || echo none)"
    echo "tag v{{version}}     $(git rev-parse -q --verify 'refs/tags/v{{version}}' >/dev/null && echo exists || echo free)"
    echo "branch         $(git rev-parse --abbrev-ref HEAD)"
    echo "HEAD           $(git rev-parse --short HEAD)"
    for remote in {{remotes}}; do
        git fetch --quiet "$remote" '{{branch}}' 2>/dev/null || { echo "$remote/{{branch}}  unreachable"; continue; }
        echo "$remote/{{branch}}  $(git rev-parse --short "$remote/{{branch}}")"
    done
    [ -z "$(git status --porcelain)" ] && echo "tree           clean" || echo "tree           DIRTY"

# What npm would upload. Runs the full gate first and publishes nothing.
dry-run:
    npm publish --dry-run

# Cut a release commit: move [Unreleased] to the new version, bump the version everywhere, commit.
bump new:
    #!/usr/bin/env bash
    set -euo pipefail
    new='{{new}}'
    [[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "bump: version must look like 1.2.3"; exit 1; }
    [ -z "$(git status --porcelain)" ] || { echo "bump: working tree is not clean"; exit 1; }
    [ "$(git rev-parse --abbrev-ref HEAD)" = '{{branch}}' ] || { echo "bump: not on {{branch}}"; exit 1; }
    [ "$new" != '{{version}}' ] || { echo "bump: already at $new"; exit 1; }
    if git rev-parse -q --verify "refs/tags/v$new" >/dev/null; then echo "bump: tag v$new already exists"; exit 1; fi
    on_npm=$(npm view "{{pkg}}@$new" version 2>/dev/null || true)
    [ -z "$on_npm" ] || { echo "bump: $new is already on npm"; exit 1; }
    node scripts/changelog.mjs cut "$new"
    npm version "$new" --no-git-tag-version >/dev/null
    NEW="$new" node -e "const fs=require('fs');const f='src/version.ts';const s=fs.readFileSync(f,'utf8');const o=s.replace(/VERSION = '[^']*'/,\"VERSION = '\"+process.env.NEW+\"'\");if(o===s)throw new Error('VERSION not found in '+f);fs.writeFileSync(f,o)"
    git add CHANGELOG.md package.json package-lock.json src/version.ts
    git commit -m "Release $new"
    echo
    echo "Committed Release $new. Next: just push, wait for CI, then just ship."

# Push the branch to every remote.
push:
    #!/usr/bin/env bash
    set -euo pipefail
    for remote in {{remotes}}; do git push "$remote" '{{branch}}'; done

# Every condition that must hold before publishing. Reads only.
_guards:
    #!/usr/bin/env bash
    set -euo pipefail
    ok()   { echo "  ok    $1"; }
    stop() { echo "  STOP  $1"; exit 1; }
    echo "Checks before publishing {{pkg}} {{version}}:"
    [ -z "$(git status --porcelain)" ] && ok "working tree clean" || stop "working tree is not clean"
    [ "$(git rev-parse --abbrev-ref HEAD)" = '{{branch}}' ] && ok "on {{branch}}" || stop "not on {{branch}}"
    head=$(git rev-parse HEAD)
    for remote in {{remotes}}; do
        git fetch --quiet "$remote" '{{branch}}' || stop "cannot reach $remote"
        [ "$(git rev-parse "$remote/{{branch}}")" = "$head" ] && ok "$remote/{{branch}} matches local" || stop "$remote/{{branch}} differs from local (run: just push)"
    done
    who=$(npm whoami 2>/dev/null) && ok "npm login: $who" || stop "not logged in to npm (run: npm login)"
    on_npm=$(npm view '{{pkg}}@{{version}}' version 2>/dev/null || true)
    [ -z "$on_npm" ] && ok "{{version}} is not on npm yet" || stop "{{version}} is already on npm (run: just bump <next>)"
    tag=$(git rev-parse -q --verify 'refs/tags/v{{version}}^{commit}' || true)
    [ -z "$tag" ] && ok "tag v{{version}} is free" || stop "tag v{{version}} already exists"
    node scripts/changelog.mjs check >/dev/null && ok "changelog has notes for {{version}}" || stop "changelog has no notes for {{version}}"
    runs=$(gh run list --repo '{{gh_repo}}' --commit "$head" --json status,conclusion --jq '[length, ([.[] | select(.status == "completed")] | length), ([.[] | select(.status == "completed" and .conclusion == "success")] | length)] | @tsv') || stop "could not read CI status with gh"
    IFS=$'\t' read -r total finished green <<< "$runs"
    [ "$total" -gt 0 ] || stop "no CI run found for ${head:0:7} on GitHub"
    [ "$finished" = "$total" ] || stop "CI is still running for ${head:0:7} ($finished of $total finished). Try again in a minute."
    [ "$total" = "$green" ] && ok "CI green for ${head:0:7} ($green of $total runs)" || stop "CI is not green for ${head:0:7} ($green of $total runs succeeded)"

# Publish to npm. Permanent: runs every guard, shows what ships, and asks you to type the version.
publish: _guards
    #!/usr/bin/env bash
    set -euo pipefail
    npm run build >/dev/null
    summary=$(npm pack --dry-run --json --ignore-scripts 2>/dev/null | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const p=JSON.parse(s)[0];console.log(p.entryCount+' files, '+(p.size/1000).toFixed(1)+' kB packed')})")
    echo
    echo "About to publish {{pkg}} {{version}} ($summary)."
    echo "A published version can never be changed or reused."
    read -r -p "Type the version to continue: " answer
    [ "$answer" = '{{version}}' ] || { echo "Not published."; exit 1; }
    npm publish

# Tag this version, push the tag to every remote and create the GitHub release. Only after npm has it.
release:
    #!/usr/bin/env bash
    set -euo pipefail
    head=$(git rev-parse HEAD)
    echo "Waiting for npm to show {{pkg}} {{version}}..."
    on_npm=''
    for attempt in $(seq 1 16); do
        on_npm=$(npm view '{{pkg}}@{{version}}' version 2>/dev/null || true)
        [ "$on_npm" = '{{version}}' ] && break
        sleep 15
    done
    [ "$on_npm" = '{{version}}' ] || { echo "release: npm does not show {{version}}. Publish first (just publish)."; exit 1; }
    published=$(npm view '{{pkg}}@{{version}}' gitHead 2>/dev/null || true)
    if [ -n "$published" ] && [ "$published" != "$head" ]; then
        echo "release: npm says {{version}} was published from ${published:0:7}, but HEAD is ${head:0:7}. Check out that commit first."
        exit 1
    fi
    [ -n "$published" ] || echo "release: npm recorded no commit for {{version}}; tagging HEAD ${head:0:7}."
    existing=$(git rev-parse -q --verify 'refs/tags/v{{version}}^{commit}' || true)
    if [ -z "$existing" ]; then
        git tag -a 'v{{version}}' "$head" -m 'v{{version}}'
    elif [ "$existing" != "$head" ]; then
        echo "release: tag v{{version}} exists at ${existing:0:7}, not at HEAD ${head:0:7}."; exit 1
    fi
    for remote in {{remotes}}; do git push "$remote" 'v{{version}}'; done
    if gh release view 'v{{version}}' --repo '{{gh_repo}}' >/dev/null 2>&1; then
        echo "release: GitHub release v{{version}} already exists."
    else
        notes=$(mktemp)
        trap 'rm -f "$notes"' EXIT
        node scripts/changelog.mjs notes '{{version}}' > "$notes"
        gh release create 'v{{version}}' --repo '{{gh_repo}}' --title 'v{{version}}' --notes-file "$notes"
    fi
    echo "Released v{{version}}."

# Publish, then release.
ship: publish release
