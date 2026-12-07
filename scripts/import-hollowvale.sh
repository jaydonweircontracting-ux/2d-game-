#!/usr/bin/env bash
set -euo pipefail
SOURCE="${1:?path to Hollowvale checkout required}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/src/hollowvale" "$ROOT/public"
cp "$SOURCE"/src/*.ts "$ROOT/src/hollowvale/"
cp -a "$SOURCE/public/." "$ROOT/public/"
cp "$SOURCE/index.html" "$ROOT/hollowvale.html"
sed -i 's#src/main.ts#src/hollowvale/main.ts#' "$ROOT/hollowvale.html"
sed -i 's#<title>Hollowvale</title>#<title>The Long Run — Adventure</title>#' "$ROOT/hollowvale.html"
