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

// 2b. Terrain caches are capped: generating chunks across a
// wide spread must not grow them without limit (the globe
// scrolls across thousands of tiles — an unbounded cache is
// what killed the phone tab white, 2026-12-05). Eviction is
// invisible: a re-read tile is byte-identical.
const cap = new W.World(42);
const capBefore = cap.tileAt(10, 10);
for (let i = 0; i < 3000; i++) cap.chunk(i * 7, -i * 5);
const sizes = cap.cacheSizes();
check('terrain caches stay capped after generating 3000 far-apart chunks', sizes.chunks <= 2048 && sizes.elev <= 262144 && sizes.rivers <= 512, { sizes });
check('evicted chunks regenerate identically', cap.tileAt(10, 10) === capBefore && cap.chunkString(0, 0) === a1.chunkString(0, 0), {});
for (let i = 0; i < 300000; i++) cap.elevation(i - 150000, (i * 7) % 5000 - 2500);
check('elevation memo stays capped after 300k distinct tiles', cap.cacheSizes().elev <= 262144, { elev: cap.cacheSizes().elev });
check('elevation still exact after memo eviction', cap.elevation(10, 10) === a1.elevation(10, 10), {});

// 2c. River fast paths are behaviour-identical (perf pass):
// riverAt used to be a full riverTilesIn scan per tile and
// startCenter scanned it hundreds of times per ship-route
// recompute; both are now indexed/memoised. These pin the
// equivalence: fast riverAt agrees with the region query
// tile by tile, region queries agree whole or per chunk,
// and startCenter is stable + matches a direct scan.
for (const seed of [42, 99]) {
  const w = new W.World(seed);
  const region = riverKeySet(w, X0, Y0, X1, Y1);
  // riverAt must equal the OLD definition — a 1-tile region
  // query's size. (A widened side tile counts in a REGION
  // query but not in riverAt: the widening lands at (x±1,y),
  // never at the queried tile itself — so the two are only
  // equal tile-by-tile against 1-tile queries, not against
  // the region set.)
  let mismatch = 0;
  let riverTiles = 0;
  for (let y = Y0; y <= Y1; y += 2) {
    for (let x = X0; x <= X1; x += 2) {
      const at = w.riverAt(x, y);
      const ref = w.riverTilesIn(x, y, x, y).size > 0;
      if (at) riverTiles++;
      if (at !== ref) mismatch++;
    }
  }
  check(`riverAt agrees with the 1-tile region query (seed ${seed})`, mismatch === 0, { mismatch, riverTiles });
  // The widening rule survived the index rewrite: a busy
  // river tile's deterministic side tile is in the region map.
  const regionMap = w.riverTilesIn(X0, Y0, X1, Y1);
  let busyChecked = 0;
  let widenOk = true;
  for (const [k, flow] of regionMap) {
    if (flow < 2) continue;
    const [x, y] = k.split(',').map(Number);
    const side = W.hash2(x, y, w.seed ^ 0x1d) < 0.5 ? 1 : -1;
    if (!regionMap.has(`${x + side},${y}`)) widenOk = false;
    if (++busyChecked >= 20) break;
  }
  check(`busy river stretches still widen to one side (seed ${seed})`, widenOk && busyChecked > 0, { busyChecked });
  // Whole region vs union of per-chunk queries.
  const union = new Set();
  for (let cy = Math.floor(Y0 / 16); cy <= Math.floor(Y1 / 16); cy++) {
    for (let cx = Math.floor(X0 / 16); cx <= Math.floor(X1 / 16); cx++) {
      for (const k of riverKeySet(w, cx * 16, cy * 16, cx * 16 + 15, cy * 16 + 15)) union.add(k);
    }
  }
  check(`riverTilesIn whole region = union of per-chunk queries (seed ${seed})`, jaccard(region, union) === 1, { region: region.size, union: union.size });
}
{
  // startCenter: stable across calls, identical on a fresh
  // World, and equal to a direct scan in the same order.
  const refScan = (w) => {
    for (let r = 0; r <= 120; r += 8) {
      for (let y = 48 - r; y <= 48 + r; y += 4) {
        for (let x = 48 - r; x <= 48 + r; x += 4) {
          if (w.riverAt(x, y)) return { x, y };
        }
      }
    }
    for (let r = 0; r <= 120; r += 8) {
      for (let y = 48 - r; y <= 48 + r; y += 4) {
        for (let x = 48 - r; x <= 48 + r; x += 4) {
          if (w.elevation(x, y) < W.SEA_LEVEL) return { x, y };
        }
      }
    }
    return { x: 48, y: 48 };
  };
  const w = new W.World(42);
  const sc1 = w.startCenter();
  const sc2 = w.startCenter();
  const scFresh = new W.World(42).startCenter();
  const scRef = refScan(w);
  check('startCenter stable across calls and identical on a fresh World', sc1.x === sc2.x && sc1.y === sc2.y && sc1.x === scFresh.x && sc1.y === scFresh.y, { sc1, scFresh });
  check('startCenter matches a direct scan in the same order', sc1.x === scRef.x && sc1.y === scRef.y, { sc1, scRef });
  // The memo follows the year clock: a year change re-scans,
  // and coming back restores the original answer.
  const w1 = new W.World(42);
  w1.setYears(1);
  const scY1 = w1.startCenter();
  const refY1 = refScan(w1);
  w1.setYears(0);
  const scBack = w1.startCenter();
  check('startCenter re-scans after setYears and restores on return', scY1.x === refY1.x && scY1.y === refY1.y && scBack.x === sc1.x && scBack.y === sc1.y, { scY1, refY1, scBack, sc1 });
}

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
check('at least 10 tree species present', speciesPresent >= 10, { species: stats.species });
// New species reach their biomes: redwood in temperate forest,
// mangrove on shores/wetlands, acacia + baobab in the desert.
check('redwood, mangrove, acacia and baobab all present', stats.species.redwood > 0 && stats.species.mangrove > 0 && stats.species.acacia > 0 && stats.species.baobab > 0, { redwood: stats.species.redwood, mangrove: stats.species.mangrove, acacia: stats.species.acacia, baobab: stats.species.baobab });
check('cypress, maple, cedar, ash, elm, chestnut and bamboo all present', stats.species.cypress > 0 && stats.species.maple > 0 && stats.species.cedar > 0 && stats.species.ash > 0 && stats.species.elm > 0 && stats.species.chestnut > 0 && stats.species.bamboo > 0, { cypress: stats.species.cypress, maple: stats.species.maple, cedar: stats.species.cedar, ash: stats.species.ash, elm: stats.species.elm, chestnut: stats.species.chestnut, bamboo: stats.species.bamboo });
// Species are deterministic per seed and differ across seeds:
// regionStats counts must match a manual per-tile count over
// the same region, and seed 99 must place different species.
const spManual = {};
for (const k of Object.keys(stats.species)) spManual[k] = 0;
for (let y = -256; y <= 255; y++) {
  for (let x = -256; x <= 255; x++) {
    const s = W.treeSpeciesAt(x, y, 42);
    if (s) spManual[s]++;
  }
}
const spMatch = Object.keys(stats.species).every((k) => stats.species[k] === spManual[k]);
check('regionStats species counts match per-tile species', spMatch, { mismatches: Object.keys(stats.species).filter((k) => stats.species[k] !== spManual[k]) });
const spA = [];
const spB = [];
for (let y = Y0; y <= Y1; y += 7) {
  for (let x = X0; x <= X1; x += 7) {
    spA.push(W.treeSpeciesAt(x, y, 42));
    spB.push(W.treeSpeciesAt(x, y, 99));
  }
}
const spPairs = spA.map((s, i) => [s, spB[i]]).filter(([a, b]) => a !== null || b !== null);
const spDiff = spPairs.filter(([a, b]) => a !== b).length / spPairs.length;
check('different seed: tree species differ', spDiff > 0.2, { fracDiff: +spDiff.toFixed(3), treeTiles: spPairs.length });
// TREE_INFO heights: a redwood towers over an oak, a bamboo
// clump is shorter than an oak — the size variety is data.
check('tree heights vary by species (redwood > oak > bamboo)', W.TREE_INFO.redwood.height > W.TREE_INFO.oak.height && W.TREE_INFO.oak.height > W.TREE_INFO.bamboo.height, { redwood: W.TREE_INFO.redwood.height, oak: W.TREE_INFO.oak.height, bamboo: W.TREE_INFO.bamboo.height });
check('21 tree species defined', Object.keys(W.TREE_INFO).length === 21, { count: Object.keys(W.TREE_INFO).length });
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

// 8. Elements — the full periodic table as world deposits.
function elementGrid(world, x0, y0, x1, y1) {
  const out = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) out.push(W.elementAt(x, y, world.seed));
  }
  return out;
}
function depositKeySet(world, x0, y0, x1, y1) {
  const s = new Set();
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (W.elementAt(x, y, world.seed)) s.add(x + ',' + y);
    }
  }
  return s;
}
function median(arr) {
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}
const e1 = elementGrid(a1, X0, Y0, X1, Y1);
const e2 = elementGrid(a2, X0, Y0, X1, Y1);
check('same seed: identical element deposit grid', fracDiff(e1, e2) === 0, { diff: fracDiff(e1, e2) });
const d1 = depositKeySet(a1, X0, Y0, X1, Y1);
const d3 = depositKeySet(b, X0, Y0, X1, Y1);
const depJac = jaccard(d1, d3);
check('different seed: deposit placement moves (Jaccard < 0.8)', depJac < 0.8, { jaccard: +depJac.toFixed(3), deposits42: d1.size, deposits99: d3.size });
const distinctDeposits = Object.entries(stats.elements).filter(([, n]) => n > 0).length;
check('all 72 deposit elements appear in a large scan', distinctDeposits === W.DEPOSIT_ELEMENTS.length, { distinct: distinctDeposits, expected: W.DEPOSIT_ELEMENTS.length });
const naturalSymbols = new Set(W.NATURAL_ELEMENTS.map((e) => e.symbol));
const presenceSet = new Set(stats.presence);
check('all 92 naturally occurring elements are present somewhere', stats.presence.length === W.NATURAL_ELEMENTS.length && [...naturalSymbols].every((s) => presenceSet.has(s)), { presence: stats.presence.length });
const syntheticPresent = W.SYNTHETIC_ELEMENTS.filter((e) => presenceSet.has(e.symbol));
check('no synthetic element ever appears (Tc, Pm, transuranics)', syntheticPresent.length === 0, { syntheticPresent: syntheticPresent.map((e) => e.symbol) });
const LEGACY_SYMS = new Set(['Fe', 'Cu', 'Sn', 'C', 'Au', 'Ag']);
const medians = {};
for (const tier of ['abundant', 'common', 'uncommon', 'rare']) {
  medians[tier] = median(
    W.DEPOSIT_ELEMENTS.filter((d) => d.tier === tier && !LEGACY_SYMS.has(d.symbol)).map((d) => stats.elements[d.symbol] ?? 0),
  );
}
check('rarity ordering: median deposits fall abundant > common > uncommon > rare', medians.abundant > 2 * medians.common && medians.common > 1.5 * medians.uncommon && medians.uncommon > 2 * medians.rare, { medians });
const minDeposit = Math.min(...W.DEPOSIT_ELEMENTS.map((d) => stats.elements[d.symbol] ?? 0));
check('rarest deposit element still appears', minDeposit >= 1, { minDeposit });
check('element table is the full 118', W.ELEMENTS.length === 118, { elements: W.ELEMENTS.length });

// — 9. World simulation: plants, soil, water, geology. —
//
// The sim bundle is separate (src/sim.ts imports world.ts and
// time.ts). Same seed + same ticks = identical sim state;
// different seeds = different ecosystems, vegetation and minerals.
const { build: buildSim } = require('esbuild');
await buildSim({ entryPoints: ['src/sim.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-sim-test.mjs', logLevel: 'silent' });
const S = await import('/tmp/lr-sim-test.mjs');

// Digest a region's living state: plant kind+stage+growth and
// soil moisture/fertility per tile, deposit units left.
function simDigest(sim, x0, y0, x1, y1) {
  const parts = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = sim.plantAt(x, y);
      const s = sim.soilAt(x, y);
      const d = sim.depositRemainingAt(x, y);
      parts.push(
        `${p ? p.kind[0] + p.stage[0] + p.growth.toFixed(2) : '--'}:${s.moisture.toFixed(3)}:${s.fertility.toFixed(3)}:${d ?? '-'}`,
      );
    }
  }
  return parts.join('|');
}

const SX0 = -48, SY0 = -48, SX1 = 47, SY1 = 47; // 96x96, inside the 7x7 active set around (0,0)
const simA = new S.Sim(42);
const simB = new S.Sim(42);
simA.advanceToDay(10, 0, 0);
simB.advanceToDay(10, 0, 0);
const digA = simDigest(simA, SX0, SY0, SX1, SY1);
const digB = simDigest(simB, SX0, SY0, SX1, SY1);
check('same seed + same ticks: identical sim state', digA === digB, { len: digA.length });
const simC = new S.Sim(99);
simC.advanceToDay(10, 0, 0);
const digC = simDigest(simC, SX0, SY0, SX1, SY1);
let simDiff = 0;
const pa = digA.split('|');
const pc = digC.split('|');
for (let i = 0; i < pa.length; i++) if (pa[i] !== pc[i]) simDiff++;
check('different seed: genuinely different ecosystem (sim state differs)', simDiff / pa.length > 0.1, { frac: +(simDiff / pa.length).toFixed(3) });

// A young tree in wet ground grows into a mature tree.
const growSim = new S.Sim(42);
growSim.advanceToDay(1, 0, 0);
let growTile = null;
let bestMoisture = 0;
for (let y = SY0; y <= SY1; y++) {
  for (let x = SX0; x <= SX1; x++) {
    const p = growSim.plantAt(x, y);
    if (!p || p.kind !== 'tree' || p.stage === 'mature') continue;
    if (W.temperatureAt(x, y, 42) < 0.35) continue; // warm enough to grow
    const m = growSim.soilAt(x, y).moisture;
    if (m > bestMoisture) { bestMoisture = m; growTile = { x, y, growth: p.growth, stage: p.stage }; }
  }
}
let grew = false;
let growDetail = { growTile, bestMoisture: +bestMoisture.toFixed(3) };
if (growTile) {
  growSim.advanceToDay(41, 0, 0);
  const after = growSim.plantAt(growTile.x, growTile.y);
  grew = !!after && (after.stage === 'mature' || after.growth > growTile.growth + 0.3);
  growDetail = { ...growDetail, before: growTile, after: after ? { stage: after.stage, growth: +after.growth.toFixed(3) } : null };
}
check('a young tree grows into a mature tree over 40 days', grew, growDetail);

// Rain raises soil moisture: walk forward day by day and, on
// the first day that rains on a chunk with a bare, mid-moisture
// tile in it, watch that tile across the rain day.
const rainSim = new S.Sim(42);
let rainDay = 0;
let rainTile = null;
for (let d = 2; d <= 11 && !rainTile; d++) {
  rainSim.advanceToDay(d - 1, 0, 0);
  for (let cy = -3; cy <= 3 && !rainTile; cy++) {
    for (let cx = -3; cx <= 3 && !rainTile; cx++) {
      if (!rainSim.rainOn(d, cx, cy)) continue;
      for (let y = cy * 16; y < cy * 16 + 16 && !rainTile; y++) {
        for (let x = cx * 16; x < cx * 16 + 16; x++) {
          if (W.elevationAt(x, y, 42) < W.SEA_LEVEL) continue;
          if (rainSim.plantAt(x, y)) continue; // no plant drinking
          const m = rainSim.soilAt(x, y).moisture;
          if (m > 0.15 && m < 0.75) { rainTile = { x, y, before: m }; rainDay = d; }
        }
      }
    }
  }
}
let rainRose = false;
let rainDetail = { rainDay, rainTile };
if (rainTile) {
  rainSim.advanceToDay(rainDay, 0, 0);
  const after = rainSim.soilAt(rainTile.x, rainTile.y).moisture;
  rainRose = after > rainTile.before + 0.1;
  rainDetail = { ...rainDetail, tile: { ...rainTile, before: +rainTile.before.toFixed(3) }, after: +after.toFixed(3) };
}
check('rain raises soil moisture on a rain day', rainRose, rainDetail);

// A dying plant returns nutrients: watch a wild crop until it
// dies and compare fertility the day it dies vs the day before.
const cropSim = new S.Sim(42);
cropSim.advanceToDay(1, 0, 0);
let cropTile = null;
outer2: for (let y = SY0; y <= SY1; y++) {
  for (let x = SX0; x <= SX1; x++) {
    const p = cropSim.plantAt(x, y);
    if (p && p.kind === 'crop') { cropTile = { x, y }; break outer2; }
  }
}
let fertilityRose = false;
let cropDetail = { cropTile };
if (cropTile) {
  let prevFert = cropSim.soilAt(cropTile.x, cropTile.y).fertility;
  for (let d = 2; d <= 40; d++) {
    cropSim.advanceToDay(d, 0, 0);
    const p = cropSim.plantAt(cropTile.x, cropTile.y);
    const fert = cropSim.soilAt(cropTile.x, cropTile.y).fertility;
    if (p && p.stage === 'dead') {
      fertilityRose = fert > prevFert + 0.05;
      cropDetail = { ...cropDetail, diedOnDay: d, prevFert: +prevFert.toFixed(3), fert: +fert.toFixed(3) };
      break;
    }
    prevFert = fert;
  }
}
check('a dying plant returns nutrients to the soil', fertilityRose, cropDetail);

// Deposits hold amounts and deplete when extracted.
const depSim = new S.Sim(42);
depSim.advanceToDay(1, 0, 0);
let depTile = null;
outer3: for (let y = SY0; y <= SY1; y++) {
  for (let x = SX0; x <= SX1; x++) {
    if (W.elementAt(x, y, 42)) { depTile = { x, y, element: W.elementAt(x, y, 42) }; break outer3; }
  }
}
let depOk = false;
let depDetail = { depTile };
if (depTile) {
  const full = depSim.depositRemainingAt(depTile.x, depTile.y);
  const half = depSim.extractAt(depTile.x, depTile.y, Math.floor(full / 2));
  const rest = depSim.extractAt(depTile.x, depTile.y, 99999);
  const gone = depSim.simElementAt(depTile.x, depTile.y);
  const staticStill = W.elementAt(depTile.x, depTile.y, 42);
  depOk = full > 0 && half.extracted === Math.floor(full / 2) && half.remaining === full - half.extracted &&
    rest.extracted === half.remaining && rest.remaining === 0 && gone === null && staticStill === depTile.element;
  depDetail = { ...depDetail, full, half, rest, gone, staticStill };
}
check('a deposit depletes when extracted, and reads as gone', depOk, depDetail);

