#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
task_test_dir="$(mktemp -d "${TMPDIR:-/tmp}/polychat-movie-tests.XXXXXX")"
trap 'rm -rf "$task_test_dir"' EXIT

tests=(packages/utils/tests/movie-*.test.ts)
bundles=()
for test_file in "${tests[@]}"; do
  bundles+=("$task_test_dir/${test_file%.ts}.js")
done

apps/serverless/node_modules/.bin/esbuild "${tests[@]}" \
  --bundle --platform=node --format=cjs --outbase=. --outdir="$task_test_dir"

node --test "${bundles[@]}"
