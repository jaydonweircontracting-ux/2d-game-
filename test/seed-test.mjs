// seed-test — The Long Run world generation, Node level.
//
// Compares ACTUAL generated terrain/water data (not screenshots):
// same seed = byte-identical elevation grids, water masks, river
// paths and biome maps; different seed = genuinely different
// geography. Also checks rivers flow downhill into water, lakes
// and oceans exist, all biomes/ores/species appear, and chunk
// generation is order-independent.
//
// Run: npm test   (bundles src/world.ts with esbuild, then runs)
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { build } = require('esbuild');
await build({ entryPoints: ['src/world.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-world-test.mjs', logLevel: 'silent' });
const W = await import('/tmp/lr-world-test.mjs');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}: ${JSON.stringify(detail)}`);
}

// Sample a region into flat arrays of terrain / biome / elevation.
function sample(world, x0, y0, x1, y1) {
  const terrain = [];
  const biome = [];
  const elev = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      terrain.push(world.tileAt(x, y));
      biome.push(W.biomeAt(x, y, world.seed));
      elev.push(W.elevationAt(x, y, world.seed));
    }
  }
  return { terrain, biome, elev };
}
function fracDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d / a.length;
}
function meanAbsDiff(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}
function jaccard(setA, setB) {
  let inter = 0;
  for (const k of setA) if (setB.has(k)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 1 : inter / union;
}
function riverKeySet(world, x0, y0, x1, y1) {
  return new Set(world.riverTilesIn(x0, y0, x1, y1).keys());
}

const X0 = -128, Y0 = -128, X1 = 127, Y1 = 127; // 256x256 region

// 1. Same seed = exactly the same world.
const a1 = new W.World(42);
const a2 = new W.World(42);
const s1 = sample(a1, X0, Y0, X1, Y1);
const s2 = sample(a2, X0, Y0, X1, Y1);
check('same seed: identical terrain grid', fracDiff(s1.terrain, s2.terrain) === 0, { diff: fracDiff(s1.terrain, s2.terrain) });
check('same seed: identical elevation grid', meanAbsDiff(s1.elev, s2.elev) === 0, { diff: meanAbsDiff(s1.elev, s2.elev) });
check('same seed: identical biome map', fracDiff(s1.biome, s2.biome) === 0, { diff: fracDiff(s1.biome, s2.biome) });
check('same seed: identical chunk strings', a1.chunkString(3, 3) === a2.chunkString(3, 3) && a1.chunkString(-2, 5) === a2.chunkString(-2, 5), {});
const r1 = riverKeySet(a1, X0, Y0, X1, Y1);
const r2 = riverKeySet(a2, X0, Y0, X1, Y1);
check('same seed: identical river tiles', jaccard(r1, r2) === 1, { rivers: r1.size });

// 2. Chunk generation is order-independent (cache must not leak).
const o1 = new W.World(42);
o1.chunk(0, 0);
o1.chunk(1, 0);
o1.chunk(0, 1);
const o2 = new W.World(42);
const late = o2.chunkString(0, 1);
check('chunk generation is order-independent', o1.chunkString(0, 1) === late, {});

// 3. Different seeds = genuinely different geography.
const b = new W.World(99);
const s3 = sample(b, X0, Y0, X1, Y1);
const elevDiff = meanAbsDiff(s1.elev, s3.elev);
const terrDiff = fracDiff(s1.terrain, s3.terrain);
const biomeDiff = fracDiff(s1.biome, s3.biome);
const water1 = new Set(s1.terrain.map((t, i) => (t === 'water' || t === 'shallow' ? i : -1)).filter((i) => i >= 0));
const water3 = new Set(s3.terrain.map((t, i) => (t === 'water' || t === 'shallow' ? i : -1)).filter((i) => i >= 0));
const waterJac = jaccard(water1, water3);
check('different seed: elevation differs', elevDiff > 0.05, { meanAbsDiff: +elevDiff.toFixed(4) });
check('different seed: terrain differs', terrDiff > 0.15, { frac: +terrDiff.toFixed(3) });
check('different seed: biomes differ', biomeDiff > 0.1, { frac: +biomeDiff.toFixed(3) });
check('different seed: water mask moves (Jaccard < 0.8)', waterJac < 0.8, { jaccard: +waterJac.toFixed(3), water42: water1.size, water99: water3.size });

// Coastline moves: mean water fraction per seed over 4 seeds.
const waterFracs = [];
for (const seed of [42, 99, 7, 1234]) {
  const w = new W.World(seed);
  const s = sample(w, X0, Y0, X1, Y1);
  waterFracs.push(s.terrain.filter((t) => t === 'water' || t === 'shallow').length / s.terrain.length);
}
const spread = Math.max(...waterFracs) - Math.min(...waterFracs);
check('coastlines move: water fraction varies across seeds', spread > 0.08, { waterFracs: waterFracs.map((f) => +f.toFixed(3)), spread: +spread.toFixed(3) });

// 4. Rivers differ across seeds, flow downhill, end in water.
const r3 = riverKeySet(b, X0, Y0, X1, Y1);
const riverJac = jaccard(r1, r3);
check('different seed: river paths move (Jaccard < 0.5)', riverJac < 0.5, { jaccard: +riverJac.toFixed(3), rivers42: r1.size, rivers99: r3.size });
check('rivers exist in real numbers', r1.size > 50 && r3.size > 50, { rivers42: r1.size, rivers99: r3.size });
let downhillBad = 0;
let endBad = 0;
let pathsChecked = 0;
for (const path of a1.riverPaths(X0, Y0, X1, Y1)) {
  pathsChecked++;
  for (let i = 1; i < path.length; i++) {
    const e0 = W.elevationAt(path[i - 1][0], path[i - 1][1], 42);
    const e1 = W.elevationAt(path[i][0], path[i][1], 42);
    if (e1 > e0 + 0.005) downhillBad++;
  }
  const [ex, ey] = path[path.length - 1];
  const endTerrain = a1.tileAt(ex, ey);
  const endElev = W.elevationAt(ex, ey, 42);
  if (endTerrain !== 'water' && endTerrain !== 'shallow' && endElev >= W.SEA_LEVEL && !(ex <= X0 + 1 || ex >= X1 - 1 || ey <= Y0 + 1 || ey >= Y1 - 1)) endBad++;
}
check('rivers flow downhill (no uphill steps)', downhillBad === 0, { pathsChecked, downhillBad });
check('river paths end in water or at the region edge', endBad === 0, { pathsChecked, endBad });
const riverWater = [...r1].every((k) => {
  const [x, y] = k.split(',').map(Number);
  const t = a1.tileAt(x, y);
  return t === 'water' || t === 'shallow';
});
check('every river tile renders as water', riverWater, {});

// 5. Oceans, lakes, mountains, all biomes, all ores, species.
// Biomes span latitude, so scan a taller region (512x512) here.
const stats = a1.regionStats(-256, -256, 255, 255);
check('oceans exist', stats.biome.ocean > 200, { ocean: stats.biome.ocean });
check('lakes exist', stats.biome.lake > 20, { lake: stats.biome.lake });
check('mountains exist (rock + high elevation)', stats.terrain.rock > 20 && stats.maxElev > 0.8, { rock: stats.terrain.rock, maxElev: +stats.maxElev.toFixed(3) });
check('snow and tundra exist', stats.biome.snow > 20 && stats.biome.tundra > 20, { snow: stats.biome.snow, tundra: stats.biome.tundra });
check('desert exists', stats.biome.desert > 20, { desert: stats.biome.desert });
check('dense forest and forest exist', stats.biome.denseForest > 50 && stats.biome.forest > 50, { denseForest: stats.biome.denseForest, forest: stats.biome.forest });
check('wetland and beach exist', stats.biome.wetland > 10 && stats.biome.beach > 10, { wetland: stats.biome.wetland, beach: stats.biome.beach });
check('all six ores present', Object.values(stats.ore).every((n) => n >= 5), { ore: stats.ore });
const speciesPresent = Object.values(stats.species).filter((n) => n > 0).length;
check('at least 4 tree species present', speciesPresent >= 4, { species: stats.species });
const habitatsPresent = Object.values(stats.habitat).filter((n) => n > 0).length;
check('at least 6 habitats present', habitatsPresent >= 6, { habitat: stats.habitat });

// 6. No rectangular patches: sand sits on shores/desert, not in blocks.
let sandBad = 0;
let sandTotal = 0;
for (let y = Y0; y <= Y1; y++) {
  for (let x = X0; x <= X1; x++) {
    if (a1.tileAt(x, y) !== 'sand') continue;
    sandTotal++;
    const nearWater =
      a1.tileAt(x - 1, y) === 'water' || a1.tileAt(x + 1, y) === 'water' ||
      a1.tileAt(x, y - 1) === 'water' || a1.tileAt(x, y + 1) === 'water' ||
      a1.tileAt(x - 1, y) === 'shallow' || a1.tileAt(x + 1, y) === 'shallow' ||
      a1.tileAt(x, y - 1) === 'shallow' || a1.tileAt(x, y + 1) === 'shallow';
    if (!nearWater && W.biomeAt(x, y, 42) !== 'desert') sandBad++;
  }
}
check('sand sits on shores or in desert (no stray blocks)', sandTotal > 0 && sandBad / sandTotal < 0.2, { sandTotal, sandBad, frac: +(sandBad / Math.max(1, sandTotal)).toFixed(3) });

// 7. Land fraction is sane — a world, not an ocean or a desert.
const landFrac = 1 - water1.size / s1.terrain.length;
check('land fraction is 40-80%', landFrac > 0.4 && landFrac < 0.8, { landFrac: +landFrac.toFixed(3) });

const fails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} seed checks passed`);
process.exit(fails ? 1 : 0);
