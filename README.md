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
  28/28 pass. `probe/probe-world.mjs` verifies it in a real
  phone-sized browser: 20/20 pass.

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

Create the GitHub repo for this project (the API token is expired,
so that step is the owner's), then this directory is pushed and
deployed to GitHub Pages.
