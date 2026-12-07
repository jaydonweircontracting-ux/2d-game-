#!/usr/bin/env bash
set -euo pipefail
SOURCE="${1:?path to Hollowvale checkout required}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Preserve the complete original Hollowvale TypeScript source as a
# reusable internal library. It is deliberately not a second app entry.
mkdir -p "$ROOT/vendor/hollowvale/src" "$ROOT/public"
cp "$SOURCE"/src/*.ts "$ROOT/vendor/hollowvale/src/"
cp -a "$SOURCE/public/." "$ROOT/public/"

cat > "$ROOT/vendor/hollowvale/README.md" <<'EOF'
# Hollowvale systems — integrated source library

Original source from jaydonweircontracting-ux/New-2d-game-.

This code is retained for integration into The Long Run. It is not a
separate game, HTML entry point, or selectable UI mode.

The original player/adventure systems include movement and input,
inventory and crafting, survival needs, companions (including Eve),
wildlife interactions, farming, building placement, structures,
dungeons, loot, combat, and the original tick/world helpers.

The Long Run's existing world, people, wildlife, society, calendar,
and terrain simulations remain authoritative where systems overlap.
Port features through adapters and shared entity/world APIs; do not
run a second world clock or spawn duplicate populations.
EOF

# Remove the former standalone runtime copy and page. The canonical
# originals remain intact under vendor/hollowvale.
rm -rf "$ROOT/src/hollowvale"
rm -f "$ROOT/hollowvale.html"
