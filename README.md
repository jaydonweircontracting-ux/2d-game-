# The Long Run

A detailed 2D live world, in the spirit of the video
["I Gave 100 People a Fantasy World for 10,000 Years"](https://www.youtube.com/watch?v=nkm8oMUQ74g)
(The Long Run, Dec 2026) — a program that plays itself, one year
at a time. This repo is that idea rebuilt as its own standalone
2D game: a huge seeded world that lives on its own.

## This pass: the world only

- **Code** — Vite + TypeScript + Canvas 2D, clean and minimal.
- **Terrain** — procedural, seeded, flat (no fake elevation):
  grass with variation, clustered forests, a river that runs west
  into the sea, sand where land meets water, dirt patches.
- **Chunks** — the world is divided into 16×16-tile chunks. Each
  chunk generates deterministically from the seed + its chunk
  coordinates, so the world can be huge without generating
  everything up front, and the same seed always builds the same
  world.
- **Map** — a world-map view of every chunk generated so far.
- **Minimap** — a circular minimap in the corner showing the land
  around the current view, updating as the view moves.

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