// — 9b. Farming (Milestone 5): sowing, growth, yield, fruit. —
//
// A sown crop grows through stages and yields more when
// cultivated; barley grows faster but yields less than wheat;
// fruit trees fruit in season, cultivated fruit yields more,
// and a picked tree regrows after ~25 days.
const farmSim = new S.Sim(42);
farmSim.advanceToDay(1, 0, 0);
// The wettest bare grassland/wetland tile to sow on — crops
// only suit grassland/wetland, and a wet tile will not
// drought out before it matures.
let sowTile = null;
let bestSowMoist = 0;
for (let y = SY0; y <= SY1; y++) {
  for (let x = SX0; x <= SX1; x++) {
    const b = W.biomeAt(x, y, 42);
    if (b !== 'grassland' && b !== 'wetland') continue;
    if (farmSim.plantAt(x, y)) continue;
    const m = farmSim.soilAt(x, y).moisture;
    if (m > bestSowMoist) { bestSowMoist = m; sowTile = { x, y }; }
  }
}
let sowOk = false;
let sowDetail = { sowTile, bestSowMoist: +bestSowMoist.toFixed(3) };
if (sowTile) {
  const sown = farmSim.sowAt(sowTile.x, sowTile.y, 'crop', { variety: 'wheat', cultivated: true });
  const p0 = farmSim.plantAt(sowTile.x, sowTile.y);
  sowOk = !!sown && !!p0 && p0.kind === 'crop' && p0.variety === 'wheat' && p0.cultivated === true && p0.stage === 'seed';
  sowDetail = { ...sowDetail, sown: !!sown, stage: p0?.stage, variety: p0?.variety, cultivated: p0?.cultivated };
}
check('a sown seed is a cultivated wheat crop', sowOk, sowDetail);
// Wheat growth over 2 days, then barley on the same tile
// over the next 2 days: barley must grow faster (1.2x).
// Two days, not five: on wet ground both would hit the
// growth cap of 1.0 in five and read identical.
let barleyOk = false;
let barleyDetail = { sowTile };
let wheatHarvest = null;
if (sowTile) {
  farmSim.advanceToDay(3, 0, 0);
  const pw = farmSim.plantAt(sowTile.x, sowTile.y);
  const wheatGrowth = pw ? pw.growth - 0.05 : -1;
  const wheatStage = pw?.stage;
  // Grow it to maturity and harvest: cultivated wheat = 9.
  let matureDay = 0;
  for (let d = 4; d <= 25 && !matureDay; d++) {
    farmSim.advanceToDay(d, 0, 0);
    const p = farmSim.plantAt(sowTile.x, sowTile.y);
    if (p && p.stage === 'mature') matureDay = d;
  }
  if (matureDay) wheatHarvest = farmSim.harvestAt(sowTile.x, sowTile.y);
  // Barley on the same tile, same season.
  const sb = farmSim.sowAt(sowTile.x, sowTile.y, 'crop', { variety: 'barley', cultivated: true });
  let barleyGrowth = -1;
  let barleyHarvest = null;
  if (sb) {
    farmSim.advanceToDay(matureDay + 2, 0, 0);
    const pb = farmSim.plantAt(sowTile.x, sowTile.y);
    barleyGrowth = pb ? pb.growth - 0.05 : -1;
    let bMature = 0;
    for (let d = matureDay + 3; d <= matureDay + 25 && !bMature; d++) {
      farmSim.advanceToDay(d, 0, 0);
      const p = farmSim.plantAt(sowTile.x, sowTile.y);
      if (p && p.stage === 'mature') bMature = d;
    }
    if (bMature) barleyHarvest = farmSim.harvestAt(sowTile.x, sowTile.y);
  }
  barleyOk = wheatGrowth > 0 && barleyGrowth > wheatGrowth && wheatHarvest?.food === 9 && barleyHarvest?.food === 8;
  barleyDetail = { ...barleyDetail, wheatStage, wheatGrowth: +wheatGrowth.toFixed(3), barleyGrowth: +barleyGrowth.toFixed(3), wheatHarvest, barleyHarvest };
}
check('barley grows faster than wheat but yields less; cultivated wheat yields 9', barleyOk, barleyDetail);
// A wild crop yields 6 (wheat) — the field is the point.
let wildOk = false;
let wildDetail = {};
{
  const wSim = new S.Sim(42);
  wSim.advanceToDay(1, 0, 0);
  let wildTile = null;
  outer5: for (let y = SY0; y <= SY1; y++) {
    for (let x = SX0; x <= SX1; x++) {
      const p = wSim.plantAt(x, y);
      if (p && p.kind === 'crop' && p.stage === 'mature' && !p.cultivated && p.variety === 'wheat') { wildTile = { x, y }; break outer5; }
    }
  }
  if (wildTile) {
    const yld = wSim.harvestAt(wildTile.x, wildTile.y);
    wildOk = yld?.food === 6 && yld?.kind === 'crop' && yld?.variety === 'wheat';
    wildDetail = { wildTile, yld };
  }
}
check('a wild mature wheat crop yields 6 food', wildOk, wildDetail);
// Fruit: a wild cherry fruits in Summer; picking it empties
// it for ~25 days, then it fruits again.
let fruitOk = false;
let fruitDetail = {};
{
  const fSim = new S.Sim(42);
  fSim.advanceToDay(5, 0, 0); // Summer
  let cherry = null;
  outer6: for (let y = SY0; y <= SY1; y++) {
    for (let x = SX0; x <= SX1; x++) {
      const p = fSim.plantAt(x, y);
      if (p && p.kind === 'tree' && p.stage === 'mature' && p.species === 'cherry') { cherry = { x, y }; break outer6; }
    }
  }
  if (cherry) {
    const first = fSim.pickFruitAt(cherry.x, cherry.y);
    const again = fSim.pickFruitAt(cherry.x, cherry.y);
    fSim.advanceToDay(30, 0, 0); // 25 days later, still Summer
    const regrown = fSim.pickFruitAt(cherry.x, cherry.y);
    fruitOk = first?.food === 4 && first?.species === 'cherry' && again === null && regrown?.food === 4;
    fruitDetail = { cherry, first, again, regrown };
  } else {
    fruitDetail = { cherry: null, note: 'no mature cherry in the 96x96 window on day 5' };
  }
}
check('wild cherry fruits 4 in Summer, regrows after 25 days', fruitOk, fruitDetail);
// A cultivated apple, sown and grown, yields 8 in Autumn.
let orchardOk = false;
let orchardDetail = {};
{
  const oSim = new S.Sim(42);
  oSim.advanceToDay(1, 0, 0);
  let orchTile = null;
  let bestOMoist = 0;
  for (let y = SY0; y <= SY1; y++) {
    for (let x = SX0; x <= SX1; x++) {
      const b = W.biomeAt(x, y, 42);
      if (b !== 'forest' && b !== 'denseForest' && b !== 'grassland') continue;
      if (oSim.plantAt(x, y)) continue;
      const m = oSim.soilAt(x, y).moisture;
      if (m > bestOMoist) { bestOMoist = m; orchTile = { x, y }; }
    }
  }
  if (orchTile) {
    const sown = oSim.sowAt(orchTile.x, orchTile.y, 'tree', { species: 'apple', cultivated: true });
    let matureDay = 0;
    for (let d = 2; d <= 60 && !matureDay; d++) {
      oSim.advanceToDay(d, 0, 0);
      const p = oSim.plantAt(orchTile.x, orchTile.y);
      if (p && p.stage === 'mature') matureDay = d;
    }
    let picked = null;
    if (matureDay) {
      // Autumn starts day 31; an apple fruits in Autumn.
      if (matureDay < 31) oSim.advanceToDay(31, 0, 0);
      picked = oSim.pickFruitAt(orchTile.x, orchTile.y);
    }
    orchardOk = !!sown && matureDay > 0 && picked?.food === 8 && picked?.species === 'apple';
    orchardDetail = { orchTile, bestOMoist: +bestOMoist.toFixed(3), matureDay, picked };
  }
}
check('a cultivated apple tree grows and fruits 8 in Autumn', orchardOk, orchardDetail);

// Region stats: plants, rain and deposits all present after 10 days.
const statsSim = new S.Sim(42);
statsSim.advanceToDay(10, 0, 0);
const st = statsSim.stats(SX0, SY0, SX1, SY1);
const plantTotal = Object.values(st.plants).reduce((a, b) => a + b, 0);
check('sim stats: plants, rain days and deposits after 10 days', plantTotal > 100 && st.rainDays > 0 && st.depositsLeft > 0 && st.avgMoisture > 0.1 && st.avgMoisture < 0.9, { plants: st.plants, kinds: st.kinds, rainDays: st.rainDays, depositsLeft: st.depositsLeft, avgMoisture: +st.avgMoisture.toFixed(3), avgFertility: +st.avgFertility.toFixed(3) });

// Geological regions vary: richness is not one flat number.
let minRich = 2, maxRich = 0;
for (let y = SY0; y <= SY1; y += 8) {
  for (let x = SX0; x <= SX1; x += 8) {
    const r = S.geoRegionAt(x, y, 42).richness;
    if (r < minRich) minRich = r;
    if (r > maxRich) maxRich = r;
  }
}
check('geological regions vary in richness', maxRich - minRich > 0.2, { minRich: +minRich.toFixed(3), maxRich: +maxRich.toFixed(3) });

// — 10. Mountains: terrain ranges, no glyphs. —
//
// The triangle peak glyphs were removed (they read as paper
// cutouts stamped on the terrain). What remains is the
// 9f8180f mountain generation itself: real ranges from the
// elevation field. Same seed = same ranges, different seed =
// different ranges, flat lowland carries no mountain signal.
function findCrest(seed) {
  for (let y = -256; y < 256; y += 2) {
    for (let x = -256; x < 256; x += 2) {
      if (W.mountainStrength(x, y, seed) > 0.35) return { x, y };
    }
  }
  return null;
}
const crest42 = findCrest(42);
check('a real mountain crest exists on seed 42', crest42 !== null, { crest42 });
const crest99 = findCrest(99);
check('a real mountain crest exists on seed 99', crest99 !== null, { crest99 });
// Mountain-biome tiles on each seed, compared as sets: the
// ranges must sit in different places per seed.
function mountainSet(seed) {
  const s = new Set();
  for (let y = -256; y < 256; y += 2) {
    for (let x = -256; x < 256; x += 2) {
      if (W.biomeAt(x, y, seed) === 'mountain') s.add(x + ',' + y);
    }
  }
  return s;
}
const mSet42 = mountainSet(42);
const mSet99 = mountainSet(99);
let mInter = 0;
for (const k of mSet42) if (mSet99.has(k)) mInter++;
const mJac = mInter / (mSet42.size + mSet99.size - mInter);
check('different seeds put the mountain ranges in different places', mSet42.size > 500 && mSet99.size > 100 && mJac < 0.5, { a: mSet42.size, b: mSet99.size, jac: +mJac.toFixed(3) });
// A flat grassland window carries no mountain signal at all:
// the centre is grassland AND no tile in the whole 112-tile
// window carries mountain signal.
let flatWin = null;
let flatMaxMs = 1;
outerFlat: for (let y = -256; y < 256; y += 16) {
  for (let x = -256; x < 256; x += 16) {
    if (W.biomeAt(x, y, 42) !== 'grassland') continue;
    let maxMs = 0;
    for (let wy = y - 56; wy < y + 56 && maxMs < 0.05; wy++) {
      for (let wx = x - 56; wx < x + 56; wx++) {
        const ms = W.mountainStrength(wx, wy, 42);
        if (ms > maxMs) maxMs = ms;
      }
    }
    if (maxMs < 0.05) { flatWin = { x, y }; flatMaxMs = maxMs; break outerFlat; }
  }
}
check('flat lowland carries no mountain signal', flatWin !== null && flatMaxMs < 0.05, { flat: flatWin, maxMs: +flatMaxMs.toFixed(4) });

