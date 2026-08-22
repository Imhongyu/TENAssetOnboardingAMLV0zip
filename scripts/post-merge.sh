#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

# Keep the lockfile and installed dependencies aligned after a task merge.
npm ci --ignore-scripts --no-audit --no-fund

# Confirm the merged application still produces a deployable build.
npm run build