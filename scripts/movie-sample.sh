#!/usr/bin/env bash
# Generates the Halcyon Guard sample media. See scripts/movie-sample.ts for options.
set -euo pipefail

# Folders given on the command line are resolved from where the command was run.
export MOVIE_SAMPLE_CALLER_DIR="$PWD"
cd "$(dirname "$0")/.."
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then
  echo "ffmpeg and ffprobe are required (brew install ffmpeg)." >&2
  exit 1
fi

build_dir="$(mktemp -d "${TMPDIR:-/tmp}/polychat-movie-sample.XXXXXX")"
trap 'rm -rf "$build_dir"' EXIT

apps/serverless/node_modules/.bin/esbuild scripts/movie-sample.ts \
  --bundle --platform=node --format=cjs --target=node22 --log-level=warning \
  --outfile="$build_dir/movie-sample.cjs"

node "$build_dir/movie-sample.cjs" "$@"