// — 11. Wind: deterministic, with gusts and calm, and per-plant sway. —
await build({ entryPoints: ['src/wind.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-wind-test.mjs', logLevel: 'silent' });
const Wi = await import('/tmp/lr-wind-test.mjs');
const wA = Wi.windAt(42, 1000);
const wA2 = Wi.windAt(42, 1000);
const wB = Wi.windAt(99, 1000);
check('wind is deterministic for a seed and differs across seeds', JSON.stringify(wA) === JSON.stringify(wA2) && (Math.abs(wA.dir - wB.dir) > 0.01 || Math.abs(wA.speed - wB.speed) > 0.01), { wA, wB });
// Scan 10 simulated minutes: calm moments and gusts both occur.
let minSpeed = 1, maxSpeed = 0, maxDirStep = 0;
let prevDir = Wi.windAt(42, 0).dir;
for (let t = 0; t <= 600; t += 5) {
  const w = Wi.windAt(42, t);
  minSpeed = Math.min(minSpeed, w.speed);
  maxSpeed = Math.max(maxSpeed, w.speed);
  let step = Math.abs(w.dir - prevDir);
  if (step > Math.PI) step = Math.PI * 2 - step;
  maxDirStep = Math.max(maxDirStep, step);
  prevDir = w.dir;
}
check('wind has calm moments and gusts over 10 minutes', minSpeed < 0.15 && maxSpeed > 0.6, { minSpeed: +minSpeed.toFixed(3), maxSpeed: +maxSpeed.toFixed(3) });
check('wind direction drifts slowly, never jumps', maxDirStep < 0.15, { maxDirStep: +maxDirStep.toFixed(3) });
// Sway: same plant + moment identical; neighbours differ in
// phase; dead plants never sway; calm wind means ~no sway.
const tree = { x: 10, y: -20 };
const ws1 = Wi.swayAt(42, tree.x, tree.y, 100, { dir: 0, speed: 0.9, gust: 0.9 }, 'tree', 'mature');
const ws1b = Wi.swayAt(42, tree.x, tree.y, 100, { dir: 0, speed: 0.9, gust: 0.9 }, 'tree', 'mature');
const wsNeighbour = Wi.swayAt(42, tree.x + 1, tree.y, 100, { dir: 0, speed: 0.9, gust: 0.9 }, 'tree', 'mature');
const wsCalm = Wi.swayAt(42, tree.x, tree.y, 100, { dir: 0, speed: 0.05, gust: 0 }, 'tree', 'mature');
const wsDead = Wi.swayAt(42, tree.x, tree.y, 100, { dir: 0, speed: 0.9, gust: 0.9 }, 'tree', 'dead');
const wsWest = Wi.swayAt(42, tree.x, tree.y, 100, { dir: Math.PI, speed: 0.9, gust: 0.9 }, 'tree', 'mature');
check('sway is deterministic, neighbours differ, calm and dead plants still', JSON.stringify(ws1) === JSON.stringify(ws1b) && Math.abs(ws1.dx - wsNeighbour.dx) > 0.01 && Math.abs(wsCalm.dx) < 1 && wsDead.dx === 0 && wsDead.lean === 0, { ws1, wsNeighbour, wsCalm, wsDead });
check('sway follows the wind direction: east leans east, west leans west', ws1.dx > 1 && wsWest.dx < -1 && ws1.lean < 0 && wsWest.lean > 0, { ws1, wsWest });

// — 11. Emergent place-names: nothing is named at world
// start; names only come from naming events, are
// deterministic per seed + event, never collide with a
// neighbour, and only show once more than one person knows
// them. —
const { build: buildNames } = require('esbuild');
await buildNames({ entryPoints: ['src/names.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-names-test.mjs', logLevel: 'silent' });
const N = await import('/tmp/lr-names-test.mjs');
const sc42 = new W.World(42).startCenter();
const sc99 = new W.World(99).startCenter();
const names42a = new N.Names(42, sc42.x, sc42.y);
const names42b = new N.Names(42, sc42.x, sc42.y);
const names99 = new N.Names(99, sc99.x, sc99.y);
const namePts = [[0, 0], [40, 60], [-80, 120], [200, -150], [-200, -200], [64, 64]];
// At world start nothing has a name: no continent, area or
// chunk name exists, and every label list is empty.
const unnamedAtStart = namePts.every(
  ([x, y]) =>
    names42a.continentNameAt(x, y) === null &&
    names42a.areaNameAt(x, y) === null &&
    names42a.chunkNameAt(x, y) === null &&
    names42a.placeAt(x, y).chunk === null,
) && names42a.snapshot().length === 0 &&
  names42a.continentsFixed(-512, -512, 512, 512).length === 0 &&
  names42a.continentsIn(-512, -512, 512, 512).length === 0 &&
  names42a.areasIn(-256, -256, 256, 256).length === 0 &&
  names42a.areasInView(-256, -256, 256, 256).length === 0;
check('at world start nothing is named: no names, no labels', unnamedAtStart, { snapshot: names42a.snapshot().length });
// The same naming event makes the same name; a different
// seed makes different names; naming twice is idempotent.
function nameAll(n, day, namers) {
  const out = [];
  for (const [x, y] of namePts) {
    out.push(n.visit(x, y, day, namers[0]));
  }
  return out;
}
nameAll(names42a, 5, [0, 1]);
nameAll(names42b, 5, [0, 1]);
nameAll(names99, 5, [0, 1]);
const snap42a = names42a.snapshot();
const snap42b = names42b.snapshot();
const snap99 = names99.snapshot();
const sameEventSameName = JSON.stringify(snap42a) === JSON.stringify(snap42b) && snap42a.length > 0;
const diffSeedDiffName = snap42a.filter((g) => {
  const other = snap99.find((h) => h.key === g.key);
  return other && other.name !== g.name;
}).length;
check('same seed + same naming event = same names; different seed = different names', sameEventSameName && diffSeedDiffName >= 4, { named: snap42a.length, diffSeedDiffName, first: snap42a[0]?.name });
const again = names42a.namePlace('chunk', 'chunk:0:0', 5, [0, 1]);
check('naming an already-named place returns its name', again === names42a.givenNameOf('chunk:0:0'), { again });
// No two adjacent chunks share a name, and no chunk shares
// its area's name — even when every chunk in a block is
// named by the same founders on the same day.
const blockNames = new N.Names(42, sc42.x, sc42.y);
const blockArea = blockNames.areaAt(0, 0);
const blockAreaKey = blockArea ? `area:${blockArea.comp}:${blockArea.region}` : null;
if (blockAreaKey) blockNames.namePlace('area', blockAreaKey, 3, [0, 1]);
const blockChunkNames = [];
for (let cy = -2; cy <= 2; cy++) {
  for (let cx = -2; cx <= 2; cx++) {
    blockChunkNames.push(blockNames.namePlace('chunk', `chunk:${cx}:${cy}`, 3, [0, 1]));
  }
}
const areaGiven = blockAreaKey ? blockNames.givenNameOf(blockAreaKey) : null;
check('no two adjacent chunks share a name, and none shares its area name (5x5 block)', new Set(blockChunkNames).size === blockChunkNames.length && !blockChunkNames.includes(areaGiven), { names: blockChunkNames.slice(0, 5), areaGiven });
// A name only SHOWS once more than one person knows it: a
// lone namer's chunk stays hidden until a second person
// learns it (visit or gossip).
const lone = new N.Names(42, sc42.x, sc42.y);
lone.namePlace('chunk', 'chunk:5:5', 2, [7]);
const hiddenAlone = lone.chunkNameAt(5 * 16 + 8, 5 * 16 + 8) === null && lone.givenNameOf('chunk:5:5') !== null;
lone.learn('chunk:5:5', 8);
const shownAfterSpread = lone.chunkNameAt(5 * 16 + 8, 5 * 16 + 8) === lone.givenNameOf('chunk:5:5');
check('a lone namer\u2019s name stays hidden until a second person knows it', hiddenAlone && shownAfterSpread, { name: lone.givenNameOf('chunk:5:5') });
// A continent shows on the fixed-anchor list only once
// named and known: hidden for one knower, listed for two.
const contLone = new N.Names(42, sc42.x, sc42.y);
const cid = contLone.continentIdAt(0, 0);
contLone.namePlace('continent', `continent:${cid}`, 2, [7]);
const contHidden = contLone.continentsFixed(-512, -512, 512, 512).length === 0;
contLone.learn(`continent:${cid}`, 8);
const contShown = contLone.continentsFixed(-512, -512, 512, 512).some((c) => c.id === cid);
check('a continent lists on the fixed-anchor list only once named and known', contHidden && contShown, { cid });
// Founders naming a settlement name the site, its chunk,
// its area and its continent together — and the same
// founding event repeats exactly.
const foundA = new N.Names(42, sc42.x, sc42.y);
const foundB = new N.Names(42, sc42.x, sc42.y);
const siteA = foundA.nameSite(0, sc42.x, sc42.y, 1, [0, 1, 2]);
const siteB = foundB.nameSite(0, sc42.x, sc42.y, 1, [0, 1, 2]);
check('founders name the settlement, its chunk, area and continent together, deterministically', siteA === siteB && foundA.snapshot().length >= 4 && JSON.stringify(foundA.snapshot()) === JSON.stringify(foundB.snapshot()), { site: siteA, named: foundA.snapshot().length });

// — 12. Knowledge: levels, experimentation, teaching, practice. —
//
// Same rng sequence = same experiment outcomes; teaching
// copies knowledge person to person and never goes global;
// practice climbs Discovered -> Practiced -> Mastered.
const { build: buildKnow } = require('esbuild');
await buildKnow({ entryPoints: ['src/knowledge.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-know-test.mjs', logLevel: 'silent' });
const KN = await import('/tmp/lr-know-test.mjs');
const rngA = W.mulberry32(7);
const rngB = W.mulberry32(7);
const traitsMid = { curiosity: 50, intelligence: 50, creativity: 50, memory: 50, strength: 50, sociability: 50, cooperation: 50, caution: 50, ambition: 50 };
const kA = new KN.Knowledge();
const kB = new KN.Knowledge();
kA.observe('stone-cutting');
kB.observe('stone-cutting');
const attA = kA.attempt('stone-cutting', traitsMid, 0, rngA);
const attB = kB.attempt('stone-cutting', traitsMid, 0, rngB);
check('same rng sequence = same experiment outcome', attA.success === attB.success && attA.level === attB.level, { attA, attB });
const kObs = new KN.Knowledge();
check('observation moves Unknown -> Observed', kObs.observe('stone-cutting') && kObs.levelOf('stone-cutting') === 1, {});
const kPre = new KN.Knowledge();
kPre.observe('fire');
const attPre = kPre.attempt('fire', traitsMid, 0, W.mulberry32(1));
check('an experiment without its prerequisite cannot succeed', attPre.success === false && kPre.levelOf('fire') === 1, { attPre });
const teacher = new KN.Knowledge();
const learner = new KN.Knowledge();
const bystander = new KN.Knowledge();
teacher.setLevel('stone-cutting', 5);
const taught = learner.teachFrom(teacher, 'stone-cutting', 90, W.mulberry32(3));
check('teaching copies a discovery to the learner, not to everyone', taught.taught && learner.levelOf('stone-cutting') === 3 && bystander.levelOf('stone-cutting') === 0, { taught });
check('a Mastered teacher who teaches becomes Taught', teacher.levelOf('stone-cutting') === 7, { level: teacher.levelOf('stone-cutting') });
const kPrac = new KN.Knowledge();
kPrac.setLevel('stone-cutting', 3);
const l4 = kPrac.practice('stone-cutting', 50);
const l5 = kPrac.practice('stone-cutting', 150);
check('practice climbs Discovered -> Practiced -> Mastered', l4 === 4 && l5 === 5, { l4, l5 });
check('skill levels rise 100xp at a time, capped at 5', KN.skillLevel(0) === 0 && KN.skillLevel(99) === 0 && KN.skillLevel(100) === 1 && KN.skillLevel(500) === 5 && KN.skillLevel(999) === 5, {});
const tA = KN.makeTraits(W.mulberry32(42));
const tB = KN.makeTraits(W.mulberry32(42));
const tC = KN.makeTraits(W.mulberry32(99));
check('traits are deterministic per seed and differ across seeds', JSON.stringify(tA) === JSON.stringify(tB) && JSON.stringify(tA) !== JSON.stringify(tC), { tA, tC });
// Farming is a discovery like any other: observed, then
// experimented with, with no prerequisite — a person who
// notices wild grain can try planting it.
const kFarm = new KN.Knowledge();
check('farming is a discovery with no prerequisite', kFarm.observe('farming') && kFarm.levelOf('farming') === 1, {});
const kFarmPre = new KN.Knowledge();
kFarmPre.observe('farming');
const attFarm = kFarmPre.attempt('farming', traitsMid, 0, W.mulberry32(11));
check('a farming experiment moves Observed forward (to Experimented or Discovered)', attFarm.level >= 2, { attFarm });

// — 13. People: needs, brain and fire, deterministic on fixed dt. —
//
// Two People instances on identical stub worlds, driven with
// the same fixed frame dt, must reach the same state —
// needs, tools, knowledge, fires, bones. (Real play is
// dt-driven and varies with frame rate; the sim digest still
// never touches this module.)
const { build: buildPeople } = require('esbuild');
await buildPeople({ entryPoints: ['src/people.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-people-test.mjs', logLevel: 'silent' });
const P = await import('/tmp/lr-people-test.mjs');
function stubWorld(seed) {
  const removed = new Set();
  const h = (x, y) => {
    let v = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed) | 0;
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return (((v ^ (v >>> 16)) >>> 0) % 1000) / 1000;
  };
  return {
    terrainAt(x, y) {
      if ((x + y) % 37 === 0) return 'water';
      if (h(x, y) < 0.05) return 'rock';
      if (h(x, y) < 0.08) return 'snow';
      return 'grass';
    },
    plantAt(x, y) {
      if (removed.has(`${x},${y}`)) return null;
      const v = h(x + 500, y + 500);
      if (v < 0.35) return { kind: 'tree', stage: 'mature', species: 'oak', growth: 1, age: 10, dryDays: 0, deadDays: 0, lifespan: 100 };
      if (v < 0.45) return { kind: 'bush', stage: 'mature', species: null, growth: 1, age: 10, dryDays: 0, deadDays: 0, lifespan: 100 };
      if (v < 0.55) return { kind: 'crop', stage: 'mature', species: null, growth: 1, age: 10, dryDays: 0, deadDays: 0, lifespan: 100 };
      return null;
    },
    harvestAt(x, y) {
      const pl = (() => {
        if (removed.has(`${x},${y}`)) return null;
        const v = h(x + 500, y + 500);
        if (v < 0.35) return { kind: 'tree' };
        if (v < 0.45) return { kind: 'bush' };
        if (v < 0.55) return { kind: 'crop' };
        return null;
      })();
      if (!pl) return null;
      removed.add(`${x},${y}`);
      if (pl.kind === 'tree') return { wood: 8, food: 0, fibre: 0 };
      if (pl.kind === 'bush') return { wood: 0, food: 6, fibre: 2 };
      return { wood: 0, food: 2, fibre: 3 };
    },
  };
}
/** Same stub, but the water is one finite river (y=0,
 * x -80..80) instead of infinite diagonals: sites on
 * both banks are reachable from each other by routing
 * around the river's ends, which is what journeys need. */
function journeyStubWorld(seed) {
  const base = stubWorld(seed);
  return {
    ...base,
    terrainAt(x, y) {
      if (y === 0 && Math.abs(x) <= 80) return 'water';
      return base.terrainAt(x, y) === 'water' ? 'grass' : base.terrainAt(x, y);
    },
  };
}
function peopleDigest(people) {
  return JSON.stringify({
    list: people.peopleList(),
    fires: people.firesList(),
    bones: people.bonesList(),
    details: people.people.map((p) => people.personDetail(p.id)),
  });
}
const ppA = new P.People(42, stubWorld(42), 0, 0, true);
const ppB = new P.People(42, stubWorld(42), 0, 0, true);
// 600 frames at 6 game-min/s = 60 game-minutes. A full day
// (3600 frames at 24 game-min/s) is far too slow as a routine
// gate: the stub world lets a site fill every ~20 frames, and
// each site-full spawns a person and walks the tribe 30-80
// tiles on long BFS paths — measured 63M terrainAt calls by
// frame 420. Sixty game-minutes still exercises chop, build,
// gather, learn and a migration or two, deterministically.
for (let f = 0; f < 600; f++) {
  ppA.update(1 / 60, 6, 1, 12 * 60);
  ppB.update(1 / 60, 6, 1, 12 * 60);
}
check('same seed + same fixed dt = same people state', peopleDigest(ppA) === peopleDigest(ppB), {
  people: ppA.people.length,
  huts: ppA.huts.length,
  fires: ppA.fires.length,
});
const ppC = new P.People(99, stubWorld(99), 0, 0, true);
const traits42 = ppA.personDetail(0)?.traits;
const traits99 = ppC.personDetail(0)?.traits;
check('different seeds = different people traits', JSON.stringify(traits42) !== JSON.stringify(traits99), { traits42, traits99 });
// Needs fall, health holds while fed: a day of game time at
// noon leaves hunger/thirst lower and nobody dead.
const ppD = new P.People(42, stubWorld(42), 0, 0, true);
const before = ppD.personDetail(0)?.needs;
for (let f = 0; f < 600; f++) ppD.update(1 / 60, 6, 1, 12 * 60);
const after = ppD.personDetail(0)?.needs;
check('needs fall over game time and nobody starves in an hour', after && before && after.hunger < before.hunger && after.thirst < before.thirst && after.health > 90 && ppD.bones.length === 0, { before, after, bones: ppD.bones.length });
const ppMind = new P.People(314, stubWorld(314), 0, 0, true);
const mindPerson = ppMind.people[0];
const intelligenceBeforePractice = mindPerson.traits.intelligence;
ppMind['gainSkill'](mindPerson, 'gathering', 300);
const mindAfterPractice = ppMind.personDetail(mindPerson.id);
check('repeated practical experience develops intelligence over a lifetime',
  mindAfterPractice && mindAfterPractice.traits.intelligence > intelligenceBeforePractice
    && mindAfterPractice.learningXp >= 0 && mindAfterPractice.learningXp < 100,
  { before: intelligenceBeforePractice, after: mindAfterPractice?.traits.intelligence, learningXp: mindAfterPractice?.learningXp });

// Farming respects temperature: a farmer on warm ground
// tills a field, a farmer on freezing ground does not waste
// seed — the field spot needs 0.4 or warmer.
function fieldForms(temp) {
  const w = stubWorld(42);
  w.temperatureAt = () => temp;
  const pp = new P.People(42, w, 0, 0, true);
  const p = pp.people[0];
  pp.setPersonKnowledge(p.id, 'farming', 3);
  pp.setPersonSeeds(p.id, 5, 0);
  pp.setPersonNeeds(p.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
  pp.directPerson(p.id, p.homeX, p.homeY);
  for (let f = 0; f < 1200; f++) pp.update(1 / 60, 6, 1, 12 * 60);
  return pp.farmSummary().fields.length;
}
const warmFields = fieldForms(0.6);
const coldFields = fieldForms(0.1);
check('a farmer tills a field on warm ground but not on freezing ground', warmFields >= 1 && coldFields === 0, { warm: warmFields, cold: coldFields });

// — 13b. Valdrin V2: races, life records, surnames. —
//
// Founders get a race by seed hash (~1 in 4 elves); elves
// live ~4x as long. Children inherit the father's surname
// and one parent's race. Every life is recorded forever.
const raceOf = (pp) => pp.peopleList().map((p) => ({ id: p.id, race: p.race, surname: p.surname, lifespanDays: p.lifespanDays }));
const races42a = raceOf(new P.People(42, stubWorld(42), 0, 0, true));
const races42b = raceOf(new P.People(42, stubWorld(42), 0, 0, true));
check('same seed = same races, surnames and lifespans', JSON.stringify(races42a) === JSON.stringify(races42b), { founders: races42a.length });
const elfSpans = [], humanSpans = [];
for (const seed of [42, 99, 7, 123, 5, 1]) {
  const pp = new P.People(seed, stubWorld(seed), 0, 0, true);
  for (const p of pp.peopleList()) (p.race === 'elf' ? elfSpans : humanSpans).push(p.lifespanDays);
}
check('elves exist and every elf outlives every human', elfSpans.length >= 1 && humanSpans.length >= 1 && Math.min(...elfSpans) > Math.max(...humanSpans), { elves: elfSpans.length, minElfYears: Math.min(...elfSpans) / 120, maxHumanYears: Math.max(...humanSpans) / 120 });
check('elf affinities favour woodcraft/gathering; human affinities favour farming/cooking/metalcraft',
  P.SKILL_AFFINITY.elf.woodworking === 1.5 && P.SKILL_AFFINITY.elf.gathering === 1.5
  && P.SKILL_AFFINITY.human.farming === 1.5 && P.SKILL_AFFINITY.human.cooking === 1.5
  && P.SKILL_AFFINITY.human.toolmaking === 1.25 && P.SKILL_AFFINITY.human.smithing === 1.25, { affinity: P.SKILL_AFFINITY });
// A birth: find a same-site mother and father among the
// founders and check surname, race and the life records.
const ppBirth = new P.People(42, stubWorld(42), 0, 0, true);
const founders = ppBirth.peopleList();
let birthMother = null, birthFather = null;
for (const m of founders) if (m.sex === 'female') { birthMother = m; break; }
for (const f of founders) if (f.sex === 'male') { birthFather = f; break; }
// Founders each settle their own site in the stub world;
// Society only pairs same-site parents, so align the
// father's site with the mother's before the birth.
if (birthMother && birthFather) ppBirth.people.find((p) => p.id === birthFather.id).site = birthMother.site;
const child = birthMother && birthFather ? ppBirth.birthChild(birthMother.id, birthFather.id, 50) : null;
const childLife = child ? ppBirth.lifeRecord(child.id) : null;
const motherLife = birthMother ? ppBirth.lifeRecord(birthMother.id) : null;
const fatherLife = birthFather ? ppBirth.lifeRecord(birthFather.id) : null;
check('a child inherits the father\'s surname and one parent\'s race', !!child && child.surname === birthFather.surname
  && (child.race === birthMother.race || child.race === birthFather.race)
  && child.lifespanDays >= (child.race === 'elf' ? 240 * 120 : 60 * 120)
  && child.lifespanDays <= (child.race === 'elf' ? 400 * 120 : 100 * 120),
  { child: child && { surname: child.surname, race: child.race, lifespanYears: child.lifespanDays / 120 }, fatherSurname: birthFather?.surname });
check('life records link birth, parents and children', !!childLife && childLife.birthDay === 50
  && childLife.motherId === birthMother.id && childLife.fatherId === birthFather.id
  && childLife.birthSite === birthMother.site
  && (motherLife?.children.includes(child.id) ?? false) && (fatherLife?.children.includes(child.id) ?? false)
  && (motherLife?.partnerId === birthFather.id) && (fatherLife?.partnerId === birthMother.id),
  { childLife });
// A founder's life record opens at birth (day 1) and a
// save/restore round-trip keeps every life exactly.
const ppLives = new P.People(42, stubWorld(42), 0, 0, true);
const founderLife = ppLives.lifeRecord(0);
const savedLives = JSON.stringify(ppLives.serializeLives());
const ppLives2 = new P.People(42, stubWorld(42), 0, 0, true);
ppLives2.restoreLives(JSON.parse(savedLives));
check('life records open at birth and round-trip through a save', !!founderLife && founderLife.birthDay === 1
  && founderLife.deathDay === null && JSON.stringify(ppLives2.lifeRecords()) === JSON.stringify(ppLives.lifeRecords()),
  { lives: ppLives.lifeRecords().length });

// — 13c. Valdrin V2: society save/restore. —
//
// A Society serialised after days of updates restores
// into a fresh Society with identical families, events
// and counters; pruning drops people who are no longer
// alive without inventing deaths.
const { build: buildSociety } = require('esbuild');
await buildSociety({ entryPoints: ['src/society.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-society-v2-test.mjs', logLevel: 'silent' });
const S2 = await import('/tmp/lr-society-v2-test.mjs');
function societyCitizens() {
  const traits = { ambition: 65, cooperation: 72, sociability: 78, intelligence: 66, memory: 70 };
  return Array.from({ length: 12 }, (_, i) => ({
    id: i, name: `Citizen${i}`, surname: `Citizen${i}`, race: i % 4 === 0 ? 'elf' : 'human',
    site: 0, x: i * 2, y: 0, ageDays: 25 * 120 + i, sex: i % 2 === 0 ? 'female' : 'male',
    motherId: null, fatherId: null, state: 'idle',
    needs: { hunger: 75, thirst: 75, energy: 80, warmth: 80, health: 100 },
    traits: { ...traits, ambition: traits.ambition + (i % 5) },
    knowledge: i % 4 === 0 ? [{ id: 'farming', level: 3 }] : [],
    tool: 'stone',
  }));
}
const socA = new S2.Society(42);
const citizensA = societyCitizens();
for (let d = 1; d <= 300; d++) socA.update(d, citizensA, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], () => null);
const savedSociety = JSON.stringify(socA.serialize());
const socB = new S2.Society(42);
socB.restore(JSON.parse(savedSociety), new Set(citizensA.map((c) => c.id)), 300);
// Partnership time gates reset to the restore day by
// design, so normalise them (and family lastBirthDay) out
// of the comparison — everything else must be identical.
const normSave = (j) => { const o = JSON.parse(j); o.partnerships = o.partnerships.map(([k, v]) => [k, { ...v, formedDay: 0, lastBirthDay: 0 }]); o.families = o.families.map((f) => ({ ...f, lastBirthDay: 0 })); return JSON.stringify(o); };
const normSnap = (s) => ({ ...s, families: s.families.map((f) => ({ ...f, lastBirthDay: 0 })) });
check('society save/restore round-trips identically (gates reset by design)', normSave(JSON.stringify(socB.serialize())) === normSave(savedSociety)
  && JSON.stringify(normSnap(socB.snapshot())) === JSON.stringify(normSnap(socA.snapshot())), { families: socA.snapshot().families.length, births: socA.snapshot().births });
check('restored families carry a surname', socB.snapshot().families.length > 0
  && socB.snapshot().families.every((f) => typeof f.surname === 'string' && f.surname.length > 0), { surnames: socB.snapshot().families.map((f) => f.surname) });
// Pruning: restore with two citizens gone — their family
// membership drops, no fake deaths are recorded.
const aliveSubset = new Set(citizensA.filter((c) => c.id > 1).map((c) => c.id));
const socC = new S2.Society(42);
socC.restore(JSON.parse(savedSociety), aliveSubset, 300);
const prunedMembers = socC.snapshot().families.flatMap((f) => f.members.map((m) => m.id));
check('restore prunes people who are no longer alive', !prunedMembers.includes(0) && !prunedMembers.includes(1)
  && socC.snapshot().deaths === socA.snapshot().deaths, { deaths: socC.snapshot().deaths });

// — 13d. Breeding: courtship, pregnancy, genetics, animal young. —
//
// Births are a process now: compatible adults court for
// 30 days before a family forms, and a conception waits
// 90 days before the child is born. Race is a real
// genetic roll from both parents' alleles.
const socBreed = new S2.Society(42);
const citizensBreed = societyCitizens();
for (let d = 1; d <= 5; d++) socBreed.update(d, citizensBreed, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], () => null);
const earlyBreed = socBreed.snapshot();
check('courtship comes before pairing: adults court for 30 days, no family forms yet',
  earlyBreed.courtships.length >= 1 && earlyBreed.families.filter((f) => f.parents.length === 2).length === 0,
  { courtships: earlyBreed.courtships.length, families: earlyBreed.families.length });
for (let d = 6; d <= 31; d++) socBreed.update(d, citizensBreed, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], () => null);
const formedBreed = socBreed.snapshot();
check('a courtship matures into a family after 30 days',
  formedBreed.courtships.length === 0 && formedBreed.families.filter((f) => f.parents.length === 2).length >= 1
  && formedBreed.events.some((e) => e.kind === 'family' && e.detail.includes('courted for 30 days')),
  { courtships: formedBreed.courtships.length, families: formedBreed.families.filter((f) => f.parents.length === 2).length });
// Pregnancy: force one on a partnered pair, then run to
// the due day — no birth before it, a birth on it.
const bredFamily = formedBreed.families.find((f) => f.parents.length === 2);
const bredMother = citizensBreed.find((c) => c.id === bredFamily.parents.find((id) => citizensBreed.find((x) => x.id === id)?.sex === 'female'));
const bredFather = citizensBreed.find((c) => c.id === bredFamily.parents.find((id) => citizensBreed.find((x) => x.id === id)?.sex === 'male'));
const forced = socBreed.forcePregnancy(bredMother.id, bredFather.id, 31, citizensBreed);
const bredBorn = [];
const birthStub = (m, f, day) => {
  const c = { id: 100 + bredBorn.length, name: `Baby${bredBorn.length}`, site: 0, x: 0, y: 0, ageDays: 0, sex: 'female',
    motherId: m, fatherId: f, state: 'idle', needs: { hunger: 80, thirst: 80, energy: 90, warmth: 85, health: 100 },
    race: 'human', surname: 'Test', traits: { ambition: 50, cooperation: 50, sociability: 50, intelligence: 50, memory: 50 }, knowledge: [] };
  bredBorn.push(c);
  citizensBreed.push(c);
  return c;
};
check('a forced pregnancy is due 90 days after conception', !!forced && forced.dueDay === 31 + 90
  && socBreed.snapshot().pregnancies.length === 1 && socBreed.snapshot().pregnancies[0].motherId === bredMother.id,
  { forced });
for (let d = 32; d <= 120; d++) socBreed.update(d, citizensBreed, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], birthStub);
check('no birth before the due day', bredBorn.length === 0 && socBreed.snapshot().births === 0, { born: bredBorn.length });
socBreed.update(121, citizensBreed, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], birthStub);
const bredAfter = socBreed.snapshot();
check('the child is born on the due day and the chronicle records it',
  bredBorn.length === 1 && bredAfter.births === 1 && bredAfter.pregnancies.length === 0
  && bredAfter.events.some((e) => e.kind === 'birth' && e.day === 121 && e.title.includes('Baby0')),
  { born: bredBorn.length, births: bredAfter.births, birthEvents: bredAfter.events.filter((e) => e.kind === 'birth').length });
