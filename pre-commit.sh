#!/usr/bin/env bash
set -Eeuo pipefail

repositoryRoot="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec node "$repositoryRoot/scripts/test-full.mjs" repository "$@"
