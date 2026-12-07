# Adventure Game → The Long Run integration

## Source and destination

- Canonical destination: `jaydonweircontracting-ux/2d-game-` (The Long Run).
- Adventure source: `jaydonweircontracting-ux/Adventure-game-`.
- Keep the original Adventure repository intact as the source of truth during migration.
- Hollowvale remains a separate playable mode and is not overwritten by this integration.

## Verified Adventure capabilities to preserve

The Adventure repository is a large React/Vite game with a substantial existing codebase and asset library. Its source includes:

- Existing 2D/top-down overworld, chunk/world simulation, movement, camera, combat, inventory, crafting, NPCs, creatures, interiors, quests and persistence systems.
- An existing engine layer: `src/game/engine/`, including `ThreeDGameView.tsx`, `EngineStudio.tsx`, `adventureWorldAdapter.ts`, `browserGameEngine.ts` and the engine asset bridge.
- An existing 3D layer: `src/game/engine3d/`, including `Engine3DView.tsx`, `Engine3DWorldView.tsx`, `GraphicsModeHost.tsx`, 3D controls, animation, terrain, assets and simulation modules.
- A large model/texture/animation asset library. The current repository tree contains more than 32,000 image/model asset files; do not blindly copy, rename or recompress them.

The Adventure project documentation identifies its existing world, player, chunk, entity, persistence, renderer and tick systems as authoritative. Extend those systems; do not replace them with a second parallel game engine.

## Required player-facing modes

The combined project must offer three views of the same Adventure world:

1. **2D** — top-down view, preserving the current 2D Adventure controls, map readability and gameplay.
2. **2.5D** — isometric/oblique view using the existing grid, elevation, depth sorting and sprite/asset systems. This is a camera/rendering mode, not a second simulation.
3. **3D** — the existing Three.js/3D engine view, preserving its world, asset, animation and control systems.

The mode selector must change the renderer/camera and input presentation while retaining the same world seed, player, NPCs, inventory, time, entities and save state. Switching views must not reset or fork the simulation.

## Integration rules

- One authoritative world state and one simulation clock.
- One persistent player/entity identity across all views.
- Shared world coordinates and explicit adapters between world, grid, isometric and 3D coordinates.
- Rendering-specific code stays inside renderer/view modules; gameplay rules stay in shared simulation modules.
- Preserve existing Adventure assets and their licenses/paths. Avoid importing build output, backups, screenshots, test artifacts or duplicate assets as runtime source.
- Keep The Long Run world-simulation mode and Hollowvale adventure mode independently launchable.
- Do not make the default world-only experience depend on loading the entire Adventure 3D asset library.
- Keep the Adventure source repository unchanged until the consolidated build and regression checks pass.

## Migration sequence

### A. Inventory and compatibility audit
- Record exact source commit and current build state.
- Map the current Adventure 2D, 2.5D and 3D entry points, mode state, coordinate systems, world tick, save schema and asset roots.
- Identify duplicate world/clock/ecology systems between Adventure and The Long Run.
- Establish a regression baseline for movement, camera, world generation, combat, inventory, saves, 2.5D direction mapping and 3D asset/animation loading.

### B. Bring Adventure into the consolidated deployment
- Build Adventure as an isolated application bundle under its own route (for example `/adventure/`) first.
- Keep its own dependency graph and Vite build configuration; do not merge its React/Three dependencies into The Long Run's lightweight Vite app prematurely.
- Publish the existing Adventure application alongside The Long Run and Hollowvale.
- Verify all asset URLs, nested routes, touch controls and browser saves under the subpath.

### C. Unify world services
- Introduce a narrow shared-world adapter only after mapping both projects' actual data contracts.
- Migrate in bounded slices: world seed/terrain, clock, entity identity, player state, NPC/wildlife state, inventory/resources, then persistence.
- Keep compatibility adapters until each slice passes tests; do not delete the Adventure implementations simply because a similarly named Long Run system exists.

### D. Add the three-view mode selector
- Wire 2D, 2.5D and 3D to the same world/session.
- Test switching modes while moving, during NPC activity, after world ticks, with an open inventory and after save/load.
- Add renderer-specific performance budgets and lazy-load 3D assets only when 3D is selected.

### E. Release gate
- Run both projects' type checks, builds and regression suites.
- Run browser smoke tests for all three modes and the Hollowvale entry.
- Confirm GitHub Actions deployment succeeded and verify the published routes and asset loading before calling the migration live.

## Current status

- Hollowvale source/assets import: completed and published as a separate route.
- Hollowvale seed handoff: implemented from The Long Run simulation into Hollowvale's character creator; this passes the simulation seed, not yet a shared terrain-state object.
- Hollowvale + Long Run shared terrain/ecology/clock integration: pending; current modes still own separate world implementations.
- Adventure source audit: initial repository and architecture inventory completed.
- Consolidated Adventure build: CI now checks out the Adventure source, type-checks it, stages the existing 3D character animations and house models, builds it with the `/2d-game-/adventure/` base path, and assembles its output under `dist/adventure/`.
- Main menu entry: a separate Adventure Engine link now targets `/adventure/`; Hollowvale remains separately accessible.
- Three-mode selector: preserved from Adventure's existing `GraphicsModeHost` (2D, 2.5D Isometric, 3D World); no duplicate selector is being created.
- Release remains pending until the new CI workflow passes and the published `/adventure/` route and asset loading are verified.
