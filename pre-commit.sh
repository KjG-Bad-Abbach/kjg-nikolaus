#!/usr/bin/env bash
set -Eeuo pipefail

repositoryRoot="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

pnpm --dir "$repositoryRoot/backend" install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
pnpm --dir "$repositoryRoot/frontend" install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile

exec node "$repositoryRoot/scripts/test-full.mjs" repository "$@"
