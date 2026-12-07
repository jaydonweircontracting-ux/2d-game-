# Hollowvale → The Long Run migration

The newest 2D project, The Long Run (2d-game-), is the canonical destination. Hollowvale (New-2d-game-) is retained as the source for its playable character/adventure systems.

## Imported in this pass

- Complete Hollowvale TypeScript gameplay source is vendored under src/hollowvale/.
- Hollowvale's public art, character animation, creature, building, object and environment assets are vendored under public/assets/.
- The original adventure interface is built as hollowvale.html.
- The Long Run remains the default entry point; its HUD links to the adventure mode.
- Both entry points are built and deployed from this one repository.

## Integration boundary

This is a safe first consolidation: both modes live in one repository and one deployment. Hollowvale's adventure code is isolated under its own namespace so it cannot overwrite The Long Run's newer world generator, people simulation, or rendering systems.

The next integration stage is to connect the player/adventure layer to The Long Run's authoritative world and simulation APIs, replacing Hollowvale's duplicate terrain, plant, wildlife and clock ownership. Shared systems must have one source of truth; do not run two competing world simulations for the same map.