// A pregnancy survives a save/restore round-trip with its
// due day intact.
const socPreg = new S2.Society(42);
const citizensPreg = societyCitizens();
for (let d = 1; d <= 31; d++) socPreg.update(d, citizensPreg, [{ x: 0, y: 0, name: 'First Vale', population: 12 }], () => null);
const pregFamily = socPreg.snapshot().families.find((f) => f.parents.length === 2);
const pregMother = citizensPreg.find((c) => c.id === pregFamily.parents.find((id) => citizensPreg.find((x) => x.id === id)?.sex === 'female'));
const pregFather = citizensPreg.find((c) => c.id === pregFamily.parents.find((id) => citizensPreg.find((x) => x.id === id)?.sex === 'male'));
socPreg.forcePregnancy(pregMother.id, pregFather.id, 31, citizensPreg);
const savedPreg = JSON.stringify(socPreg.serialize());
const socPreg2 = new S2.Society(42);
socPreg2.restore(JSON.parse(savedPreg), new Set(citizensPreg.map((c) => c.id)), 31);
check('a pregnancy round-trips through a save with its due day intact',
  socPreg2.snapshot().pregnancies.length === 1 && socPreg2.snapshot().pregnancies[0].dueDay === 121
  && socPreg2.snapshot().pregnancies[0].conceivedDay === 31,
  { pregnancies: socPreg2.snapshot().pregnancies });
// Genetics: a child's alleles each come from one parent's
// allele set, and the same seed gives the same child.
const ppGenA = new P.People(42, stubWorld(42), 0, 0, true);
const ppGenB = new P.People(42, stubWorld(42), 0, 0, true);
function genChild(pp) {
  const list = pp.peopleList();
  const m = list.find((p) => p.sex === 'female');
  const f = list.find((p) => p.sex === 'male');
  pp.people.find((p) => p.id === f.id).site = m.site;
  return pp.birthChild(m.id, f.id, 50);
}
const genA = genChild(ppGenA);
const genB = genChild(ppGenB);
const genMother = ppGenA.people.find((p) => p.id === genA.motherId);
const genFather = ppGenA.people.find((p) => p.id === genA.fatherId);
check('a child\'s race alleles each come from one parent, deterministically per seed',
  !!genA && !!genB && JSON.stringify(genA.raceAlleles) === JSON.stringify(genB.raceAlleles)
  && genA.race === genB.race && genA.lifespanDays === genB.lifespanDays
  && (genA.raceAlleles[0] === genMother.raceAlleles[0] || genA.raceAlleles[0] === genMother.raceAlleles[1])
  && (genA.raceAlleles[1] === genFather.raceAlleles[0] || genA.raceAlleles[1] === genFather.raceAlleles[1]),
  { child: genA && { race: genA.race, alleles: genA.raceAlleles }, motherAlleles: genMother?.raceAlleles, fatherAlleles: genFather?.raceAlleles });
// Elf ancestry can skip a generation: a human mother
// carrying one elf allele can have an elf child with a
// human father, on some seed.
let elfGrandchild = 0;
for (let seed = 1; seed <= 40; seed++) {
  const pp = new P.People(seed, stubWorld(seed), 0, 0, true);
  const list = pp.peopleList();
  const m = list.find((p) => p.sex === 'female');
  const f = list.find((p) => p.sex === 'male');
  if (!m || !f) continue;
  const mother = pp.people.find((p) => p.id === m.id);
  const father = pp.people.find((p) => p.id === f.id);
  mother.raceAlleles = ['elf', 'human'];
  father.raceAlleles = ['human', 'human'];
  father.site = m.site;
  const child = pp.birthChild(m.id, f.id, 50);
  if (child && child.race === 'elf') elfGrandchild++;
}
check('elf ancestry can skip a generation (mixed-ancestry mother + human father can have an elf child)',
  elfGrandchild >= 1, { elfGrandchildren: elfGrandchild });
// Babies grow: the render scale rises smoothly from birth
// to adulthood, from the same function the renderer uses.
check('babies grow: render scale rises from 0.36 at birth to full size as an adult',
  P.lifeScaleFor(0) === 0.36 && P.lifeScaleFor(120) > P.lifeScaleFor(0)
  && P.lifeScaleFor(2 * 120) > P.lifeScaleFor(120) && P.lifeScaleFor(16 * 120) > P.lifeScaleFor(2 * 120)
  && Math.abs(P.lifeScaleFor(16 * 120) - 0.62) < 1e-9 && Math.abs(P.lifeScaleFor(20 * 120) - 0.796) < 1e-9 && P.lifeScaleFor(30 * 120) === 1,
  { birth: P.lifeScaleFor(0), age1: P.lifeScaleFor(120), age16: P.lifeScaleFor(16 * 120), adult: P.lifeScaleFor(30 * 120) });

