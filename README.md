# The Long Run

A detailed 2D live world, in the spirit of the video
["I Gave 100 People a Fantasy World for 10,000 Years"](https://www.youtube.com/watch?v=nkm8oMUQ74g)
(The Long Run, Dec 2026) — a program that plays itself, one year
at a time. This repo is that idea rebuilt as its own standalone
2D game: a huge seeded world that lives on its own.

## This pass: world generation

Six systems, one rule — every tile is a pure function of
`(seed, x, y)`, so the same seed builds exactly the same world
and a different seed builds genuinely different geography:

- **Terrain** — elevation with continents, hills, ridged
  mountains and stepped plateaus; grass, dirt, sand, stone and
  water; natural coastlines with sand rims and shallow shelves.
- **Rivers and water** — rivers picked per 64-tile cell and
  walked downhill by steepest descent into sea or lake, with
  tributaries, flow-based width and pit lakes. Lakes, ponds,
  wetlands and oceans (deep vs shallow water).
- **Biomes and climate** — temperature (latitude + altitude),
  rainfall and humidity fields drive grassland, forest, dense
  forest, desert, tundra, snow, wetland and mountain, with
  noise-wiggled borders. Four seasons shift the palette
  (🍂 button, bottom right).
- **Geology** — ore veins (copper, iron, tin, coal, gold,
  silver) and surface rock layers, queryable per tile
  (`window.__lr.ore(x, y)`). No mining gameplay yet.
- **Vegetation and wildlife** — tree species per biome (oak,
  birch, pine, spruce, palm, willow), grass tufts, bushes,
  flowers, cacti, forest density with natural clearings, and a
  habitat class per tile (distribution data only — no animals
  yet).
- **Seeds** — `test/seed-test.mjs` compares real generated data
  (elevation grids, water masks, river paths, biome maps):
  36/36 pass. `probe/probe-world.mjs` verifies it in a real
  phone-sized browser: 34/34 pass.

## Elements: the full periodic table

Every element (all 118) lives in the world as data: 72 form
deterministic deposits in the ground, rarity-tiered (iron and
silicon everywhere, gold and lutetium thin). The 26 synthetic
elements never occur naturally. The world map has an ⛏️ Elements
overlay — coloured dots per deposit, tap a marker to inspect it
(symbol, name, category, atomic number, crustal abundance, host
rock layer, biome).

## Day and night

A real 24-hour clock (top left, Day 1 · 12:00 at boot). The sun
arcs across the sky by day, the moon by night, stars come out
after dark. Light follows the clock — bright midday, warm low
light at dawn and dusk, dark moonlit night — and the minimap and
world map dim with it. Trees cast shadows whose direction and
length follow the sun (long west at dawn, short at noon, long
east at dusk). The ⏱ button cycles 1× / 6× / 24× / paused.
Seasons advance automatically every 30 days; the 🍂 button stays
a manual override. Time never touches world data: the same seed
still builds exactly the same land.

No character, no simulation, no gameplay yet — those build on
this foundation next. No save/load in this version.

## Run it

```sh
npm install
npm run build
npx vite preview   # or serve dist/ on any static server
```

Open `http://localhost:4173/` — drag (or WASD / arrow keys) to
pan. A seed can be fixed with `?seed=12345`: the same seed
always builds the same land, different seeds build genuinely
different land.

## Tests

```sh
python3 -m http.server 8903 --directory dist
node probe/probe-world.mjs
```

The probe boots the game in a real phone-sized browser and checks
terrain rendering, seed determinism (same seed reproduces, different
seeds differ), clustered forests, the river and sea, the map, and
the minimap following the view.

## Next step

The world foundation is live at
https://jaydonweircontracting-ux.github.io/2d-game-/ (repo
https://github.com/jaydonweircontracting-ux/2d-game-). Next: the
living systems on top of it — ecosystem mechanics (light
competition, water height ceiling, seed bank, pollinator
speciation, fire succession, grazers, pests), then the character
and the simulation.