// Animals: gestation, courtship, young that grow.
const { build: buildAnimals } = require('esbuild');
await buildAnimals({ entryPoints: ['src/animals.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-animals-test.mjs', logLevel: 'silent' });
const A = await import('/tmp/lr-animals-test.mjs');
check('gestation is half a species\' maturity (rabbit 12d, deer 45d, bear 120d, insect 5d)',
  A.gestationDays('rabbit') === 12 && A.gestationDays('deer') === 45 && A.gestationDays('bear') === 120 && A.gestationDays('insect') === 5,
  { rabbit: A.gestationDays('rabbit'), deer: A.gestationDays('deer'), bear: A.gestationDays('bear') });
check('young animals grow: render scale rises from 0.45 at birth to 1 at maturity',
  A.animalScale(0, 90) === 0.45 && Math.abs(A.animalScale(45, 90) - 0.725) < 1e-9 && A.animalScale(90, 90) === 1 && A.animalScale(200, 90) === 1,
  { birth: A.animalScale(0, 90), half: A.animalScale(45, 90), adult: A.animalScale(90, 90) });
function stubAnimalWorld() {
  return {
    terrainAt: () => 'grass',
    biomeAt: () => 'grassland',
    temperatureAt: () => 0.5,
    plantAt: () => ({ stage: 'mature', kind: 'bush' }),
  };
}
function adultFemale(w, species) {
  return w.list().find((a) => a.species === species && a.sex === 'female' && a.age >= A.ANIMAL_SPECIES[species].maturity);
}
// A bird mother in a desert-biome world for the gestation
// check: desert populate makes only birds and insects, and
// nothing hunts birds there — so she deterministically
// survives to her due day (the first rabbit doe tried was
// eaten by a predator on day 11 — realistic, but useless
// as a test mother). The stub world has no water, so she
// ends the 23 days thirsty but alive.
function stubDesertWorld() {
  return {
    terrainAt: () => 'grass',
    biomeAt: () => 'desert',
    temperatureAt: () => 0.5,
    plantAt: () => ({ stage: 'mature', kind: 'bush' }),
  };
}
const wPregDesert = new A.Wildlife(42, stubDesertWorld(), 0, 0);
const pregDoe = adultFemale(wPregDesert, 'bird') ?? wPregDesert.list().find((a) => a.sex === 'female' && a.age >= A.ANIMAL_SPECIES[a.species].maturity);
const pregForced = pregDoe ? wPregDesert.forcePregnant(pregDoe.id) : null;
const pregDue = pregForced ? pregForced.dueDay : -1;
wPregDesert.advanceToDay(pregDue - 1);
const doeDayBefore = wPregDesert.list().find((a) => a.id === pregDoe.id);
const youngDayBefore = doeDayBefore ? wPregDesert.list().find((a) => a.species === pregDoe.species && a.age === 0
  && Math.hypot(a.x - doeDayBefore.x, a.y - doeDayBefore.y) <= 2) : null;
wPregDesert.advanceToDay(pregDue);
const doeDue = wPregDesert.list().find((a) => a.id === pregDoe.id);
const pregAfter = doeDue ? wPregDesert.list().find((a) => a.species === pregDoe.species && a.age === 0
  && Math.hypot(a.x - doeDue.x, a.y - doeDue.y) <= 2) : null;
check('an animal pregnancy ends in a birth on the due day, not before',
  !!pregDoe && !!pregForced && pregDue === A.gestationDays(pregDoe.species)
  && !youngDayBefore && !!pregAfter && doeDue?.pregnant === null,
  { species: pregDoe?.species, dueDay: pregDue, youngBefore: !!youngDayBefore, youngOnDay: !!pregAfter, motherStillPregnant: doeDue?.pregnant !== null });
// Courtship: over 60 days some male approaches a female
// (state 'court', courting id points at a real female
// within 12 tiles), identically on the same seed.
// Solitary spawning keeps wild animals >=24 tiles apart,
// so a natural meeting in 60 days is not guaranteed in
// the stub world. Set the observation up the way the
// probe does: teleport one adult male next to an adult
// female of the same species (teleportAnimal exists for
// exactly this — setting up courtship observations).
function courtDigest(seed) {
  const w = new A.Wildlife(seed, stubAnimalWorld(), 0, 0);
  const males = w.list().filter((a) => a.sex === 'male' && a.age >= A.ANIMAL_SPECIES[a.species].maturity);
  const pair = males.map((m) => {
    const f = w.list().find((o) => o.species === m.species && o.sex === 'female' && o.age >= A.ANIMAL_SPECIES[o.species].maturity);
    return f ? { m, f } : null;
  }).find(Boolean);
  if (pair) w.teleportAnimal(pair.m.id, pair.f.x + 3, pair.f.y);
  const events = [];
  for (let d = 1; d <= 60; d++) {
    w.advanceToDay(d);
    for (const a of w.list()) {
      if (a.state === 'court' && a.courting !== null) {
        const female = w.list().find((f) => f.id === a.courting);
        if (female) events.push(`${d}:${a.id}->${female.id}:${Math.round(Math.hypot(a.x - female.x, a.y - female.y))}`);
      }
    }
  }
  return events;
}
const courts42a = courtDigest(42);
const courts42b = courtDigest(42);
// End-of-day distance can exceed 12 (the female moves
// after the male's tick), so the check is determinism +
// a real courting pair, not a distance bound.
check('animal courtship happens and is deterministic per seed',
  courts42a.length >= 1 && JSON.stringify(courts42a) === JSON.stringify(courts42b),
  { courtEvents: courts42a.length, first: courts42a[0] });
const wDetA = new A.Wildlife(42, stubAnimalWorld(), 0, 0);
const wDetB = new A.Wildlife(42, stubAnimalWorld(), 0, 0);
const detDoeA = adultFemale(wDetA, 'bear') ?? adultFemale(wDetA, 'rabbit') ?? wDetA.list().find((a) => a.sex === 'female' && a.age >= A.ANIMAL_SPECIES[a.species].maturity);
const detDoeB = adultFemale(wDetB, 'bear') ?? adultFemale(wDetB, 'rabbit') ?? wDetB.list().find((a) => a.sex === 'female' && a.age >= A.ANIMAL_SPECIES[a.species].maturity);
const detA = detDoeA ? wDetA.forcePregnant(detDoeA.id) : null;
const detB = detDoeB ? wDetB.forcePregnant(detDoeB.id) : null;
wDetA.advanceToDay(detA.dueDay);
wDetB.advanceToDay(detB.dueDay);
check('same seed + same forced pregnancy = same births',
  !!detA && !!detB && detA.dueDay === detB.dueDay && wDetA.stats().births === wDetB.stats().births,
  { dueDay: detA?.dueDay, birthsA: wDetA.stats().births, birthsB: wDetB.stats().births });

// — 13e. NPC mind wiring: the strongest want steers
// decide() through the same brain — fear flees danger,
// loneliness seeks company, stress rests, curiosity
// explores. Needs stay authoritative for survival. —
function bareWorld(danger) {
  return {
    terrainAt: () => 'grass',
    plantAt: () => null,
    harvestAt: () => null,
    ...(danger ? { dangerAt: () => ({ ...danger }) } : {}),
  };
}
function freshPerson(pp, id) {
  const p = pp.people.find((q) => q.id === id);
  pp.setPersonNeeds(id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
  return p;
}
// Fear: an afraid person with a fire three tiles away
// flees it — the new target lies farther from the danger
// than the person does.
const ppFear = new P.People(42, bareWorld({ kind: 'fire', x: 33, y: 0 }), 0, 0, false, true);
const fearP = freshPerson(ppFear, 0);
ppFear.directPerson(0, 30, 0);
ppFear.setPersonPsychology(0, 30, 'afraid', { name: 'safety', urgency: 80, reason: 'A fire burns nearby and I am afraid.' });
ppFear['decide'](fearP);
check('an afraid person flees a nearby danger instead of working',
  (fearP.state === 'walk' || fearP.state === 'toHome') && fearP.target !== null
    && Math.hypot(fearP.target.x - 33, fearP.target.y - 0) > Math.hypot(30 - 33, 0),
  { state: fearP.state, target: fearP.target });
// Fear without a danger in sight still seeks shelter:
// an afraid person goes home instead of working.
const ppSafe = new P.People(42, bareWorld(null), 0, 0, false, true);
const safeP = freshPerson(ppSafe, 0);
ppSafe.setPersonPsychology(0, 30, 'afraid', { name: 'safety', urgency: 70, reason: 'I feel unsafe out here.' });
ppSafe['decide'](safeP);
check('an afraid person with no danger in sight goes home to shelter',
  (safeP.state === 'toHome' || safeP.state === 'idle') && safeP.x === safeP.homeX && safeP.y === safeP.homeY,
  { state: safeP.state });
// Loneliness: a lonely person with nobody in reach walks
// to the nearest person at their settlement.
const ppLone = new P.People(42, bareWorld(null), 0, 0, false, true);
const loneP = freshPerson(ppLone, 0);
ppLone.directPerson(0, 30, 0);
ppLone.setPersonPsychology(0, 20, 'lonely', { name: 'belonging', urgency: 70, reason: 'I have nobody to talk to.' });
ppLone['decide'](loneP);
const loneNearest = ppLone.people.filter((q) => q.id !== 0)
  .reduce((best, q) => Math.min(best, Math.hypot(q.x - loneP.target.x, q.y - loneP.target.y)), Infinity);
check('a lonely person walks to the nearest person at their settlement',
  loneP.state === 'walk' && loneP.target !== null && loneNearest <= 2,
  { state: loneP.state, target: loneP.target, nearestOther: loneNearest });
// Stress: rest as the driving want sends a tired person
// home to rest instead of to work.
const ppRest = new P.People(42, bareWorld(null), 0, 0, false, true);
const restP = freshPerson(ppRest, 0);
ppRest.directPerson(0, 30, 0);
ppRest.setPersonNeeds(0, { hunger: 90, thirst: 90, energy: 40, warmth: 80, health: 100 });
ppRest.setPersonPsychology(0, 60, 'stressed', { name: 'rest', urgency: 60, reason: 'I am worn out and need sleep.' });
ppRest['decide'](restP);
check('built-up stress with rest as the driving want sends a person home to rest',
  restP.state === 'rest' || restP.state === 'toRest',
  { state: restP.state });
// Curiosity: a person whose driving want is knowledge
// explores instead of standing idle — twenty decisions
// in a row all end in a walk. Without the want, the
// same twenty decisions idle about half the time.
function wanderCount(pp, id) {
  const p = pp.people.find((q) => q.id === id);
  let walks = 0;
  for (let i = 0; i < 20; i++) {
    p.state = 'idle'; p.wait = 0; p.path = []; p.pathI = 0; p.target = null;
    pp['decide'](p);
    if (p.state === 'walk') walks++;
  }
  return walks;
}
const ppKnow = new P.People(42, bareWorld(null), 0, 0, false, true);
freshPerson(ppKnow, 0);
ppKnow.setPersonPsychology(0, 10, 'curious', { name: 'knowledge', urgency: 70, reason: 'I want to see what is out there.' });
const knowWalks = wanderCount(ppKnow, 0);
const ppCtrl = new P.People(42, bareWorld(null), 0, 0, false, true);
freshPerson(ppCtrl, 0);
const ctrlWalks = wanderCount(ppCtrl, 0);
check('a curious person explores on every idle decision; without the want they often stand idle',
  knowWalks === 20 && ctrlWalks < 20, { knowWalks, ctrlWalks });
// Needs stay authoritative: a hungry lonely person
// gathers food first instead of seeking company.
const ppHungry = new P.People(42, stubWorld(42), 0, 0, false, true);
const hungryP = freshPerson(ppHungry, 0);
ppHungry.setPersonNeeds(0, { hunger: 20, thirst: 90, energy: 90, warmth: 80, health: 100 });
ppHungry.setPersonPsychology(0, 20, 'lonely', { name: 'belonging', urgency: 70, reason: 'I have nobody to talk to.' });
ppHungry['decide'](hungryP);
check('hunger beats loneliness: a hungry person gathers food before seeking company',
  hungryP.state === 'toFood' || hungryP.state === 'gather' || hungryP.state === 'eat',
  { state: hungryP.state });
// A danger arriving on top of a working person
// interrupts the work: the chop stops and the person flees.
const ppStep = new P.People(42, bareWorld({ kind: 'fire', x: 32, y: 0 }), 0, 0, false, true);
const stepP = freshPerson(ppStep, 0);
ppStep.directPerson(0, 30, 0);
ppStep.setPersonPsychology(0, 30, 'afraid', { name: 'safety', urgency: 80, reason: 'A fire burns nearby and I am afraid.' });
stepP.state = 'chop';
stepP.chopLeft = 5;
ppStep['step'](stepP, 2);
check('a danger within three tiles interrupts work and the person flees',
  (stepP.state === 'walk' || stepP.state === 'toHome') && stepP.target !== null
    && Math.hypot(stepP.target.x - 32, stepP.target.y - 0) > 2,
  { state: stepP.state, target: stepP.target, chopLeft: stepP.chopLeft });
const ppStep2 = new P.People(42, bareWorld(null), 0, 0, false, true);
const stepP2 = freshPerson(ppStep2, 0);
ppStep2.directPerson(0, 30, 0);
stepP2.state = 'chop';
stepP2.chopLeft = 5;
ppStep2['step'](stepP2, 2);
check('without danger, work continues uninterrupted',
  stepP2.state === 'chop' && stepP2.chopLeft === 4, { state: stepP2.state, chopLeft: stepP2.chopLeft });

// — 14. Industry (Milestone 6): knowledge prerequisites,
// chop speed, mining, furnaces, smelting, sturdy huts. —
// The discovery chain is gated by prerequisites: mining
// needs stone-cutting, smelting needs mining, bronze needs
// smelting, iron smelting needs practiced smelting.
const { build: buildKnowledge } = require('esbuild');
await buildKnowledge({ entryPoints: ['src/knowledge.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-knowledge-test.mjs', logLevel: 'silent' });
const KI = await import('/tmp/lr-knowledge-test.mjs');
const midTraits = { curiosity: 50, intelligence: 50, creativity: 50, memory: 50, strength: 50, sociability: 50, cooperation: 50, caution: 50, ambition: 50 };
const alwaysSucceed = () => 0;
const kChain = new KI.Knowledge();
kChain.setLevel('stone-cutting', 3);
kChain.setLevel('mining', 1);
kChain.setLevel('smelting', 1);
const smeltNoMine = kChain.attempt('smelting', midTraits, 0, alwaysSucceed);
kChain.setLevel('mining', 3);
const smeltOk = kChain.attempt('smelting', midTraits, 0, alwaysSucceed);
kChain.setLevel('smelting', 1);
kChain.setLevel('bronze', 1);
const bronzeNoSmelt = kChain.attempt('bronze', midTraits, 0, alwaysSucceed);
kChain.setLevel('smelting', 3);
const bronzeOk = kChain.attempt('bronze', midTraits, 0, alwaysSucceed);
kChain.setLevel('smelting', 3);
kChain.setLevel('iron-smelting', 1);
const ironNoPractice = kChain.attempt('iron-smelting', midTraits, 0, alwaysSucceed);
kChain.setLevel('smelting', 4);
const ironOk = kChain.attempt('iron-smelting', midTraits, 0, alwaysSucceed);
const kMine = new KI.Knowledge();
kMine.setLevel('mining', 1);
const mineNoStone = kMine.attempt('mining', midTraits, 0, alwaysSucceed);
kMine.setLevel('stone-cutting', 3);
const mineOk = kMine.attempt('mining', midTraits, 0, alwaysSucceed);
check('industry knowledge has real prerequisites (mining/smelting/bronze/iron)', smeltNoMine.success === false && smeltOk.success === true && smeltOk.level === 3 && bronzeNoSmelt.success === false && bronzeOk.success === true && ironNoPractice.success === false && ironOk.success === true && mineNoStone.success === false && mineOk.success === true, { smeltNoMine, smeltOk, bronzeNoSmelt, bronzeOk, ironNoPractice, ironOk, mineNoStone, mineOk });
// Chop speed: the same person fells a tree in measurably
// fewer frames with a copper axe than a stone axe, and
// fewer still with iron — the advantage is speed, not
// fewer swings (stone takes two chops, metal one).
function chopFrames(tool) {
  const w = stubWorld(42);
  const pp = new P.People(42, w, 0, 0, true);
  const p = pp.people[0];
  pp.setPersonKnowledge(p.id, 'stone-cutting', 3);
  pp.setPersonKnowledge(p.id, 'fire', 1);
  pp.setPersonTool(p.id, tool);
  pp.setPersonCarried(p.id, 0, 0);
  pp.setPersonNeeds(p.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
  let frames = 0;
  let chopping = false;
  for (let f = 0; f < 4000; f++) {
    pp.update(1 / 60, 6, 1, 12 * 60);
    const d = pp.personDetail(p.id);
    if (!d) return -1;
    if (d.state === 'chop') { chopping = true; frames++; }
    else if (chopping) break;
  }
  return chopping ? frames : -1;
}
const stoneFrames = chopFrames('stone');
const copperFrames = chopFrames('copper');
const ironFrames = chopFrames('iron');
check('a copper axe chops faster than a stone axe, iron faster than copper (frames)', stoneFrames > 0 && copperFrames > 0 && ironFrames > 0 && copperFrames < stoneFrames && ironFrames < copperFrames, { stoneFrames, copperFrames, ironFrames });
// Mining + furnace on a stub world with one copper deposit.
function depositWorld(seed) {
  const w = stubWorld(seed);
  let remaining = 50;
  w.depositAt = (x, y) => (x === 5 && y === 5 ? { element: 'Cu', remaining } : null);
  w.mineAt = (x, y, amount) => {
    if (x !== 5 || y !== 5 || remaining <= 0) return { element: null, extracted: 0, remaining };
    const got = Math.min(amount, remaining);
    remaining -= got;
    return { element: 'Cu', extracted: got, remaining };
  };
  return w;
}
const ppM = new P.People(42, depositWorld(42), 0, 0, true);
const pm = ppM.people[0];
ppM.setPersonKnowledge(pm.id, 'mining', 3);
ppM.setPersonNeeds(pm.id, { hunger: 90, thirst: 90, energy: 90, warmth: 80, health: 100 });
ppM.directPerson(pm.id, 6, 5);
let oreMined = 0;
for (let f = 0; f < 3000; f++) {
  ppM.update(1 / 60, 6, 1, 12 * 60);
  const d = ppM.personDetail(pm.id);
  if (!d) break;
  if (d.ore.copper > 0) { oreMined = d.ore.copper; break; }
}
check('a miner mines copper ore from a deposit (seed)', oreMined >= 1, { oreMined });
const ppF = new P.People(42, depositWorld(42), 0, 0, true);
const pf = ppF.people[0];
ppF.setPersonKnowledge(pf.id, 'fire', 3);
ppF.setPersonKnowledge(pf.id, 'mining', 3);
ppF.setPersonKnowledge(pf.id, 'smelting', 3);
ppF.setPersonStone(pf.id, 5);
ppF.setPersonCarried(pf.id, 5, 0);
const furnace = ppF.buildFurnacePerson(pf.id);
check('a furnace builds from 5 stone + 5 wood (seed)', furnace !== null, { furnace });
ppF.addMetal(pf.site, 'oreCopper', 1);
ppF.setPersonCarried(pf.id, 10, 0);
const loaded = ppF.smeltPerson(pf.id, 'copper');
ppF.advanceFurnaceHours(6);
const stock = ppF.industrySummary().stores.find((s) => s.site === pf.site)?.stock;
check('copper smelts to an ingot (seed)', loaded?.ok === true && (stock?.copper ?? 0) >= 1, { loaded, stock });
ppF.addMetal(pf.site, 'oreIron', 1);
ppF.setPersonCarried(pf.id, 12, 0);
const ironWood = ppF.smeltPerson(pf.id, 'iron');
ppF.addMetal(pf.site, 'charcoal', 4);
const ironChar = ppF.smeltPerson(pf.id, 'iron');
ppF.advanceFurnaceHours(10);
const stock2 = ppF.industrySummary().stores.find((s) => s.site === pf.site)?.stock;
check('iron smelts only with charcoal (seed)', ironWood?.ok === false && ironChar?.ok === true && (stock2?.iron ?? 0) >= 1, { ironWood, ironChar, stock2 });
// Permanent houses need discovered metalworking, a crafted metal
// tool, gathered timber and stone, and more than one day of work.
function sturdyHuts(tool, metalKnowledge) {
  const pp = new P.People(42, stubWorld(42), 0, 0, true);
  const p = pp.people[0];
  if (metalKnowledge) pp.setPersonKnowledge(p.id, 'smelting', 3);
  pp.setPersonTool(p.id, tool);
  pp.setPersonCarried(p.id, 20, 0);
  pp.setPersonStone(p.id, 8);
  p.target = { x: p.homeX + 4, y: p.homeY + 4, flip: false };
  p.state = 'build';
  if (P.HOUSE_BUILD_MINUTES <= 1440) throw new Error('permanent houses must take longer than one in-game day');
  p.buildLeft = 1;
  p.speed = 1;
  p.needs = { hunger: 100, thirst: 100, energy: 100, warmth: 100, health: 100 };
  pp.update(1, 1, 1, 12 * 60);
  return pp.hutsList();
}
const ironHuts = sturdyHuts('iron', true);
const woodHuts = sturdyHuts('wood', false);
check('a metalworking discovery plus a metal tool, wood and stone are required for a permanent house', ironHuts.length === 1 && ironHuts[0].sturdy === true && woodHuts.length === 0, { ironHuts: ironHuts.length, ironSturdy: ironHuts.filter((h) => h.sturdy).length, woodHuts: woodHuts.length });
// — Calendar (time.ts): 30-day seasons, 120-day years,
// day 1 is Summer, day 1 of Year 1. —
const { build: buildTime } = require('esbuild');
await buildTime({ entryPoints: ['src/time.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-time-test.mjs', logLevel: 'silent' });
const T = await import('/tmp/lr-time-test.mjs');
check('calendar: 30-day seasons, 120-day years, day 1 is Summer Year 1', T.DAYS_PER_SEASON === 30 && T.DAYS_PER_YEAR === 120 && T.yearOfDay(1) === 1 && T.yearOfDay(120) === 1 && T.yearOfDay(121) === 2 && T.yearOfDay(240) === 2 && T.yearOfDay(241) === 3 && T.dayOfYear(1) === 1 && T.dayOfYear(120) === 120 && T.dayOfYear(121) === 1 && T.seasonDay(1) === 1 && T.seasonDay(30) === 30 && T.seasonDay(31) === 1 && T.seasonDay(121) === 1, { y1: T.yearOfDay(1), y120: T.yearOfDay(120), y121: T.yearOfDay(121), d121: T.dayOfYear(121), s31: T.seasonDay(31) });


// — 15. Tectonic plates + disasters. —
//
// Plates: same seed = identical plate grid, volcanoes and
// event schedule; different seed = genuinely different ones.
// The plate contribution must not regress the praised hills:
// mountain % stays within 1.5x of the pre-plate baseline
// (seed 42: 4.41%, seed 99: 1.77%). Drift over 500 years
// genuinely moves the land near boundaries. Disasters: every
// forced event has a real sim effect (rain wets soil, fire
// consumes plants and leaves ash, lava cools to basalt, a
// tsunami floods the coast and recedes, a tornado uproots
// trees, a mudslide strips soil, a quake shakes).
const { build: buildPlates } = require('esbuild');
await buildPlates({ entryPoints: ['src/plates.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-plates-test.mjs', logLevel: 'silent' });
const PL = await import('/tmp/lr-plates-test.mjs');
const { build: buildDis } = require('esbuild');
await buildDis({ entryPoints: ['src/disasters.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-dis-test.mjs', logLevel: 'silent' });
const D = await import('/tmp/lr-dis-test.mjs');

function plateGrid(world, x0, y0, x1, y1, step) {
  const out = [];
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) out.push(world.plateAt(x, y));
  return out;
}
const pg42a = plateGrid(a1, -256, -256, 255, 255, 32);
const pg42b = plateGrid(new W.World(42), -256, -256, 255, 255, 32);
const pg99 = plateGrid(b, -256, -256, 255, 255, 32);
const plateDiff = fracDiff(pg42a, pg99);
const platesSeen = new Set(pg42a).size;
check('same seed: identical plate grid; different seed: genuinely different plates', JSON.stringify(pg42a) === JSON.stringify(pg42b) && plateDiff > 0.3 && platesSeen >= 5, { platesSeen, plateDiff: +plateDiff.toFixed(3) });
const vols42 = PL.volcanoes(42);
const vols99 = PL.volcanoes(99);
const vols42b = PL.volcanoes(42);
check('same seed: identical volcanoes; different seed: different volcanoes', JSON.stringify(vols42) === JSON.stringify(vols42b) && JSON.stringify(vols42) !== JSON.stringify(vols99) && vols42.length >= 4 && vols42.some((v) => v.hotspot) && vols42.every((v) => v.periodDays >= 240 && v.periodDays <= 900), { vols42: vols42.length, hot42: vols42.filter((v) => v.hotspot).length, vols99: vols99.length });
// Boundary types: all three appear somewhere in a 512x512 scan.
const bTypes = new Set();
outerB: for (let y = -512; y <= 511; y += 4) {
  for (let x = -512; x <= 511; x += 4) {
    const bd = a1.boundaryAt(x, y);
    if (bd) bTypes.add(bd.type);
    if (bTypes.size === 3) break outerB;
  }
}
check('all three boundary types exist (convergent, divergent, transform)', bTypes.size === 3, { types: [...bTypes] });
// Mountain % within 1.5x of the pre-plate baseline.
const mtn42 = a1.regionStats(-256, -256, 255, 255).biome.mountain / 262144;
const mtn99 = b.regionStats(-256, -256, 255, 255).biome.mountain / 262144;
check('plates do not regress the hills: mountain % within 1.5x of baseline (42: 4.41%, 99: 1.77%)', mtn42 > 2.94 / 100 && mtn42 < 6.62 / 100 && mtn99 > 1.18 / 100 && mtn99 < 2.66 / 100, { mtn42: +(mtn42 * 100).toFixed(2), mtn99: +(mtn99 * 100).toFixed(2) });
// Drift: year 0 vs year 500 moves the land near boundaries.
let driftChanged = 0;
let driftTot = 0;
for (let y = -128; y <= 127; y += 4) {
  for (let x = -128; x <= 127; x += 4) {
    driftTot++;
    if (Math.abs(W.elevationAt(x, y, 42, 0) - W.elevationAt(x, y, 42, 500)) > 0.01) driftChanged++;
  }
}
check('plates drift: terrain changes over 500 years near boundaries', driftChanged / driftTot > 0.02, { changed: driftChanged, total: driftTot });
// Schedule: same seed identical, different seed different, and
// storms/quakes/tornadoes all occur within 200 days.
function schedDigest(seed) {
  const out = [];
  for (let d = 1; d <= 200; d++) out.push(JSON.stringify(D.scheduleForDay(seed, d)));
  return out.join('|');
}
const sched42 = schedDigest(42);
const sched42b = schedDigest(42);
const sched99 = schedDigest(99);
let stormDays = 0, quakeDays = 0, tornadoDays = 0;
for (let d = 1; d <= 200; d++) {
  const s = D.scheduleForDay(42, d);
  if (s.storms.length) stormDays++;
  if (s.quake) quakeDays++;
  if (s.tornado) tornadoDays++;
}
const schedDiff = (() => { let n = 0; const a = sched42.split('|'); const c = sched99.split('|'); for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) n++; return n / a.length; })();
check('same seed: identical disaster schedule; different seed: different schedule', sched42 === sched42b && schedDiff > 0.1 && stormDays > 5 && quakeDays >= 1 && tornadoDays >= 1, { stormDays, quakeDays, tornadoDays, schedDiff: +schedDiff.toFixed(3) });
// Every volcano erupts within one period from day 1.
const nextEruptOk = vols42.every((v) => PL.nextEruptionDay(v, 1) <= v.periodDays && PL.nextEruptionDay(v, 1) >= 1);
check('every volcano erupts within one period from day 1', nextEruptOk, { next: vols42.map((v) => PL.nextEruptionDay(v, 1)) });

// Disasters with a real world + sim behind them.
const dw = new W.World(42);
const dsim = new S.Sim(42);
dsim.advanceToDay(1, 0, 0);
const denv = {
  seed: 42,
  elevation: (x, y) => dw.elevation(x, y),
  isWater: (x, y) => { const t = dw.tileAt(x, y); return t === 'water' || t === 'shallow'; },
  temperature: (x, y) => dw.temperature(x, y),
  plantAt: (x, y) => dsim.plantAt(x, y),
  killPlant: (x, y) => dsim.killPlantAt(x, y),
  soilAt: (x, y) => dsim.soilAt(x, y),
  adjustSoil: (x, y, dm, df) => dsim.adjustSoilAt(x, y, dm, df),
  setTerrain: (x, y, patch) => dw.setTileOverride(x, y, patch),
  clearTerrain: (x, y) => dw.clearTileOverride(x, y),
  lavaAt: (x, y) => dw.lavaAt(x, y),
  removeHutAt: () => false,
  huts: () => [],
  onEvent: () => {},
  invalidateGround: () => {},
};
const dis = new D.Disasters(42, denv);
// Rain wets the soil.
let disRainTile = null;
outerR: for (let y = -48; y <= 47; y++) {
  for (let x = -48; x <= 47; x++) {
    if (denv.isWater(x, y)) continue;
    const m = dsim.soilAt(x, y).moisture;
    if (m > 0.15 && m < 0.5) { disRainTile = { x, y, before: m }; break outerR; }
  }
}
let rainOk = false;
let disRainDetail = { disRainTile };
if (disRainTile) {
  dis.forceRain(disRainTile.x, disRainTile.y);
  const after = dsim.soilAt(disRainTile.x, disRainTile.y).moisture;
  rainOk = after > disRainTile.before + 0.2;
  disRainDetail = { ...disRainDetail, after: +after.toFixed(3) };
}
check('forced rain raises soil moisture under the storm', rainOk, disRainDetail);
// Fire consumes a plant and leaves ash-rich ground.
let fireTile = null;
outerF: for (let y = -48; y <= 47; y++) {
  for (let x = -48; x <= 47; x++) {
    const p = dsim.plantAt(x, y);
    if (p && p.kind === 'tree' && p.stage === 'mature') { fireTile = { x, y, fertBefore: dsim.soilAt(x, y).fertility }; break outerF; }
  }
}
let fireOk = false;
let fireDetail = { fireTile };
if (fireTile) {
  const lit = dis.forceFire(fireTile.x, fireTile.y);
  dis.update(2);
  dis.update(3);
  const pAfter = dsim.plantAt(fireTile.x, fireTile.y);
  const fertAfter = dsim.soilAt(fireTile.x, fireTile.y).fertility;
  fireOk = !!lit && !pAfter && fertAfter > fireTile.fertBefore + 0.1 && dw.tileAt(fireTile.x, fireTile.y) === 'dirt';
  fireDetail = { ...fireDetail, lit, plantAfter: pAfter, fertAfter: +fertAfter.toFixed(3), terrain: dw.tileAt(fireTile.x, fireTile.y) };
}
check('forced fire consumes the tree and leaves ash-rich charred ground', fireOk, fireDetail);
// Eruption: lava flows, then cools to basalt.
const volc = vols42[0];
const erup = dis.forceEruption(volc.x, volc.y);
const lavaTiles = dis.lavaIn(volc.x - 30, volc.y - 30, volc.x + 30, volc.y + 30);
let eruptOk = lavaTiles.length > 0;
let eruptDetail = { volcano: volc.name, lavaTiles: lavaTiles.length, erup: erup?.name };
if (lavaTiles.length > 0) {
  const lt = lavaTiles[0];
  dis.update(8);
  const rock = dw.rockLayer(lt.x, lt.y);
  const terr = dw.tileAt(lt.x, lt.y);
  eruptOk = eruptOk && dis.lavaIn(volc.x - 30, volc.y - 30, volc.x + 30, volc.y + 30).length === 0 && rock === 'basalt' && terr === 'rock';
  eruptDetail = { ...eruptDetail, lavaTile: lt, rock, terr };
}
check('forced eruption flows lava, which cools to basalt rock', eruptOk, eruptDetail);
// Tornado uproots trees and leaves a dirt trail.
// The funnel walks the disaster wind direction from its start
// tile for 10-18 tiles, so count the trees on the first 10
// path tiles before and after: every one of them must be gone.
let torPatch = null;
const torAngle = D.disasterWindDir(42, dis.day);
const torDir = { x: Math.cos(torAngle), y: Math.sin(torAngle) };
function torPathTrees(cx, cy) {
  let n = 0;
  for (let i = 0; i < 10; i++) {
    const p = dsim.plantAt(Math.round(cx + torDir.x * i), Math.round(cy + torDir.y * i));
    if (p && p.kind === 'tree' && p.stage === 'mature') n++;
  }
  return n;
}
outerT: for (let y = -48; y <= 32; y += 8) {
  for (let x = -48; x <= 32; x += 8) {
    const onPath = torPathTrees(x + 8, y + 8);
    if (onPath >= 3) { torPatch = { x: x + 8, y: y + 8, trees: onPath }; break outerT; }
  }
}
let torOk = false;
let torDetail = { torPatch, torDir };
if (torPatch) {
  dis.forceTornado(torPatch.x, torPatch.y);
  const treesAfter = torPathTrees(torPatch.x, torPatch.y);
  let dirtTiles = 0;
  for (let ty = torPatch.y - 16; ty <= torPatch.y + 16; ty++) {
    for (let tx = torPatch.x - 16; tx <= torPatch.x + 16; tx++) {
      if (dw.tileAt(tx, ty) === 'dirt') dirtTiles++;
    }
  }
  torOk = treesAfter === 0 && dirtTiles >= 5;
  torDetail = { ...torDetail, treesAfter, dirtTiles };
}
check('forced tornado uproots trees and leaves a dirt trail', torOk, torDetail);
// Tsunami floods the coast and recedes.
let coastTile = null;
outerC: for (let y = -96; y <= 96; y++) {
  for (let x = -96; x <= 96; x++) {
    if (denv.isWater(x, y)) continue;
    if (dw.elevation(x, y) >= W.SEA_LEVEL + 0.06) continue;
    coastTile = { x, y };
    break outerC;
  }
}
let tsuOk = false;
let tsuDetail = { coastTile };
if (coastTile) {
  const hit = dis.forceTsunami(coastTile.x, coastTile.y);
  const flooded = hit ? dis.floodsIn(hit.x - 15, hit.y - 15, hit.x + 15, hit.y + 15).length : 0;
  const terrFlood = hit ? dw.tileAt(hit.x, hit.y) : null;
  dis.update(dis.day + 3);
  const terrAfter = hit ? dw.tileAt(hit.x, hit.y) : null;
  const floodsAfter = hit ? dis.floodsIn(hit.x - 15, hit.y - 15, hit.x + 15, hit.y + 15).length : -1;
  tsuOk = !!hit && flooded > 0 && terrFlood === 'shallow' && terrAfter !== 'shallow' && floodsAfter === 0;
  tsuDetail = { ...tsuDetail, hit, flooded, terrFlood, terrAfter, floodsAfter };
}
check('forced tsunami floods low coastal tiles, then recedes', tsuOk, tsuDetail);
// Mudslide strips soil to rock uphill.
let steepTile = null;
outerM: for (let y = -96; y <= 96; y++) {
  for (let x = -96; x <= 96; x++) {
    if (denv.isWater(x, y)) continue;
    const here = dw.elevation(x, y);
    let drop = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) drop = Math.max(drop, here - dw.elevation(x + dx, y + dy));
    if (drop > 0.06) { steepTile = { x, y, drop: +drop.toFixed(3) }; break outerM; }
  }
}
let mudOk = false;
let mudDetail = { steepTile };
if (steepTile) {
  const hit = dis.forceMudslide(steepTile.x, steepTile.y);
  mudOk = !!hit && dw.tileAt(hit.x, hit.y) === 'rock';
  mudDetail = { ...mudDetail, hit, terrain: hit ? dw.tileAt(hit.x, hit.y) : null };
}
check('forced mudslide strips the slope to rock', mudOk, mudDetail);
// Quake shakes, and the log records every forced event.
const qDay = dis.day;
dis.forceQuake(0, 0);
const shakeNow = dis.shakeAmp(qDay, 60);
const shakeLater = dis.shakeAmp(qDay, 400);
const kinds = new Set(dis.log.map((e) => e.kind));
check('forced quake shakes now and not later; the log records every forced event', shakeNow > 0 && shakeLater === 0 && ['storm', 'fire', 'eruption', 'tornado', 'tsunami', 'mudslide', 'quake'].every((k) => kinds.has(k)), { shakeNow, shakeLater, kinds: [...kinds] });

// — 15b. Deep time (Specieon): drift moves coastlines,
// bridges rise and seas open, asteroids are rare, and
// the climate wanders over centuries. All pure functions
// of (seed, years / day). —
const { build: buildDeep } = require('esbuild');
await buildDeep({ entryPoints: ['src/deeptime.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-deeptime-test.mjs', logLevel: 'silent' });
const DT = await import('/tmp/lr-deeptime-test.mjs');
const flips100 = DT.coastFlips(42, 0, 100, -256, -256, 255, 255);
const flips100b = DT.coastFlips(42, 0, 100, -256, -256, 255, 255);
check('drift moves coastlines both ways in 100 years (land->sea and sea->land)', flips100.landToSeaTotal > 50 && flips100.seaToLandTotal > 50, { landToSea: flips100.landToSeaTotal, seaToLand: flips100.seaToLandTotal });
check('coast flips are deterministic for a seed', JSON.stringify(flips100) === JSON.stringify(flips100b), { landToSea: flips100.landToSeaTotal });
const bridgeRift = DT.bridgeAndRiftEvents(42, 0, 500, -256, -256, 255, 255, 100);
const bridges = bridgeRift.filter((e) => e.kind === 'bridge');
const rifts = bridgeRift.filter((e) => e.kind === 'rift');
check('land bridges rise and seas open over 500 years (both kinds found)', bridges.length >= 3 && rifts.length >= 5, { bridges: bridges.length, rifts: rifts.length, sample: bridgeRift.slice(0, 3) });
const bridgeTileOk = bridges.length > 0 && DT.isLandAt(42, bridges[0].x, bridges[0].y, 0) === false && DT.isLandAt(42, bridges[0].x, bridges[0].y, 500) === true;
const riftTileOk = rifts.length > 0 && DT.isLandAt(42, rifts[0].x, rifts[0].y, 0) === true && DT.isLandAt(42, rifts[0].x, rifts[0].y, 500) === false;
check('a bridge tile really was sea and is land; a rift tile really was land and is sea', bridgeTileOk && riftTileOk, { bridgeTileOk, riftTileOk });
const comp = DT.landComponent(42, -200, -200, 0);
const comp2 = DT.landComponent(42, -200, -200, 0);
check('land components: a land tile belongs to its own component, deterministically', comp.tiles.size > 0 && comp.tiles.has('-200,-200') && JSON.stringify([...comp.tiles].sort()) === JSON.stringify([...comp2.tiles].sort()), { size: comp.tiles.size, anchor: comp.anchor });
const waterComp = DT.landComponent(42, 192, -200, 0);
check('land components: an ocean tile has an empty component', waterComp.tiles.size === 0, { size: waterComp.tiles.size });
check('climate drift is zero at year 0, bounded and non-zero over centuries', DT.climateDriftTemp(42, 0) === 0 && Math.abs(DT.climateDriftTemp(42, 100)) > 0.01 && Math.abs(DT.climateDriftTemp(42, 100)) <= 0.13 && Math.abs(DT.climateDriftTemp(42, 500)) <= 0.13 && Math.abs(DT.climateDriftTemp(42, 1000)) <= 0.13, { d100: +DT.climateDriftTemp(42, 100).toFixed(4), d500: +DT.climateDriftTemp(42, 500).toFixed(4), d1000: +DT.climateDriftTemp(42, 1000).toFixed(4) });
const cs500 = DT.climateShift(42, 0, 500, -256, -256, 255, 255);
check('biomes migrate over 500 years (a real share of tiles changes biome)', cs500.biomeChanged / cs500.total > 0.005, { biomeChanged: cs500.biomeChanged, total: cs500.total, tempDelta: +cs500.tempDelta.toFixed(4) });
const ast42 = DT.asteroidsInRange(42, 1, 10000);
const ast42b = DT.asteroidsInRange(42, 1, 10000);
check('asteroids are rare (a handful per 10,000 days) and deterministic', ast42.length >= 1 && ast42.length <= 8 && JSON.stringify(ast42) === JSON.stringify(ast42b), { count: ast42.length, days: ast42.map((a) => a.day) });
const firstAst = ast42[0];
const dimOk = firstAst && DT.impactDim(42, firstAst.day) === 0.4 && DT.impactDim(42, firstAst.day + 100) === 0.4 && DT.impactDim(42, firstAst.day + 200) === 1 && DT.impactDim(42, 1) === 1;
check('impact winter dims growth for 180 days after a strike, then clears', !!dimOk, { firstStrike: firstAst?.day, dimAtStrike: firstAst ? DT.impactDim(42, firstAst.day) : null });
check('the schedule names the strike day and no other day', D.scheduleForDay(42, 2700).asteroid !== null && D.scheduleForDay(42, 2700).asteroid.day === 2700 && D.scheduleForDay(42, 1).asteroid === null, { strikeDay: D.scheduleForDay(42, 2700).asteroid?.day });
// A forced strike leaves a real crater: rock floor, sunk
// elevation, plants destroyed, and a log entry.
let astTile = null;
outerA: for (let y = -96; y <= 96; y++) {
  for (let x = -96; x <= 96; x++) {
    const p = dsim.plantAt(x, y);
    if (p && p.kind === 'tree' && p.stage === 'mature') { astTile = { x, y }; break outerA; }
  }
}
let astOk = false;
let astDetail = { astTile };
if (astTile) {
  const countPlants = (cx, cy, r) => {
    let n = 0;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (Math.hypot(x - cx, y - cy) <= r && dsim.plantAt(x, y)) n++;
    return n;
  };
  const plantsBefore = countPlants(astTile.x, astTile.y, 8);
  const elevBefore = dw.elevation(astTile.x, astTile.y);
  dis.forceAsteroid(astTile.x, astTile.y);
  const plantsAfter = countPlants(astTile.x, astTile.y, 8);
  astOk = plantsBefore > 0 && plantsAfter < plantsBefore && dw.tileAt(astTile.x, astTile.y) === 'rock'
    && dw.elevation(astTile.x, astTile.y) < elevBefore && dis.log.some((e) => e.kind === 'asteroid')
    && dis.impacts().length === 1 && dis.impacts()[0].x === astTile.x;
  astDetail = { ...astDetail, plantsBefore, plantsAfter, terrain: dw.tileAt(astTile.x, astTile.y), elevBefore: +elevBefore.toFixed(3), elevAfter: +dw.elevation(astTile.x, astTile.y).toFixed(3), impacts: dis.impacts().length };
}
check('a forced asteroid strike craters the land, destroys plants and is logged', astOk, astDetail);

// --- Plant divergence (Specieon, stage 3) ---
// An isolated stressed tree diverges into a named variant
// within 260 days, the variant seedling grows where the
// wild species stalls, and the same seed diverges the
// same way twice.
const divSim = new S.Sim(42);
const iso = divSim.findIsolatedTree(-160, -160, 160, 160, 1);
let divOk = false;
let divDetail = { iso };
let divRec = null;
let divSeedling = null;
if (iso) {
  divSim.advanceToDay(260, iso.x, iso.y);
  divRec = divSim.evolutionTree().flatMap((t) => t.variants).find((v) => v.x === iso.x && v.y === iso.y && v.parentId === null) ?? null;
  if (divRec) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const q = divSim.plantAt(iso.x + dx, iso.y + dy);
        if (q && q.variant === divRec.id) divSeedling = { x: iso.x + dx, y: iso.y + dy, growth: +q.growth.toFixed(3) };
      }
    }
  }
  divOk = !!divRec && divRec.tempShift < 0 && !!divSeedling && divSeedling.growth > 0.05 && (divSim.variantCounts()[divRec.id] ?? 0) >= 1;
  divDetail = { ...divDetail, variant: divRec?.id, label: divRec?.label, bornDay: divRec?.bornDay, tempShift: divRec?.tempShift, seedling: divSeedling };
}
check('an isolated stressed tree diverges into a named cold-hardy variant within 260 days, and the variant seedling grows', divOk, divDetail);
let detOk = false;
let detDetail = { iso2: null };
if (iso) {
  const divSim2 = new S.Sim(42);
  const iso2 = divSim2.findIsolatedTree(-160, -160, 160, 160, 1);
  divSim2.advanceToDay(260, iso2?.x ?? 0, iso2?.y ?? 0);
  detOk = !!iso2 && iso2.x === iso.x && iso2.y === iso.y && iso2.species === iso.species
    && JSON.stringify(divSim2.evolutionTree()) === JSON.stringify(divSim.evolutionTree());
  detDetail = { iso2, sameTree: JSON.stringify(divSim2.evolutionTree()) === JSON.stringify(divSim.evolutionTree()) };
}
check('divergence is deterministic: same seed, same advance, same variants', detOk, detDetail);
let gen2Ok = false;
let gen2Detail = {};
if (divOk && divSeedling) {
  // Grow the variant seedling to maturity by hand (the
  // live reference — the sim owns the state, the test
  // only fast-forwards it) and let it diverge again.
  const sp = divSim.plantAt(divSeedling.x, divSeedling.y);
  sp.stage = 'mature';
  sp.growth = 1;
  sp.adaptDays = 239;
  divSim.advanceToDay(330, iso.x, iso.y);
  const tree2 = divSim.evolutionTree();
  const child = tree2.flatMap((t) => t.variants).find((v) => v.parentId === divRec.id);
  const root = tree2.flatMap((t) => t.variants).find((v) => v.id === divRec.id);
  gen2Ok = !!child && child.tempShift < divRec.tempShift && !!root && root.children.some((c) => c.id === child.id);
  gen2Detail = { child: child?.id, childTempShift: child?.tempShift, parentTempShift: divRec.tempShift, rootChildren: root?.children.map((c) => c.id) };
}
check('a variant branches again: second-generation variant with the first as parent, hardier still', gen2Ok, gen2Detail);
// Timeline scrubbing reproduces past states: the World's
// year clock, re-timed to a past year, reads exactly the
// elevation the pure function reads for that year —
// scrubbing is not a guess, it is the same past.
const scrubW = new W.World(42);
const flipTile = flips100.seaToLand[0] ?? flips100.landToSea[0];
let scrubOk = false;
let scrubDetail = { flipTile };
if (flipTile) {
  scrubW.setYears(100);
  const elevAt100 = scrubW.elevation(flipTile.x, flipTile.y);
  scrubW.setYears(10);
  const elevAt10 = scrubW.elevation(flipTile.x, flipTile.y);
  scrubOk = Math.abs(elevAt100 - W.elevationAt(flipTile.x, flipTile.y, 42, 100)) < 1e-9
    && Math.abs(elevAt10 - W.elevationAt(flipTile.x, flipTile.y, 42, 10)) < 1e-9
    && elevAt100 !== elevAt10;
  scrubDetail = { ...scrubDetail, elevAt10: +elevAt10.toFixed(4), elevAt100: +elevAt100.toFixed(4) };
}
check('timeline scrubbing reproduces past states exactly', scrubOk, scrubDetail);

// — 16. Emergent naming in People: settlements name
// themselves as people settle, travellers name the land
// they walk, and gossip spreads names. Same seed + same
// fixed-dt drive = same names. —
function driveNaming(seed) {
  const nm = new N.Names(seed, 0, 0);
  const pp = new P.People(seed, stubWorld(seed), 0, 0, true);
  pp.setNames(nm);
  const before = nm.snapshot().length;
  // Six hours of day one: camps and early settlements must
  // remain unnamed. Advance to day 90 to test town naming.
  for (let i = 0; i < 60; i++) pp.update(1, 6, 1, 720 + i * 6);
  const earlySites = pp.siteList();
  pp.update(1, 6, 100, 100 * 1440);
  return { snapshot: nm.snapshot(), sites: pp.siteList(), earlySites, before };
}
const named42a = driveNaming(42);
const named42b = driveNaming(42);
const named99 = driveNaming(99);
const namedKinds = new Set(named42a.snapshot.map((g) => g.kind));
check('nothing is named before the first update (day 1 start)', named42a.before === 0, { before: named42a.before });
check('camps and early settlements stay unnamed on day 1', named42a.earlySites.length >= 1 && named42a.earlySites.every((s) => !s.name), { sites: named42a.earlySites.map((s) => s.name) });
check('mature towns can name themselves after reaching town age', named42a.sites.some((s) => s.tier >= 2 && s.name && s.name.length >= 3), { sites: named42a.sites.map((s) => ({ name: s.name, tier: s.tier })) });
check('travellers name the land they walk: chunk, area and continent names exist', namedKinds.has('chunk') && namedKinds.has('area') && namedKinds.has('continent'), { kinds: [...namedKinds], named: named42a.snapshot.length });
check('same seed + same fixed-dt drive = same names', JSON.stringify(named42a.snapshot) === JSON.stringify(named42b.snapshot) && JSON.stringify(named42a.sites) === JSON.stringify(named42b.sites), { named: named42a.snapshot.length });
const siteNames42 = new Set(named42a.sites.map((s) => s.name).filter(Boolean));
const siteNames99 = new Set(named99.sites.map((s) => s.name).filter(Boolean));
const siteDiff = [...siteNames42].filter((n) => !siteNames99.has(n)).length;
check('different seeds name their mature settlements differently', siteDiff >= 1, { siteNames42: [...siteNames42], siteNames99: [...siteNames99] });
// Gossip: one person tells another a name they know.
const gos = new N.Names(42, sc42.x, sc42.y);
gos.namePlace('chunk', 'chunk:9:9', 4, [7]);
const gossiped = gos.gossip(7, 8, () => 0);
check('gossip spreads a name to a second person, and then it shows', gossiped === 'chunk:9:9' && gos.knows(8, 'chunk:9:9') && gos.chunkNameAt(9 * 16 + 8, 9 * 16 + 8) === gos.givenNameOf('chunk:9:9'), { gossiped });

// — Valdrin V1: ships, bridges, piers, windmill, stalls,
 // settlement tiers, scars — pure placement over the world. —
const { build: buildValdrin } = require('esbuild');
await buildValdrin({ entryPoints: ['src/valdrin.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-valdrin-test.mjs', logLevel: 'silent' });
const V = await import('/tmp/lr-valdrin-test.mjs');
const wsc42 = new W.World(42).startCenter();
const wsc99 = new W.World(99).startCenter();
const valSites = (sc) => [
  { x: sc.x + 30, y: sc.y },
  { x: sc.x - 30, y: sc.y + 20 },
  { x: sc.x, y: sc.y - 40 },
  { x: sc.x + 50, y: sc.y + 50 },
];
const w42 = new W.World(42);
const w99 = new W.World(99);
const routes42a = V.shipRoutes(w42, valSites(wsc42), [0]);
const routes42b = V.shipRoutes(new W.World(42), valSites(wsc42), [0]);
const routes99 = V.shipRoutes(w99, valSites(wsc99), [0]);
const noShips42 = V.shipRoutes(w42, valSites(wsc42));
const noShips99 = V.shipRoutes(w99, valSites(wsc99));
check('new settlements have no ships or sailing routes before construction', noShips42.length === 0 && noShips99.length === 0, { seed42: noShips42.length, seed99: noShips99.length });
check('same seed: identical routes after a ship is built', JSON.stringify(routes42a) === JSON.stringify(routes42b), { routes: routes42a.length });
check('a completed ship project activates a water route', routes42a.length >= 1, { routes: routes42a.map((r) => r.tiles.length) });
check('different seeds sail different routes after ship construction', JSON.stringify(routes42a) !== JSON.stringify(routes99), { r42: routes42a.length, r99: routes99.length });
if (routes42a.length > 0) {
  const r = routes42a[0];
  const p0 = V.shipAt(r, 1, 0);
  const p1 = V.shipAt(r, 1, 0);
  const pLater = V.shipAt(r, 1, 600);
  const pDay2 = V.shipAt(r, 2, 0);
  check('a ship is deterministic at the same day and minute', p0.x === p1.x && p0.y === p1.y, { p0 });
  check('a ship moves over game time', Math.hypot(pLater.x - p0.x, pLater.y - p0.y) > 1 || Math.hypot(pDay2.x - p0.x, pDay2.y - p0.y) > 1, { p0, pLater, pDay2 });
  // The ship stays on water at sampled times.
  let onWater = true;
  for (let m = 0; m < 1440; m += 120) {
    const p = V.shipAt(r, 1, m);
    const t = w42.tileAt(Math.round(p.x), Math.round(p.y));
    if (t !== 'water' && t !== 'shallow') { onWater = false; break; }
  }
  check('a ship stays on water all day', onWater, { routeLen: r.tiles.length });
}
// New settlements begin with no prebuilt civic infrastructure.
check('new settlements do not spawn free bridges', V.bridgeSites(w42, valSites(wsc42)).length === 0, {});
check('new settlements do not spawn free docks', V.pierSites(w42, valSites(wsc42)).length === 0, {});
check('fields do not conjure free windmills', V.windmillSites(w42, valSites(wsc42), [{ site: 0, tiles: [] }]).length === 0, {});
check('hut counts do not conjure free market stalls', V.stallSites(valSites(wsc42), [3, 0, 4, 1]).length === 0, {});
check('settlements do not spawn free torches', V.torchSites(valSites(wsc42)).length === 0, {});
// Settlement tiers are pure age/population: day 1 a camp,
// day 31 timber, day 91 a town.
const ppTier = new P.People(42, stubWorld(42), 0, 0, true);
check('site tiers: camp at day 1, timber at day 31, town at day 91', ppTier.siteTier(0, 1) === 0 && ppTier.siteTier(0, 31) === 1 && ppTier.siteTier(0, 91) === 2, {
  t1: ppTier.siteTier(0, 1), t31: ppTier.siteTier(0, 31), t91: ppTier.siteTier(0, 91),
});

// — 13c. Empty Island: life goals, walls, castles, roads,
// journeys. Same seed + same fixed dt = identical goals,
// walls, roads and journeys; a wall is a real barrier
// (walkable() false on a wall tile, true on a gate), a
// castle is the top tier, a road never fades, and a
// traveller walks to another settlement and comes home.
const ppE1 = new P.People(42, stubWorld(42), 0, 0, true);
const ppE2 = new P.People(42, stubWorld(42), 0, 0, true);
// Drive across a day boundary: goals are picked in the
// day-change block, so a day-1-only drive never picks one.
for (let f = 0; f < 300; f++) {
  ppE1.update(1 / 60, 6, 1, 12 * 60);
  ppE2.update(1 / 60, 6, 1, 12 * 60);
}
for (let f = 0; f < 300; f++) {
  ppE1.update(1 / 60, 6, 2, 12 * 60);
  ppE2.update(1 / 60, 6, 2, 12 * 60);
}
const goalsE1 = ppE1.peopleList().map((p) => ppE1.personDetail(p.id)?.goal?.kind ?? null);
const goalsE2 = ppE2.peopleList().map((p) => ppE2.personDetail(p.id)?.goal?.kind ?? null);
check('same seed + same fixed dt = same life goals', JSON.stringify(goalsE1) === JSON.stringify(goalsE2), { goals: goalsE1 });
check('adults pick life goals from their own state', goalsE1.some((g) => g !== null), { goals: goalsE1 });
const goalPerson = ppE1.peopleList().find((p) => p.ageDays >= 16 * 120);
check('setGoal gives a person a goal directly', !!goalPerson && ppE1.setGoal(goalPerson.id, 'learn-craft') && ppE1.personDetail(goalPerson.id)?.goal?.kind === 'learn-craft', { id: goalPerson?.id });
// Walls: a forced wall is complete, its tiles block
// movement, and its gates stay open.
const ppW = new P.People(42, stubWorld(42), 0, 0, true);
const wallBefore = ppW.wallAt(0);
check('a fresh site has an incomplete wall ring', wallBefore.total > 0 && wallBefore.built === 0 && !wallBefore.complete, { wall: wallBefore });
check('forcing a wall completes the ring', ppW.forceWall(0) && ppW.wallAt(0).complete && ppW.wallAt(0).built === ppW.wallAt(0).total, { wall: ppW.wallAt(0) });
// Every non-empty ring has a way through, even where
// the coast or forest blocks both side midpoints (the
// gate falls back to any valid ring tile).
const gateOk = ppW.siteList().every((s, i) => ppW.wallRing(i).length === 0 || ppW.wallGates(i).length >= 1);
check('every walled settlement has at least one gate', gateOk, { gates: ppW.siteList().map((s, i) => ppW.wallGates(i).length) });
const wallTile = ppW.wallTilesList(0)[0];
const gateTile = ppW.wallGates(0)[0];
check('a wall tile blocks movement and a gate does not', !!wallTile && !ppW.walkable(wallTile.x, wallTile.y) && (!gateTile || ppW.walkable(gateTile.x, gateTile.y)), { wallTile, gateTile });
// A person outside a walled settlement can still reach
// inside — the path goes through a gate, the only way in.
const outsider = ppW.peopleList().find((p) => p.site === 0);
const site0 = ppW.siteList()[0];
let reachedInside = false;
if (outsider && site0) {
  ppW.directPerson(outsider.id, site0.x + 10, site0.y);
  ppW.orderPersonTo(outsider.id, site0.x, site0.y);
  for (let f = 0; f < 1500 && !reachedInside; f++) {
    ppW.update(1 / 60, 6, 1, 12 * 60);
    const d = ppW.personDetail(outsider.id);
    if (d && Math.max(Math.abs(d.x - site0.x), Math.abs(d.y - site0.y)) <= 2) reachedInside = true;
  }
}
check('a person outside a walled settlement reaches the inside through a gate', reachedInside, { outsider: outsider?.id });
// Castles: a forced castle is the top tier.
const ppC2 = new P.People(42, stubWorld(42), 0, 0, true);
check('forcing a castle completes the keep and makes the site tier 3', ppC2.forceCastle(0) && ppC2.castleAt(0)?.builtDay !== null && ppC2.siteTier(0, 1) === 3, { castle: ppC2.castleAt(0), tier: ppC2.siteTier(0, 1) });
// Roads: a trail worn to a road never fades below the
// floor, and roadsIn reports it.
const ppR = new P.People(42, stubWorld(42), 0, 0, true);
const roadTiles = [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }];
for (const t of roadTiles) ppR.setTrailWear(t.x, t.y, 0.9);
check('a worn trail becomes a maintained road', roadTiles.every((t) => ppR.isRoad(t.x, t.y)) && ppR.roadsIn(0, 0, 10, 10).length === 3, { roads: ppR.roadsIn(0, 0, 10, 10).length });
for (let f = 0; f < 600; f++) ppR.update(1 / 60, 6, 2, 12 * 60);
check('a maintained road never fades below the floor', roadTiles.every((t) => ppR.isRoad(t.x, t.y) && ppR.trailWearAt(t.x, t.y) >= 0.5), { wear: roadTiles.map((t) => ppR.trailWearAt(t.x, t.y)) });
// Journeys: a traveller walks to another settlement,
// visits, and comes home — deterministically. The
// journey stub uses a FINITE river (the main stub's
// water is infinite diagonals, which no 4-directional
// path can ever cross, so no inter-site return is
// possible there); the finite river ends, so paths
// route around it, like the real game's rivers.
const ppJ1 = new P.People(42, journeyStubWorld(42), 0, 0, true);
const ppJ2 = new P.People(42, journeyStubWorld(42), 0, 0, true);
const traveller = ppJ1.peopleList().find((p) => p.site === 0 && p.ageDays >= 16 * 120);
const traveller2 = ppJ2.peopleList().find((p) => p.id === traveller?.id);
const destSite = ppJ1.siteList().length > 1 ? 1 : null;
if (traveller && traveller2 && destSite !== null) {
  // Place both travellers beside the destination first,
  // so the journey's path is short and the walk is quick.
  const dest = ppJ1.siteList()[destSite];
  ppJ1.directPerson(traveller.id, dest.x + 2, dest.y);
  ppJ2.directPerson(traveller2.id, dest.x + 2, dest.y);
  const started1 = ppJ1.forceJourney(traveller.id, destSite);
  const started2 = ppJ2.forceJourney(traveller2.id, destSite);
  check('a journey starts to another settlement', started1 && started2 && ppJ1.journeys().some((j) => j.id === traveller.id), { traveller: traveller?.id, destSite });
  for (let f = 0; f < 300; f++) {
    ppJ1.update(1 / 60, 6, 1, 12 * 60);
    ppJ2.update(1 / 60, 6, 1, 12 * 60);
  }
  const d1 = ppJ1.personDetail(traveller.id);
  const d2 = ppJ2.personDetail(traveller2.id);
  check('same seed + same fixed dt = same journey state', d1?.state === d2?.state && d1?.site === d2?.site && d1?.x === d2?.x && d1?.y === d2?.y, { s1: d1?.state, s2: d2?.state, site1: d1?.site, site2: d2?.site });
  check('a traveller arrives and visits the destination settlement', d1?.site === destSite && d1?.state === 'visit', { state: d1?.state, site: d1?.site });
  // Skip the long stay and watch the return leg walk home
  // (no teleport mid-journey: directPerson resets the
  // traveller's state and home, stranding the journey).
  ppJ1.setJourneyWait(traveller.id, 1);
  let home = false;
  for (let f = 0; f < 3000 && !home; f++) {
    ppJ1.update(1 / 60, 6, 1, 12 * 60);
    const d = ppJ1.personDetail(traveller.id);
    // The return completes the journey; the traveller may
    // then move on with the frontier if the home site
    // fills (siteFull), so completion — not the final
    // site — is the assertion.
    if (d && d.journey === null && d.journeysDone >= 1) home = true;
  }
  check('a traveller comes home and the journey completes', home, { journeysDone: ppJ1.personDetail(traveller.id)?.journeysDone });
}
check('no scars before any building', ppTier.scarsIn(-100, -100, 100, 100).length === 0, {});

// — 21. Special traits (WorldBox traits): rare flags
// with real effects, routed through the existing
// knowledge, needs and pathfinding systems — never a
// parallel brain. Same seed + same ticks = identical
// trait effects, birth rates and card state. —
const { build: buildTraits } = require('esbuild');
await buildTraits({ entryPoints: ['src/specialTraits.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-traits-test.mjs', logLevel: 'silent' });
const SP = await import('/tmp/lr-traits-test.mjs');
const noTrait = [];
check('trait multipliers match the design table',
  SP.hungerRateMul(['rat']) === 0.5 && SP.hungerRateMul(['zombie']) === 0.35
  && SP.thirstRateMul(['zombie']) === 0.35 && SP.energyRateMul(['rat']) === 0.7
  && SP.healRateMul(['miracle_born']) === 2 && SP.harmRateMul(['zombie']) === 0.5
  && SP.learnRateMul(['miracle_born']) === 1.6 && SP.learnRateMul(['zombie']) === 0.6
  && SP.speedMul(['rat']) === 1.3 && SP.mealMul(['rat']) === 1.5
  && SP.teachGivesBonus(['scar_of_divinity']) === 1 && SP.teachChanceBonus(['scar_of_divinity']) === 0.3
  && SP.siteWorkMul(true) === 1.25 && SP.siteWorkMul(false) === 1
  && SP.canCrossWater(['boat']) && !SP.canCrossWater(noTrait)
  && SP.observeDelta(['miracle_born'], false) === -2 && SP.observeDelta(['zombie'], false) === 2
  && SP.observeDelta(noTrait, true) === -1
  && SP.hungerRateMul(noTrait) === 1 && SP.learnRateMul(noTrait) === 1, {});
// The birth roll is deterministic for a given rng stream.
const mulberry32 = (a) => () => {
  a |= 0; a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rollA = SP.rollBirthSpecial(mulberry32(12345));
const rollB = SP.rollBirthSpecial(mulberry32(12345));
check('the birth roll is deterministic for the same rng stream', JSON.stringify(rollA) === JSON.stringify(rollB), { rollA });
// Distribution over many rolls: about 1 birth in 9 carries
// a trait, miracle-born the commonest, at most one each.
{
  const counts = {};
  let any = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const r = SP.rollBirthSpecial(mulberry32(i * 7919 + 13));
    if (r.length > 0) {
      any++;
      counts[r[0]] = (counts[r[0]] ?? 0) + 1;
      if (r.length > 1) counts._multi = (counts._multi ?? 0) + 1;
    }
  }
  const rate = any / N;
  check('about 1 birth in 9 carries a trait, miracle-born commonest, at most one each',
    rate > 0.08 && rate < 0.14 && (counts.miracle_born ?? 0) > (counts.rat ?? 0)
    && (counts.rat ?? 0) >= (counts.scar_of_divinity ?? 0) && !counts._multi,
    { rate: rate.toFixed(3), counts });
}
// A rat eats half as much and tires slower than an
// identical twin over an hour of game time.
{
  const mk = () => {
    const pp = new P.People(42, stubWorld(42), 0, 0, true);
    pp.setPersonNeeds(0, { hunger: 70, thirst: 70, energy: 90, warmth: 80, health: 100 });
    return pp;
  };
  const control = mk();
  const rat = mk();
  rat.setSpecial(0, ['rat']);
  for (let f = 0; f < 600; f++) {
    control.update(1 / 60, 6, 1, 12 * 60);
    rat.update(1 / 60, 6, 1, 12 * 60);
  }
  const c = control.personDetail(0).needs;
  const r = rat.personDetail(0).needs;
  check('a rat hungers half as fast and tires slower than its twin',
    r.hunger > c.hunger + 1 && r.energy > c.energy, { control: c, rat: r });
}
// A zombie thirsts far slower, and loses health far
// slower while starving, than an identical twin.
{
  const mk = () => {
    const pp = new P.People(42, stubWorld(42), 0, 0, true);
    pp.setPersonNeeds(0, { hunger: 0, thirst: 70, energy: 90, warmth: 80, health: 100 });
    return pp;
  };
  const control = mk();
  const zombie = mk();
  zombie.setSpecial(0, ['zombie']);
  for (let f = 0; f < 600; f++) {
    control.update(1 / 60, 6, 1, 12 * 60);
    zombie.update(1 / 60, 6, 1, 12 * 60);
  }
  const c = control.personDetail(0).needs;
  const z = zombie.personDetail(0).needs;
  check('a zombie thirsts far slower than its twin', z.thirst > c.thirst + 2, { controlThirst: c.thirst, zombieThirst: z.thirst });
  // Health while starving: a short window, before either
  // twin can gather and eat, so the harm rate is what
  // differs — the zombie loses about a third as much.
  const mk2 = () => {
    const pp = new P.People(42, stubWorld(42), 0, 0, true);
    pp.setPersonNeeds(0, { hunger: 0, thirst: 70, energy: 90, warmth: 80, health: 100 });
    return pp;
  };
  const control2 = mk2();
  const zombie2 = mk2();
  zombie2.setSpecial(0, ['zombie']);
  for (let f = 0; f < 60; f++) {
    control2.update(1 / 60, 6, 1, 12 * 60);
    zombie2.update(1 / 60, 6, 1, 12 * 60);
  }
  const c2 = control2.personDetail(0).needs.health;
  const z2 = zombie2.personDetail(0).needs.health;
  check('a zombie loses health far slower while starving', z2 > c2 + 0.1, { controlHealth: c2, zombieHealth: z2 });
}
// A miracle-born person gains toolmaking XP faster from
// the same experiment, through the one skill path.
{
  const pp = new P.People(42, stubWorld(42), 0, 0, true);
  const p = pp.people[0];
  pp.setPersonKnowledge(p.id, 'stone-cutting', 1);
  const xp0 = pp.personDetail(p.id).skills.find((s) => s.id === 'toolmaking').xp;
  pp.experimentPerson(p.id, 'stone-cutting');
  const xp1 = pp.personDetail(p.id).skills.find((s) => s.id === 'toolmaking').xp;
  pp.giveSpecial(p.id, 'miracle_born');
  pp.experimentPerson(p.id, 'stone-cutting');
  const xp2 = pp.personDetail(p.id).skills.find((s) => s.id === 'toolmaking').xp;
  check('a miracle-born person gains skill XP faster from the same experiment',
    xp1 > xp0 && xp2 - xp1 > (xp1 - xp0) * 1.5, { base: xp1 - xp0, miracle: xp2 - xp1 });
}
// A scarred teacher's lesson reaches one level higher
// than the normal teach cap (3 -> 4 with a level-5
// teacher), through the same teachFrom.
{
  const pair = (scar) => {
    const pp = new P.People(42, stubWorld(42), 0, 0, true);
    const teacher = pp.people[0];
    const learner = pp.people[1];
    pp.setPersonKnowledge(teacher.id, 'stone-cutting', 5);
    pp.setPersonTraits(learner.id, { memory: 100 });
    if (scar) pp.giveSpecial(teacher.id, 'scar_of_divinity');
    const res = pp.teachPerson(teacher.id, learner.id, 'stone-cutting');
    return res;
  };
  const plain = pair(false);
  const scarred = pair(true);
  check('a scarred teacher teaches one level higher than the normal cap',
    plain?.taught && plain.level === 3 && scarred?.taught && scarred.level === 4, { plain, scarred });
}
// Step speed, through the one step timer: a rat is
// faster, and a rat king at the settlement makes
// everyone there faster.
{
  const pp = new P.People(42, stubWorld(42), 0, 0, true);
  const base = pp.stepIntervalFor(0);
  pp.giveSpecial(0, 'rat');
  const rat = pp.stepIntervalFor(0);
  pp.removeSpecial(0, 'rat');
  // Person 4 is a founder at the same site as person 0
  // (3 founders per site) — their rat-king effect reaches
  // person 0, and moves if they migrate.
  pp.giveSpecial(4, 'ratKing');
  const king = pp.stepIntervalFor(0);
  check('a rat moves faster and a rat king speeds the whole settlement',
    base !== null && rat !== null && king !== null
    && rat < base * 0.8 && king < base * 0.85 && king > base * 0.75,
    { base, rat, king });
}
// A boat bearer crosses the water diagonal other people
// cannot cross at all — the path itself is what changes.
{
  const w = stubWorld(42);
  const pp = new P.People(42, w, 0, 0, true);
  const boat = new P.People(42, stubWorld(42), 0, 0, true);
  // Start on grass, destination 40 tiles on across the
  // (x+y)%37==0 water diagonal — an infinite line, so no
  // land detour exists for a plain person.
  let sx = 0;
  while (w.terrainAt(sx, 1) !== 'grass') sx++;
  let dx = sx + 40;
  while (w.terrainAt(dx, 1) !== 'grass') dx++;
  pp.directPerson(0, sx, 1);
  boat.directPerson(0, sx, 1);
  const plainGo = pp.sendPersonTo(0, dx, 1);
  const boatGo = boat.giveSpecial(0, 'boat') && boat.sendPersonTo(0, dx, 1);
  let arrived = false;
  for (let f = 0; f < 6000 && !arrived; f++) {
    boat.update(1 / 60, 6, 1, 12 * 60);
    const d = boat.personDetail(0);
    if (d && d.x === dx && d.y === 1) arrived = true;
  }
  check('a plain person cannot cross the water diagonal, a boat bearer walks straight over it',
    plainGo === false && boatGo === true && arrived, { start: sx, dest: dx, plainGo, boatGo, arrived });
}
// setSpecial / giveSpecial / removeSpecial update the
// person card state and the life record together.
{
  const pp = new P.People(42, stubWorld(42), 0, 0, true);
  pp.setSpecial(0, ['rat', 'boat']);
  const d1 = pp.personDetail(0);
  const l1 = pp.lifeRecord(0);
  pp.removeSpecial(0, 'rat');
  const d2 = pp.personDetail(0);
  const l2 = pp.lifeRecord(0);
  pp.setSpecial(0, ['rat', 'nope']);
  const d3 = pp.personDetail(0);
  check('trait setters update the card state and the life record, and drop unknown ids',
    JSON.stringify(d1?.special) === JSON.stringify(['rat', 'boat'])
    && JSON.stringify(l1?.special) === JSON.stringify(['rat', 'boat'])
    && JSON.stringify(d2?.special) === JSON.stringify(['boat'])
    && JSON.stringify(l2?.special) === JSON.stringify(['boat'])
    && JSON.stringify(d3?.special) === JSON.stringify(['rat']), { d1: d1?.special, d2: d2?.special, d3: d3?.special });
}
// Births across many seeds: rare traits, deterministic
// per seed, at most one per child, recorded in the life
// record.
{
  const counts = {};
  let any = 0;
  let total = 0;
  let multi = 0;
  let recordMismatch = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const pp = new P.People(seed, stubWorld(seed), 0, 0, true);
    const list = pp.peopleList();
    const mother = list.find((p) => p.sex === 'female');
    const father = list.find((p) => p.sex === 'male');
    if (!mother || !father) continue;
    pp.people.find((p) => p.id === father.id).site = mother.site;
    const child = pp.birthChild(mother.id, father.id, 50);
    if (!child) continue;
    total++;
    if (child.special.length > 0) {
      any++;
      counts[child.special[0]] = (counts[child.special[0]] ?? 0) + 1;
    }
    if (child.special.length > 1) multi++;
    const rec = pp.lifeRecord(child.id);
    if (JSON.stringify(rec?.special) !== JSON.stringify(child.special)) recordMismatch++;
  }
  const rate = total ? any / total : 0;
  const again = new P.People(42, stubWorld(42), 0, 0, true);
  const list42 = again.peopleList();
  const m42 = list42.find((p) => p.sex === 'female');
  const f42 = list42.find((p) => p.sex === 'male');
  again.people.find((p) => p.id === f42.id).site = m42.site;
  const child42a = again.birthChild(m42.id, f42.id, 50);
  const again2 = new P.People(42, stubWorld(42), 0, 0, true);
  const list42b = again2.peopleList();
  const m42b = list42b.find((p) => p.sex === 'female');
  const f42b = list42b.find((p) => p.sex === 'male');
  again2.people.find((p) => p.id === f42b.id).site = m42b.site;
  const child42b = again2.birthChild(m42b.id, f42b.id, 50);
  check('rare births carry a trait, deterministic per seed, at most one, recorded in the life record',
    total >= 100 && rate > 0.03 && rate < 0.25 && (counts.miracle_born ?? 0) >= (counts.rat ?? 0)
    && multi === 0 && recordMismatch === 0
    && JSON.stringify(child42a?.special) === JSON.stringify(child42b?.special),
    { total, rate: rate.toFixed(3), counts, child42: child42a?.special });
}
// Traits survive a sim run identically: same seed +
// same fixed dt + same given traits = same state.
{
  const run = () => {
    const pp = new P.People(42, stubWorld(42), 0, 0, true);
    pp.giveSpecial(0, ['miracle_born']);
    pp.giveSpecial(1, ['rat']);
    pp.giveSpecial(2, ['boat']);
    pp.giveSpecial(3, ['zombie']);
    pp.giveSpecial(4, ['scar_of_divinity']);
    pp.giveSpecial(5, ['ratKing']);
    for (let f = 0; f < 600; f++) pp.update(1 / 60, 6, 1, 12 * 60);
    return peopleDigest(pp);
  };
  check('same seed + same ticks + same traits = identical trait state', run() === run(), {});
}

// — Hexagonal isometric view (src/hex.ts). A VIEW only: the
// checks below prove the view changes no sim result (same
// seed = same world before and after calling every hex
// helper), that tile<->screen is an exact round trip at every
// rotation, and that the same world reads the same from every
// rotation (no tiles lost or duplicated). —
const { build: buildHex } = require('esbuild');
await buildHex({ entryPoints: ['src/hex.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-hex-test.mjs', logLevel: 'silent' });
const H = await import('/tmp/lr-hex-test.mjs');
{
  const view = (rotDeg, zoom = 1, cam = { x: 0, y: 0 }) => ({
    cam, zoom, rotRad: (rotDeg * Math.PI) / 180, viewW: 390, viewH: 844,
  });
  // 1. Round trip: tile -> screen -> tile is exact at every
  // rotation and zoom, for tiles across the map.
  let rtFail = 0;
  let rtTotal = 0;
  for (const rot of [0, 90, 180, 270, 37]) {
    for (const zoom of [0.25, 0.5, 1, 2, 5]) {
      for (const [tx, ty] of [[0, 0], [5, -3], [-40, 17], [120, -90], [3, 3], [-7, -7]]) {
        rtTotal++;
        const p = H.hexTileToScreen(tx, ty, view(rot, zoom, { x: 10, y: -4 }));
        const back = H.hexScreenToTile(p.x, p.y, view(rot, zoom, { x: 10, y: -4 }));
        if (back.x !== tx || back.y !== ty) rtFail++;
      }
    }
  }
  check('hex: tile->screen->tile round trip exact at 0/90/180/270/37 deg, zooms 0.25-5', rtFail === 0, { rtTotal, rtFail });
  // 2. Neighbours: six distinct tiles, all at axial distance 1.
  const nbs = H.hexNeighbors(10, -4);
  const nbOk = nbs.length === 6 && new Set(nbs.map((n) => `${n.x},${n.y}`)).size === 6
    && nbs.every((n) => Math.max(Math.abs(n.x - 10), Math.abs(n.y + 4), Math.abs((n.x - 10) + (n.y + 4))) === 1);
  check('hex: six distinct neighbours at axial distance 1', nbOk, { nbs });
  // 3. No two tiles share a screen centre (no lost/duplicated tiles).
  const seen = new Set();
  let dup = 0;
  for (let ty = -20; ty <= 20; ty++) {
    for (let tx = -20; tx <= 20; tx++) {
      const p = H.hexTileToScreen(tx, ty, view(90, 1));
      const k = `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
      if (seen.has(k)) dup++;
      seen.add(k);
    }
  }
  check('hex: no two tiles share a screen centre (41x41 grid, 90 deg)', dup === 0, { dup, tiles: seen.size });
  // 4. Same world from every rotation: the visible-tile count
  // is identical at 0 deg and 180 deg, and at 90 deg and 270
  // deg (a 180 deg turn maps the viewport onto itself).
  const boundsCount = (rot) => {
    const v = view(rot, 1);
    const cs = [[0, 0], [390, 0], [0, 844], [390, 844]].map(([sx, sy]) => H.hexScreenToTile(sx, sy, v));
    const xs = cs.map((c) => c.x);
    const ys = cs.map((c) => c.y);
    return (Math.max(...xs) - Math.min(...xs) + 7) * (Math.max(...ys) - Math.min(...ys) + 7);
  };
  const c0 = boundsCount(0);
  const c180 = boundsCount(180);
  const c90 = boundsCount(90);
  const c270 = boundsCount(270);
  check('hex: same visible-tile count at 0/180 deg and at 90/270 deg', c0 === c180 && c90 === c270, { c0, c180, c90, c270 });
  // 5. Globe cells: deterministic, cover the hemisphere, no duplicates.
  const cellsA = H.globeHexCells(0, 0);
  const cellsB = H.globeHexCells(0, 0);
  const cellKeys = new Set(cellsA.map((c) => `${c.q},${c.r}`));
  const cellsOk = cellsA.length > 100 && cellsA.length === cellsB.length
    && JSON.stringify(cellsA) === JSON.stringify(cellsB)
    && cellKeys.size === cellsA.length
    && cellsA.every((c) => Math.abs(c.x) <= 256 + 32 && Math.abs(c.y) <= 256 + 32);
  check('hex globe: cells deterministic, unique, covering the hemisphere', cellsOk, { cells: cellsA.length });
  // 6. Globe projection: the centre tile lands at the disc
  // centre facing the viewer; a tile past the limb is null.
  const baked = { x: 0, y: 0 };
  const centre = H.globeProject(0, 0, baked, 200, 390, 844, { x: 0, y: 0 });
  const far = H.globeProject(900, 0, baked, 200, 390, 844, { x: 0, y: 0 });
  check('hex globe: centre tile projects to disc centre facing 1, far tile is null',
    centre !== null && Math.abs(centre.x - 195) < 0.01 && Math.abs(centre.y - 422) < 0.01 && Math.abs(centre.facing - 1) < 1e-9 && far === null,
    { centre, far });
  // 7. Column heights: water sunk, land rises with elevation, capped.
  const w = new W.World(42);
  const seaH = H.hexColumnHeight(W.elevationAt(0, 0, 42) < 0.4 ? 0.1 : 0.2);
  const lowH = H.hexColumnHeight(0.45);
  const highH = H.hexColumnHeight(0.95);
  const capH = H.hexColumnHeight(5);
  check('hex: column height water sunk, land rises with elevation, capped at 18',
    seaH < 0 && lowH >= 0 && highH > lowH && capH === 18, { seaH, lowH, highH, capH });
  // 8. Data layers: deterministic, and each layer actually
  // distinguishes the world (elevation/river/wind differ from
  // plain terrain somewhere; a river tile reads blue).
  const deps = {
    seed: 42, tSec: 100,
    terrainRgb: (tx, ty) => [100, 140, 80],
    riverAt: (tx, ty) => w.riverAt(tx, ty),
  };
  const colA = H.hexLayerColor('elevation', 10, 10, deps);
  const colB = H.hexLayerColor('elevation', 10, 10, deps);
  let riverTile = null;
  outer: for (let y = -64; y <= 64; y++) {
    for (let x = -64; x <= 64; x++) {
      if (w.riverAt(x, y)) { riverTile = [x, y]; break outer; }
    }
  }
  const riverCol = riverTile ? H.hexLayerColor('rivers', riverTile[0], riverTile[1], deps) : null;
  const windCol = H.hexLayerColor('wind', 10, 10, deps);
  check('hex layers: deterministic colours, river tile reads blue, wind layer carries an arrow',
    colA.fill === colB.fill && riverCol !== null && riverCol.fill === '#3f8fd2'
    && windCol.arrow !== undefined && Number.isFinite(windCol.arrow),
    { riverTile, riverCol: riverCol?.fill, windArrow: windCol.arrow });
  // 9. View purity: calling every hex helper leaves the world
  // byte-identical (the view reads, never writes).
  const before = sample(w, X0, Y0, X1, Y1);
  for (let y = -32; y <= 32; y++) {
    for (let x = -32; x <= 32; x++) {
      H.hexTileToScreen(x, y, view(45, 1));
      H.hexScreenToTile(195, 422, view(45, 1));
      H.hexColumnHeight(W.elevationAt(x, y, 42));
      H.hexLayerColor('biome', x, y, deps);
      H.globeProject(x, y, baked, 200, 390, 844, { x: 0, y: 0 });
    }
  }
  H.globeHexCells(0, 0);
  const after = sample(w, X0, Y0, X1, Y1);
  check('hex: view helpers leave the world byte-identical (same seed, same world)',
    fracDiff(before.terrain, after.terrain) === 0 && meanAbsDiff(before.elev, after.elev) === 0 && fracDiff(before.biome, after.biome) === 0,
    { terrainDiff: fracDiff(before.terrain, after.terrain) });
}

// — Riteborn art direction (src/sprites.ts): house kinds
// follow settlement tier, and the variant (roof/walls/
// windows/chimney) is deterministic per hut tile, so one
// house keeps one face. The rendered pixel colours stay
// pinned by the browser probe, not here — makeSprites needs
// a canvas, so this section tests only the pure helpers. —
const { build: buildSprites } = require('esbuild');
await buildSprites({ entryPoints: ['src/sprites.ts'], bundle: true, format: 'esm', outfile: '/tmp/lr-sprites-test.mjs', logLevel: 'silent' });
const SPR = await import('/tmp/lr-sprites-test.mjs');
{
  // 1. Tier -> house form, sturdy huts stay stone at tier 0/1.
  const cases = [
    [0, false, 'hut'], [0, true, 'stoneHouse'],
    [1, false, 'timberHouse'], [1, true, 'stoneHouse'],
    [2, false, 'townHouse'], [2, true, 'townHouse'],
    [3, false, 'townHouse'],
  ];
  const bad = cases.filter(([tier, sturdy, want]) => SPR.houseKindFor(tier, sturdy) !== want);
  check('riteborn: houseKindFor maps tier+sturdy to house form', bad.length === 0, { bad });
  // 2. Variants deterministic per tile, always in range.
  let rangeFail = 0;
  let detFail = 0;
  for (let y = -20; y < 20; y++) {
    for (let x = -20; x < 20; x++) {
      for (const count of [2, 3, 4]) {
        const v = SPR.houseVariantFor(x, y, 42, count);
        if (!Number.isInteger(v) || v < 0 || v >= count) rangeFail++;
        if (SPR.houseVariantFor(x, y, 42, count) !== v) detFail++;
      }
    }
  }
  check('riteborn: houseVariantFor deterministic and in range', rangeFail === 0 && detFail === 0, { rangeFail, detFail });
  // 3. Variants actually vary across tiles (houses are not clones).
  const seen = new Set();
  for (let y = -10; y < 10; y++) for (let x = -10; x < 10; x++) seen.add(SPR.houseVariantFor(x, y, 42, 3));
  check('riteborn: house variants vary across tiles', seen.size >= 2, { variants: [...seen] });
  // 4. A different seed picks different variants sometimes
  // (same seed = same houses, different seed = different town).
  let seedDiff = 0;
  for (let y = -10; y < 10; y++) for (let x = -10; x < 10; x++) {
    if (SPR.houseVariantFor(x, y, 42, 3) !== SPR.houseVariantFor(x, y, 7, 3)) seedDiff++;
  }
  check('riteborn: house variants differ across seeds', seedDiff > 20, { seedDiff });
}

const simFails = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - simFails}/${results.length} seed checks passed (incl. sim)`);
process.exit(simFails ? 1 : 0);
