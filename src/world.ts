// The land — procedural, chunk-based, seeded world generation.
//
// Six systems, one rule: every tile is a pure function of
// (seed, x, y), so a chunk is the same no matter when — or in
// what order — it is generated, and the same seed always builds
// exactly the same world.
//
//   1. Terrain — elevation with continents, hills, ridged
//      mountains and stepped plateaus; grass, dirt, sand, stone
//      and water; natural coastlines.
//   2. Rivers — sources picked per 64-tile cell, walked downhill
//      along the steepest descent into sea or lake, with
//      tributaries, flow-based width, and pit lakes.
//   3. Biomes/climate — temperature (latitude + altitude),
//      rainfall and humidity fields drive grassland, forest,
//      dense forest, desert, tundra, snow, wetland and mountain,
//      with noise-perturbed borders (no hard straight edges).
//   4. Geology — mountain formations from the elevation model,
//      the full 118-element periodic table as deposits (plus air,
//      seawater, rock and decay presence), the six legacy ore
//      veins (copper, iron, tin, coal, gold, silver) kept as a
//      subset, and surface rock layers, all queryable per tile.
//   5. Vegetation/wildlife — tree species per biome, grass,
//      bushes, flowers, forest density with natural clearings,
//      and a habitat class per tile (distribution data only —
//      nothing is simulated or rendered as animals yet).
//   6. Seeds — same seed = byte-identical world; different seed
//      = genuinely different geography (coasts, rivers,
//      mountains, lakes and biomes all move). See
//      test/seed-test.mjs, which compares real generated data.

export const TILE = 32;
export const CHUNK_TILES = 16;

import {
  ELEMENTS,
  DEPOSIT_ELEMENTS,
  NATURAL_ELEMENTS,
  SYNTHETIC_ELEMENTS,
  SEAWATER_ELEMENTS,
  AIR_ELEMENTS,
  DECAY_ELEMENTS,
  elementBySymbol,
  pickElement,
} from './elements';
import type { ElementDef, BiomeGate, AbundanceTier } from './elements';
import {
  plateElevationAt,
  plateAt as plateIdAt,
  boundaryAt as plateBoundaryAt,
  volcanoes as plateVolcanoes,
  volcanoAt as plateVolcanoAt,
} from './plates';
import type { Boundary, Volcano } from './plates';
export type { Boundary, Volcano };

// Re-exported so the Node seed test can read the table through
// the same bundle as the world module.
export {
  ELEMENTS,
  DEPOSIT_ELEMENTS,
  NATURAL_ELEMENTS,
  SYNTHETIC_ELEMENTS,
  SEAWATER_ELEMENTS,
  AIR_ELEMENTS,
  DECAY_ELEMENTS,
  elementBySymbol,
};
export type { ElementDef };

export type Terrain =
  | 'grass'
  | 'tree'
  | 'water' // deep water
  | 'shallow' // shallow water (shelf, lake edge, river)
  | 'sand'
  | 'dirt'
  | 'rock'
  | 'snow'
  | 'wetland';

export type Biome =
  | 'ocean'
  | 'lake'
  | 'beach'
  | 'grassland'
  | 'forest'
  | 'denseForest'
  | 'desert'
  | 'tundra'
  | 'snow'
  | 'mountain'
  | 'wetland';

export type Ore = 'copper' | 'iron' | 'tin' | 'coal' | 'gold' | 'silver';
export type RockLayer = 'topsoil' | 'clay' | 'sandstone' | 'basalt' | 'granite';
export type TreeSpecies =
  | 'oak' | 'birch' | 'pine' | 'spruce' | 'palm' | 'willow'
  | 'apple' | 'pear' | 'cherry' | 'plum'
  | 'maple' | 'cedar' | 'cypress' | 'acacia' | 'ash' | 'elm'
  | 'chestnut' | 'redwood' | 'baobab' | 'mangrove' | 'bamboo';

/** Fruit-bearing tree species — wild fruit trees grow in
 * temperate biomes, so people can discover, eat and plant
 * them (Milestone 5: agriculture/orchards). */
export const FRUIT_SPECIES: TreeSpecies[] = ['apple', 'pear', 'cherry', 'plum'];

/** Per-species tree data — the one table every system reads:
 * shape (which sprite builder draws it), height (render
 * height relative to an oak, 1.0), deciduous (bare branches
 * in winter instead of a canopy), and wood (what a mature
 * tree yields when harvested). Species stay biome-gated in
 * treeSpeciesAt; this table only describes them. */
export type TreeShape =
  | 'round' | 'conifer' | 'palm' | 'columnar' | 'umbrella'
  | 'weeping' | 'baobab' | 'mangrove' | 'bamboo';
export interface TreeInfo {
  shape: TreeShape;
  /** Render height relative to an oak. */
  height: number;
  /** Loses its leaves in winter — drawn bare with snow. */
  deciduous: boolean;
  /** Wood from a mature tree. */
  wood: number;
}
export const TREE_INFO: Record<TreeSpecies, TreeInfo> = {
  oak: { shape: 'round', height: 1.0, deciduous: true, wood: 12 },
  birch: { shape: 'round', height: 0.95, deciduous: true, wood: 8 },
  pine: { shape: 'conifer', height: 1.2, deciduous: false, wood: 10 },
  spruce: { shape: 'conifer', height: 1.1, deciduous: false, wood: 10 },
  palm: { shape: 'palm', height: 0.9, deciduous: false, wood: 6 },
  willow: { shape: 'weeping', height: 0.95, deciduous: true, wood: 8 },
  apple: { shape: 'round', height: 0.8, deciduous: true, wood: 6 },
  pear: { shape: 'round', height: 0.8, deciduous: true, wood: 6 },
  cherry: { shape: 'round', height: 0.85, deciduous: true, wood: 6 },
  plum: { shape: 'round', height: 0.8, deciduous: true, wood: 6 },
  maple: { shape: 'round', height: 0.95, deciduous: true, wood: 10 },
  cedar: { shape: 'conifer', height: 1.15, deciduous: false, wood: 10 },
  cypress: { shape: 'columnar', height: 1.1, deciduous: false, wood: 8 },
  acacia: { shape: 'umbrella', height: 0.8, deciduous: true, wood: 6 },
  ash: { shape: 'round', height: 1.05, deciduous: true, wood: 10 },
  elm: { shape: 'round', height: 1.0, deciduous: true, wood: 10 },
  chestnut: { shape: 'round', height: 1.0, deciduous: true, wood: 10 },
  redwood: { shape: 'conifer', height: 1.5, deciduous: false, wood: 20 },
  baobab: { shape: 'baobab', height: 1.2, deciduous: true, wood: 8 },
  mangrove: { shape: 'mangrove', height: 0.85, deciduous: false, wood: 6 },
  bamboo: { shape: 'bamboo', height: 0.7, deciduous: false, wood: 4 },
};

export function isFruitSpecies(species: TreeSpecies | null): boolean {
  return species !== null && FRUIT_SPECIES.includes(species);
}
export type Habitat =
  | 'ocean'
  | 'freshwater'
  | 'shore'
  | 'plains'
  | 'woodland'
  | 'desert'
  | 'tundra'
  | 'alpine'
  | 'wetland';
export type WaterDepth = 'deep' | 'shallow' | 'land';

const CODE: Record<Terrain, string> = {
  grass: 'G',
  tree: 'T',
  water: 'W',
  shallow: 'w',
  sand: 'S',
  dirt: 'D',
  rock: 'R',
  snow: 'N',
  wetland: 'M',
};

/** Sea level on the 0..1 elevation scale. */
export const SEA_LEVEL = 0.4;

/** mulberry32 — the same small seeded RNG Hollowvale uses. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic lattice hash: integer grid point -> [0, 1). */
export function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Smooth value noise at (x, y), lattice seeded by `seed`. */
export function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fy;
}

/** Fractal noise: a few octaves of value noise, still [0, 1). */
export function fbm(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

// — Elevation —

function continentAt(x: number, y: number, seed: number): number {
  return fbm(x * 0.016 + 13.7, y * 0.016 + 7.1, seed ^ 0xc041, 3);
}

function basinAt(x: number, y: number, seed: number): number {
  return fbm(x * 0.004 + 4.4, y * 0.004 + 8.8, seed ^ 0x0cea, 2);
}

/** Elevation, 0..1. Pure function of (seed, x, y).
 * Components are contrast-stretched first: raw value-noise fbm
 * clusters too tightly around 0.5 (sd ~0.13) to give real relief,
 * so each field is stretched to sd ~0.2 before it is weighted.
 *
 * Mountains are RANGES, not a wash: a low-frequency mask picks
 * out elongated range belts, and a domain-warped ridged field
 * makes the crests inside them. Outside the belts there are no
 * mountains at all — valleys and lowlands between ranges. The
 * ridge value is cubed, so only the crest line reaches full
 * height: peaks and slopes, never a flat mesa pegged at 1.0.
 * The base (continent + hills) tops out below the mountain
 * line on its own, so a tile only counts as mountain where the
 * range actually rises — the biome gate checks the mountain
 * strength too, which keeps lone speckled tiles out.
 * (The old model gated one broad ridge field on the continent
 * field and added a flat 0.38 everywhere it passed, so ~10% of
 * the map — patches up to 12,000 tiles — sat clamped at
 * elevation 1.0, and a 7-step quantisation terraced everything
 * above 0.62 into flat steps. That is what made mountains read
 * as grey slabs.) */
/** The mountain contribution to elevation at a tile, 0..0.52.
 * A low-frequency mask picks out elongated range belts, and a
 * domain-warped ridged field makes the crests inside them; the
 * ridge value is cubed, so only the crest line reaches full
 * height. Exported so biomeAt can gate on it (elevation alone
 * tips speckled single tiles over the mountain line). */
export function mountainStrength(x: number, y: number, seed: number): number {
  const rangeMask = smoothstep(0.48, 0.68, fbm(x * 0.007 + 11.3, y * 0.007 + 4.7, seed ^ 0x9a6e, 2));
  const stretch = (v: number): number => clamp01((v - 0.5) * 1.8 + 0.5);
  const wx = x + 9 * (fbm(x * 0.011 + 2.7, y * 0.011 + 8.3, seed ^ 0xd09, 2) - 0.5);
  const wy = y + 9 * (fbm(x * 0.011 + 6.1, y * 0.011 + 1.9, seed ^ 0xd09a, 2) - 0.5);
  const ridgeN = stretch(fbm(wx * 0.055 + 5.5, wy * 0.055 + 2.2, seed ^ 0x1d6, 3));
  const ridge = 1 - Math.abs(2 * ridgeN - 1);
  return rangeMask * Math.pow(ridge, 3.0) * 0.52;
}

export function elevationAt(x: number, y: number, seed: number, years = 0): number {
  const stretch = (v: number): number => clamp01((v - 0.5) * 1.8 + 0.5);
  const continent = stretch(continentAt(x, y, seed));
  const hills = stretch(fbm(x * 0.04 + 3.1, y * 0.04 + 9.4, seed ^ 0x1111, 3));
  const mountain = mountainStrength(x, y, seed);
  let e = 0.13 + continent * 0.44 + hills * 0.15 + mountain;
  // Tectonic plates: convergent boundaries build mountain
  // belts, divergent ones rift land and trench ocean, transform
  // ones barely wrinkle it. The plates drift with `years`
  // (0.01–0.03 tiles/year), so the land itself forms and
  // changes over centuries. The contribution is small on
  // purpose — the 9f8180f hills look must not regress.
  e += plateElevationAt(x, y, seed, e, years);
  // Ocean basins: where the broad basin field runs low, the land
  // drops well below sea level — big coherent oceans, not speckle.
  const basin = basinAt(x, y, seed);
  if (basin < 0.42) e -= Math.min(0.12, (0.42 - basin) * 0.5);
  // Soft cap: compress above 0.85 instead of clamping flat, so
  // only true crests approach 1.0.
  if (e > 0.85) e = 0.85 + (e - 0.85) * 0.45;
  return clamp01(e);
}

/** True for water that belongs to an ocean basin (vs a lake). */
export function isOceanWater(x: number, y: number, seed: number): boolean {
  return basinAt(x, y, seed) < 0.42;
}

/** Water depth class: deep sea/lake, shallow shelf/edge, or land. */
export function depthAt(x: number, y: number, seed: number, years = 0): WaterDepth {
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL - 0.07) return 'deep';
  if (e < SEA_LEVEL) return 'shallow';
  return 'land';
}

// — Climate —

/** Deep-time climate drift, 0 at year 0 by construction:
 * the wander is the fbm field now minus the fbm field at
 * year 0, so the praised year-0 world is byte-identical
 * and biomes only migrate as the centuries pass. Slow
 * (features over ~250 years), bounded to ±0.12. Memoized
 * per (seed, years): temperatureAt calls this per tile,
 * and the value only changes when the year does. */
let driftMemo = { seed: -1, years: -1, value: 0 };
export function climateDriftTemp(seed: number, years = 0): number {
  if (years <= 0) return 0;
  if (driftMemo.seed === seed && driftMemo.years === years) return driftMemo.value;
  const base = fbm(3.7, 7.7, seed ^ 0xc11a, 2);
  const now = fbm(3.7 + years * 0.004, 7.7, seed ^ 0xc11a, 2);
  const value = Math.max(-0.12, Math.min(0.12, (now - base) * 0.3));
  driftMemo = { seed, years, value };
  return value;
}

/** The warm belt's centre row — moves with the seed, and
 * drifts slowly with the centuries (0 at year 0, so the
 * year-0 world is unchanged): the equator wanders up to
 * ~±24 tiles, which drags the temperature bands — and the
 * biomes that follow them — across the map over deep time.
 * Memoized per (seed, years), like the drift above. */
let equatorMemo = { seed: -1, years: -1, value: 0 };
export function equatorY(seed: number, years = 0): number {
  const base = (hash2(0, 0, seed ^ 0xe9a7) - 0.5) * 240;
  if (years <= 0) return base;
  if (equatorMemo.seed === seed && equatorMemo.years === years) return equatorMemo.value;
  const wob = fbm(11.1 + years * 0.002, 3.3, seed ^ 0xe9b, 2) - fbm(11.1, 3.3, seed ^ 0xe9b, 2);
  const value = base + Math.max(-60, Math.min(60, wob * 120));
  equatorMemo = { seed, years, value };
  return value;
}

export function temperatureAt(x: number, y: number, seed: number, years = 0): number {
  const e = elevationAt(x, y, seed, years);
  const lat = Math.abs(y - equatorY(seed, years)) / 360;
  const noise = (fbm(x * 0.01 + 2.2, y * 0.01 + 6.6, seed ^ 0x7e9, 2) - 0.5) * 0.3;
  return clamp01(1 - lat * 1.5 - Math.max(0, e - 0.45) * 1.1 + noise + climateDriftTemp(seed, years));
}

export function rainfallAt(x: number, y: number, seed: number): number {
  const broad = fbm(x * 0.012 + 11.1, y * 0.012 + 6.6, seed ^ 0x9a1, 3);
  const fine = fbm(x * 0.03 + 1.3, y * 0.03 + 8.9, seed ^ 0x9a2, 2);
  return clamp01(broad * 0.8 + fine * 0.2);
}

export function humidityAt(x: number, y: number, seed: number): number {
  const fine = fbm(x * 0.015 + 5.5, y * 0.015 + 3.3, seed ^ 0x11, 2);
  return clamp01(rainfallAt(x, y, seed) * 0.65 + fine * 0.35);
}

// — Biomes —

/** The biome of one tile. Water biomes come from the basin field;
 * land biomes from temperature + rainfall + elevation, with the
 * decision borders perturbed by noise so they wander naturally
 * instead of drawing hard straight lines. */
export function biomeAt(x: number, y: number, seed: number, years = 0): Biome {
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return isOceanWater(x, y, seed) ? 'ocean' : 'lake';
  const temp =
    temperatureAt(x, y, seed, years) +
    (fbm(x * 0.05 + 4.4, y * 0.05 + 2.2, seed ^ 0xb1, 2) - 0.5) * 0.15;
  const rain =
    rainfallAt(x, y, seed) +
    (fbm(x * 0.05 + 9.9, y * 0.05 + 7.7, seed ^ 0xb2, 2) - 0.5) * 0.15;
  if (e >= 0.82 && mountainStrength(x, y, seed) > 0.18) return 'mountain';
  if (temp < 0.16) return 'snow';
  if (temp < 0.3) return 'tundra';
  // Beach is a shore strip, not an elevation band: only land just
  // above sea level AND next to water.
  if (e < SEA_LEVEL + 0.035 && waterNeighbour(x, y, seed, years)) return 'beach';
  if (e < SEA_LEVEL + 0.03 && rain > 0.6) return 'wetland';
  if (rain > 0.72 && temp >= 0.3) return 'denseForest';
  if (rain > 0.55) return 'forest';
  if (temp > 0.62 && rain < 0.38) return 'desert';
  return 'grassland';
}

/** A land tile counts as shore if a cardinal neighbour is water. */
function waterNeighbour(x: number, y: number, seed: number, years = 0): boolean {
  return (
    elevationAt(x - 1, y, seed, years) < SEA_LEVEL ||
    elevationAt(x + 1, y, seed, years) < SEA_LEVEL ||
    elevationAt(x, y - 1, seed, years) < SEA_LEVEL ||
    elevationAt(x, y + 1, seed, years) < SEA_LEVEL
  );
}

/** Base terrain without rivers — the river overlay is applied by
 * the World class (rivers need the cached river systems). */
export function baseTerrainAt(x: number, y: number, seed: number, years = 0): Terrain {
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return e < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
  const biome = biomeAt(x, y, seed, years);
  if (biome === 'beach') return 'sand';
  if (waterNeighbour(x, y, seed, years)) return 'sand';
  if (biome === 'mountain') return e >= 0.93 ? 'rock' : temperatureAt(x, y, seed, years) < 0.3 ? 'snow' : 'rock';
  if (biome === 'snow') return 'snow';
  if (biome === 'desert') return 'sand';
  if (biome === 'wetland') return 'wetland';
  if (biome === 'tundra') return 'grass';
  if (isTreeTile(x, y, seed, years)) return 'tree';
  // Dry dirt patches on parched grassland.
  if (biome === 'grassland' && rainfallAt(x, y, seed) < 0.36) {
    const dirt = fbm(x * 0.06 + 31, y * 0.06 + 17, seed ^ 0xd127, 2);
    if (dirt > 0.56) return 'dirt';
  }
  return 'grass';
}

/** Grass shade variation, per tile — cosmetic, from the same hash. */
export function grassShade(x: number, y: number, seed: number): number {
  return hash2(x, y, seed ^ 0x6a55);
}

// — Vegetation —

const TREE_DENSITY: Record<Biome, number> = {
  ocean: 0,
  lake: 0,
  beach: 0.06,
  grassland: 0.1,
  forest: 0.42,
  denseForest: 0.72,
  desert: 0.03, // sparse: acacia and baobab on the dry edge
  tundra: 0.04,
  snow: 0.08,
  mountain: 0.02,
  wetland: 0.14,
};

/** Is this tile a tree? Density by biome, groves from a
 * mid-frequency field, and a slow clearing field that opens
 * natural clearings inside forests. Tree lines hug water:
 * a land tile beside a river, lake or shore is likelier to
 * hold a tree, so rivers and coasts read as lined with
 * trees instead of bare grass. */
export function isTreeTile(x: number, y: number, seed: number, years = 0): boolean {
  const biome = biomeAt(x, y, seed, years);
  const density = TREE_DENSITY[biome];
  if (density <= 0) return false;
  if (elevationAt(x, y, seed, years) < SEA_LEVEL) return false;
  const grove = fbm(x * 0.06 + 51, y * 0.06 + 23, seed ^ 0x6e9, 2);
  const clearing = fbm(x * 0.015 + 9, y * 0.015 + 4, seed ^ 0xc1ea, 2);
  const clearingFactor = clearing > 0.42 ? 1 : 0.25;
  // Water's edge: rivers, lakes and shores grow tree lines.
  const waterside =
    (biome === 'grassland' || biome === 'forest' || biome === 'denseForest' || biome === 'wetland' || biome === 'beach') &&
    waterNeighbour(x, y, seed, years)
      ? 1.6
      : 1;
  return hash2(x, y, seed ^ 0x7e55) < density * (0.55 + grove * 0.9) * clearingFactor * waterside;
}

/** The tree species on a tree tile, by biome. Null elsewhere.
 * 21 species, all biome-gated and deterministic from the same
 * hash — a tile's species never changes for a seed. */
export function treeSpeciesAt(x: number, y: number, seed: number, years = 0): TreeSpecies | null {
  if (!isTreeTile(x, y, seed, years)) return null;
  const biome = biomeAt(x, y, seed, years);
  const r = hash2(x, y, seed ^ 0x7e9);
  switch (biome) {
    case 'tundra':
    case 'snow':
      return r < 0.55 ? 'spruce' : r < 0.85 ? 'pine' : 'cedar';
    case 'wetland':
      if (r < 0.4) return 'willow';
      if (r < 0.62) return 'mangrove';
      if (r < 0.82) return 'oak';
      return 'ash';
    case 'beach':
      if (r < 0.55) return 'palm';
      if (r < 0.8) return 'mangrove';
      return 'oak';
    case 'mountain':
      return r < 0.6 ? 'pine' : 'cedar';
    case 'desert':
      return r < 0.6 ? 'acacia' : 'baobab';
    case 'forest':
    case 'denseForest': {
      // Temperate forest: oaks and birches still dominate, with
      // maple, ash, elm and chestnut mixed in, a redwood grove
      // share, and wild fruit trees people can find and eat.
      if (r < 0.06) return 'apple';
      if (r < 0.11) return 'pear';
      if (r < 0.15) return 'cherry';
      if (r < 0.17) return 'plum';
      if (r < 0.29) return 'maple';
      if (r < 0.37) return 'ash';
      if (r < 0.45) return 'elm';
      if (r < 0.52) return 'chestnut';
      if (r < 0.57) return 'redwood';
      if (r < 0.6) return 'bamboo';
      if (r < 0.85) return 'oak';
      return 'birch';
    }
    default:
      if (r < 0.08) return 'apple';
      if (r < 0.12) return 'plum';
      if (r < 0.2) return 'cypress';
      if (r < 0.3) return 'acacia';
      if (r < 0.4) return 'elm';
      if (r < 0.72) return 'oak';
      return 'birch';
  }
}

/** Ground decoration on a land tile: grass tufts, bushes, flowers,
 * or nothing. Cosmetic only — the renderer draws these on top.
 * Understory: a tile beside a tree is likelier to hold a bush
 * or flower, so big trees stand in denser undergrowth instead
 * of bare grass. */
export function decorationAt(x: number, y: number, seed: number, years = 0): 'tuft' | 'bush' | 'flower' | 'cactus' | null {
  const biome = biomeAt(x, y, seed, years);
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return null;
  if (isTreeTile(x, y, seed, years)) return null;
  const r = hash2(x, y, seed ^ 0xdecc);
  if (biome === 'desert') return r < 0.06 ? 'cactus' : null;
  if (biome === 'snow' || biome === 'mountain') return null;
  // Under a neighbour tree the floor is thicker: bushes and
  // flowers crowd in, tufts fill the rest.
  const nearTree =
    isTreeTile(x + 1, y, seed, years) || isTreeTile(x - 1, y, seed, years) ||
    isTreeTile(x, y + 1, seed, years) || isTreeTile(x, y - 1, seed, years);
  if (biome === 'wetland') return r < (nearTree ? 0.2 : 0.12) ? 'bush' : r < (nearTree ? 0.34 : 0.2) ? 'tuft' : null;
  if (r < (nearTree ? 0.18 : 0.1)) return 'bush';
  if (r < (nearTree ? 0.3 : 0.2)) return 'flower';
  if (r < (nearTree ? 0.6 : 0.45)) return 'tuft';
  return null;
}

// — Geology —

function veinAt(x: number, y: number, seed: number, oreSeed: number, ox: number, oy: number): number {
  return fbm(x * 0.045 + ox, y * 0.045 + oy, seed ^ oreSeed, 2);
}

/** The ore deposit under a tile, if any. Veins are blobby fbm
 * fields; rarer ores win over common ones where they overlap.
 * Thresholds are high on purpose: a deposit is a concentrated
 * pocket of ore, not a wash over the whole landscape (at the old
 * 0.64–0.71 thresholds 84% of all land held an ore). Queryable
 * per tile — no mining gameplay yet. */
export function oreAt(x: number, y: number, seed: number, years = 0): Ore | null {
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return null;
  if (e > 0.62 && veinAt(x, y, seed, 0x601d, 3.3, 7.7) > 0.82) return 'gold';
  if (veinAt(x, y, seed, 0x511e, 9.1, 2.2) > 0.86) return 'silver';
  if (e > 0.5 && veinAt(x, y, seed, 0x190, 5.5, 1.1) > 0.83) return 'iron';
  if (e < 0.65 && veinAt(x, y, seed, 0xc0e, 8.8, 4.4) > 0.84) return 'copper';
  if (veinAt(x, y, seed, 0x71, 2.2, 6.6) > 0.82) return 'tin';
  if (veinAt(x, y, seed, 0xc04, 7.7, 9.9) > 0.8) return 'coal';
  return null;
}

/** Surface rock layer — a proxy for the soil/rock strata under
 * the tile, driven by elevation. */
export function rockLayerAt(x: number, y: number, seed: number, years = 0): RockLayer {
  const e = elevationAt(x, y, seed, years);
  if (e > 0.78) return 'granite';
  if (e > 0.6) return 'basalt';
  if (e > 0.48) return 'sandstone';
  if (e > SEA_LEVEL + 0.05) return 'clay';
  return 'topsoil';
}

// — Geological regions —
//
// The world is divided into broad geological regions (~125 tiles
// across, seeded): each region has an id and a mineral richness
// that scales how much ore its deposits hold. Different regions
// hold different amounts — and, through the host-rock gates,
// different mixes — of resources.

export interface GeoRegion {
  /** 0..7, a coarse seeded region id. */
  id: number;
  /** 0.6..1.4: how much ore this region's deposits hold. */
  richness: number;
}

export function geoRegionAt(x: number, y: number, seed: number): GeoRegion {
  const id = Math.floor(valueNoise(x * 0.008 + 3.7, y * 0.008 + 9.1, seed ^ 0x6e0) * 8);
  const richness = 0.6 + 0.8 * fbm(x * 0.01 + 1.9, y * 0.01 + 4.4, seed ^ 0x6e1, 2);
  return { id, richness };
}

/** How much ore a deposit tile holds (units), 0 where there is
 * no deposit. Pure function of (seed, x, y): base amount by
 * abundance tier, scaled by the geological region's richness
 * and a per-tile hash. Extraction state lives in the sim, not
 * here — this is always the full, untouched amount. */
export function depositAmountAt(x: number, y: number, seed: number, years = 0): number {
  const sym = elementAt(x, y, seed, years);
  if (!sym) return 0;
  const def = elementBySymbol(sym);
  if (!def) return 0;
  const base: Record<AbundanceTier, number> = {
    abundant: 350,
    common: 140,
    uncommon: 55,
    rare: 18,
    trace: 0,
    none: 0,
  };
  const { richness } = geoRegionAt(x, y, seed);
  return Math.round(base[def.tier] * richness * (0.7 + 0.6 * hash2(x, y, seed ^ 0xa904)));
}

// — Elements: the full periodic table as world deposits —
//
// The six legacy ores stay exactly as they were (same fields,
// same hooks): they are the elements Fe, Cu, Sn, C, Au, Ag.
// Everything else comes from one shared vein field: a tile holds
// a deposit when the field runs high, and which element it holds
// is a weighted roll (rarity-tiered) over the elements that can
// occur in that tile's host rock and setting. Gases, seawater
// ions and decay products never form veins — they are present in
// air, water, rock and uranium ore instead (elementPresenceAt).

const ORE_ELEMENT: Record<Ore, string> = {
  copper: 'Cu',
  iron: 'Fe',
  tin: 'Sn',
  coal: 'C',
  gold: 'Au',
  silver: 'Ag',
};
const ELEMENT_TO_ORE: Record<string, Ore> = {
  Cu: 'copper',
  Fe: 'iron',
  Sn: 'tin',
  C: 'coal',
  Au: 'gold',
  Ag: 'silver',
};

/** The concentrated element deposit under a tile, by symbol, or
 * null. Legacy ores first (unchanged behaviour), then the shared
 * vein field with a rarity-weighted pick. Land only. */
export function elementAt(x: number, y: number, seed: number, years = 0): string | null {
  const legacy = oreAt(x, y, seed, years);
  if (legacy) return ORE_ELEMENT[legacy];
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return null;
  if (veinAt(x, y, seed, 0xE1E9, 11.1, 3.3) <= 0.7) return null;
  const layer = rockLayerAt(x, y, seed, years);
  const biome = biomeAt(x, y, seed, years);
  let gate: '' | BiomeGate = '';
  if (biome === 'desert' || biome === 'beach') gate = 'desert';
  else if (biome === 'mountain') gate = 'mountain';
  else if (biome === 'denseForest' || biome === 'forest') gate = 'warm-wet';
  // Evaporites also form on dry open ground, not just desert.
  else if (biome === 'grassland' && rainfallAt(x, y, seed) < 0.38) gate = 'desert';
  return pickElement(layer, gate, hash2(x, y, seed ^ 0xE1E));
}

/** Everything present at one tile: a concentrated deposit (if
 * any), plus what the air, the water, the rock underfoot and —
 * on uranium/thorium ground — the decay chain hold. */
export function elementPresenceAt(x: number, y: number, seed: number, years = 0): string[] {
  const found = new Set<string>();
  const dep = elementAt(x, y, seed, years);
  if (dep) found.add(dep);
  const e = elevationAt(x, y, seed, years);
  if (e >= SEA_LEVEL) {
    for (const s of AIR_ELEMENTS) found.add(s);
    found.add('Si');
    found.add('Al');
    if (dep === 'U' || dep === 'Th') {
      for (const s of DECAY_ELEMENTS) found.add(s);
      found.add('Rn');
    }
  } else {
    found.add('H');
    found.add('O');
    if (isOceanWater(x, y, seed)) {
      for (const s of SEAWATER_ELEMENTS) found.add(s);
    } else {
      found.add('Ca');
      found.add('Mg');
      found.add('Na');
      found.add('Si');
    }
  }
  return [...found];
}

// — Wildlife distribution (data only) —

/** Habitat class of a tile — where wildlife of each kind lives.
 * No animals are rendered or simulated yet; this is the
 * distribution data the wildlife pass will build on. */
export function habitatAt(x: number, y: number, seed: number, years = 0): Habitat {
  const e = elevationAt(x, y, seed, years);
  if (e < SEA_LEVEL) return isOceanWater(x, y, seed) ? 'ocean' : 'freshwater';
  const biome = biomeAt(x, y, seed, years);
  switch (biome) {
    case 'beach':
      return 'shore';
    case 'forest':
    case 'denseForest':
    case 'wetland':
      return biome === 'wetland' ? 'wetland' : 'woodland';
    case 'desert':
      return 'desert';
    case 'tundra':
    case 'snow':
      return 'tundra';
    case 'mountain':
      return 'alpine';
    default:
      return 'plains';
  }
}

// — Rivers —
//
// A river is born in one 64-tile source cell: the highest of 24
// seeded candidate points, if it stands above sea level + 0.14.
// From there it walks downhill by steepest descent (8 neighbours,
// a memoised elevation lookup) until it reaches the sea or a
// lake, or it strands in a pit — in which case a small lake pools
// around the pit. One or two tributaries start near the upper
// stem and walk downhill the same way. A river system depends
// only on (seed, cell), so every chunk that can see it builds the
// same river tiles; systems are cached per World, never
// recomputed. A river can run at most ~160 tiles, so a chunk only
// needs the systems of cells within RIVER_REACH of its bounds.

export const RIVER_CELL = 64;
export const RIVER_REACH = 200;
const MAX_WALK = 160;
const MAX_TRIBUTARY = 80;

interface RiverSystem {
  /** "x,y" -> flow count (how many paths pass through). */
  tiles: Map<string, number>;
  /** "x,y" of pit lakes. */
  lakes: Set<string>;
  /** Main stems + tributaries, in flow order, for tests/probes. */
  paths: Array<Array<[number, number]>>;
  /** Lazily built chunk index (16-tile chunks): without it,
   * every riverTilesIn call scanned ALL tiles of ALL systems
   * within 200 tiles — ~15k string splits for one chunk query
   * — which is what made 24x hitch (startCenter -> riverAt)
   * and globe rows cost 100ms+ over fresh territory. */
  tilesByChunk?: Map<string, Array<[number, number, number]>>;
  lakesByChunk?: Map<string, Array<[number, number]>>;
}

/** Build the per-chunk index for a river system, once: each
 * tile is parsed out of its "x,y" key a single time for the
 * system's whole lifetime instead of once per query. */
function indexRiverSystem(s: RiverSystem): void {
  if (s.tilesByChunk) return;
  const tbc = new Map<string, Array<[number, number, number]>>();
  for (const [k, flow] of s.tiles) {
    const [x, y] = k.split(',').map(Number);
    const ck = `${Math.floor(x / CHUNK_TILES)},${Math.floor(y / CHUNK_TILES)}`;
    let arr = tbc.get(ck);
    if (!arr) { arr = []; tbc.set(ck, arr); }
    arr.push([x, y, flow]);
  }
  const lbc = new Map<string, Array<[number, number]>>();
  for (const k of s.lakes) {
    const [x, y] = k.split(',').map(Number);
    const ck = `${Math.floor(x / CHUNK_TILES)},${Math.floor(y / CHUNK_TILES)}`;
    let arr = lbc.get(ck);
    if (!arr) { arr = []; lbc.set(ck, arr); }
    arr.push([x, y]);
  }
  s.tilesByChunk = tbc;
  s.lakesByChunk = lbc;
}

const keyOf = (x: number, y: number): string => `${x},${y}`;

function walkDownhill(
  seed: number,
  sx: number,
  sy: number,
  maxSteps: number,
  memo: Map<string, number>,
  stopAt: (x: number, y: number) => boolean,
  years = 0,
): Array<[number, number]> {
  const elev = (x: number, y: number): number => {
    const k = keyOf(x, y);
    let v = memo.get(k);
    if (v === undefined) {
      v = elevationAt(x, y, seed, years);
      memo.set(k, v);
    }
    return v;
  };
  const path: Array<[number, number]> = [[sx, sy]];
  let x = sx;
  let y = sy;
  for (let step = 0; step < maxSteps; step++) {
    const here = elev(x, y);
    if (here < SEA_LEVEL) break; // reached the sea or a lake
    if (stopAt(x, y)) break;
    let bestX = x;
    let bestY = y;
    let bestE = here;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const e = elev(x + dx, y + dy);
        if (e < bestE - 1e-9) {
          bestE = e;
          bestX = x + dx;
          bestY = y + dy;
        }
      }
    }
    if (bestX === x && bestY === y) break; // pit — a lake pools here
    x = bestX;
    y = bestY;
    path.push([x, y]);
  }
  return path;
}

function makeLake(
  seed: number,
  px: number,
  py: number,
  memo: Map<string, number>,
  years = 0,
): Set<string> {
  const elev = (x: number, y: number): number => {
    const k = keyOf(x, y);
    let v = memo.get(k);
    if (v === undefined) {
      v = elevationAt(x, y, seed, years);
      memo.set(k, v);
    }
    return v;
  };
  const pitE = elev(px, py);
  const lake = new Set<string>();
  const queue: Array<[number, number]> = [[px, py]];
  lake.add(keyOf(px, py));
  while (queue.length > 0 && lake.size < 60) {
    const [cx, cy] = queue.pop()!;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (Math.abs(nx - px) > 10 || Math.abs(ny - py) > 10) continue;
        const k = keyOf(nx, ny);
        if (lake.has(k)) continue;
        const e = elev(nx, ny);
        if (e < SEA_LEVEL || e > pitE + 0.03) continue;
        lake.add(k);
        queue.push([nx, ny]);
      }
    }
  }
  return lake;
}

function generateRiverSystem(seed: number, cellX: number, cellY: number, years = 0): RiverSystem {
  const system: RiverSystem = { tiles: new Map(), lakes: new Set(), paths: [] };
  const cellSeed = (hash2(cellX, cellY, seed ^ 0x91e9) * 2147483647) | 0;
  const rng = mulberry32(cellSeed);
  // Not every cell gets a river.
  if (rng() > 0.7) return system;
  const memo = new Map<string, number>();
  // Highest of 24 seeded candidate points in the cell.
  let sx = 0;
  let sy = 0;
  let bestE = -1;
  for (let i = 0; i < 24; i++) {
    const x = cellX * RIVER_CELL + Math.floor(rng() * RIVER_CELL);
    const y = cellY * RIVER_CELL + Math.floor(rng() * RIVER_CELL);
    const e = elevationAt(x, y, seed, years);
    if (e > bestE) {
      bestE = e;
      sx = x;
      sy = y;
    }
  }
  if (bestE < SEA_LEVEL + 0.14) return system;
  const addPath = (path: Array<[number, number]>): void => {
    for (const [x, y] of path) {
      const k = keyOf(x, y);
      system.tiles.set(k, (system.tiles.get(k) ?? 0) + 1);
    }
    system.paths.push(path);
  };
  const main = walkDownhill(seed, sx, sy, MAX_WALK, memo, () => false, years);
  addPath(main);
  // Pit at the end of the main stem? Pool a lake there.
  const [lx, ly] = main[main.length - 1];
  if (elevationAt(lx, ly, seed, years) >= SEA_LEVEL) {
    for (const k of makeLake(seed, lx, ly, memo, years)) system.lakes.add(k);
  }
  // Tributaries: start near the upper stem, walk downhill, join
  // the stem (or the sea) on their own.
  const tribCount = 1 + Math.floor(rng() * 2);
  for (let t = 0; t < tribCount && main.length > 8; t++) {
    const idx = Math.floor(rng() * Math.floor(main.length * 0.66)) + 2;
    const [bx, by] = main[idx];
    const [px, py] = main[Math.min(idx + 1, main.length - 1)];
    // Perpendicular offset from the stem direction.
    const dx = px - bx;
    const dy = py - by;
    const off = 3 + Math.floor(rng() * 4);
    const side = rng() < 0.5 ? 1 : -1;
    const tx = bx + -dy * off * side;
    const ty = by + dx * off * side;
    const trib = walkDownhill(seed, tx, ty, MAX_TRIBUTARY, memo, (x, y) =>
      system.tiles.has(keyOf(x, y)),
      years,
    );
    if (trib.length > 4) addPath(trib);
  }
  return system;
}

/** A disaster's lasting mark on one tile: a terrain override
 * (lava, flood water, mudslide rock, tsunami sand, charred
 * dirt), an elevation nudge, a rock-layer change, or live lava
 * heat. The static world functions never see these — only the
 * World class consults them, so the pure world stays pure and
 * the living layer owns the scars. */
export interface TileOverride {
  terrain?: Terrain;
  elevationDelta?: number;
  rockLayer?: RockLayer;
  /** 0..1 lava heat; > 0 means the tile is flowing lava. */
  lava?: number;
}

export class World {
  readonly seed: number;
  /** Game years elapsed — the plate-drift clock. */
  years = 0;
  private chunks = new Map<string, Terrain[][]>();
  private riverCache = new Map<string, RiverSystem>();
  private elevCache = new Map<string, number>();
  /** Disaster scars, keyed "x,y". */
  private overrides = new Map<string, TileOverride>();
  /** Bumped on every scar/heal: startCenter's answer is a
   * pure function of (seed, years, overrides), so this is
   * part of its memo key. */
  private overrideVersion = 0;
  /** Memoised start centre (see startCenter). */
  private startCenterCache: { x: number; y: number; years: number; ov: number } | null = null;

  /** Cache caps: the terrain caches are pure functions of the
   * seed, so evicting an entry only costs a regeneration on
   * revisit — but unbounded they grow without limit while the
   * globe scrolls (measured 2026-12-05: +~12MB per 1,000 tiles
   * of globe travel, mostly per-tile elevation memos), which is
   * what kills the phone tab white. 2048 chunks = 512k tiles
   * around the camera, far more than the globe's ±256-tile
   * bake window; the elevation memo holds one bake window. */
  private static readonly CHUNK_CACHE_MAX = 2048;
  private static readonly ELEV_CACHE_MAX = 262144;
  private static readonly RIVER_CACHE_MAX = 512;

  /** How many entries each terrain cache holds (probe/tests). */
  cacheSizes(): { chunks: number; elev: number; rivers: number } {
    return { chunks: this.chunks.size, elev: this.elevCache.size, rivers: this.riverCache.size };
  }

  constructor(seed: number) {
    this.seed = seed;
  }

  /** Set the plate-drift clock. Clears the caches that depend
   * on elevation when the year actually changes (once per 120
   * game days, so this is rare). */
  setYears(n: number): void {
    const y = Math.max(0, Math.floor(n));
    if (y === this.years) return;
    this.years = y;
    this.elevCache.clear();
    this.chunks.clear();
    this.riverCache.clear();
  }

  /** Elevation with a per-World memo (render shading calls it
   * every frame for the same tiles), at the current plate year,
   * plus any disaster elevation nudge on the tile. */
  elevation(x: number, y: number): number {
    const k = keyOf(x, y);
    let v = this.elevCache.get(k);
    if (v === undefined) {
      v = elevationAt(x, y, this.seed, this.years);
      this.elevCache.set(k, v);
      // FIFO cap (oldest first — the tiles behind the camera).
      while (this.elevCache.size > World.ELEV_CACHE_MAX) {
        const first = this.elevCache.keys().next().value;
        if (first === undefined) break;
        this.elevCache.delete(first);
      }
    } else {
      // LRU touch: a tile the renderer reads every frame stays
      // cached; only cold tiles age out.
      this.elevCache.delete(k);
      this.elevCache.set(k, v);
    }
    const ov = this.overrides.get(k);
    if (ov?.elevationDelta) v += ov.elevationDelta;
    return v;
  }

  /** The biome / rock layer / temperature of a tile at the
   * current plate year (rock layer honours disaster scars). */
  biome(x: number, y: number): Biome {
    return biomeAt(x, y, this.seed, this.years);
  }

  rockLayer(x: number, y: number): RockLayer {
    const ov = this.overrides.get(keyOf(x, y));
    if (ov?.rockLayer) return ov.rockLayer;
    return rockLayerAt(x, y, this.seed, this.years);
  }

  temperature(x: number, y: number): number {
    return temperatureAt(x, y, this.seed, this.years);
  }

  /** A disaster's scar on a tile, or null. */
  overrideAt(x: number, y: number): TileOverride | null {
    return this.overrides.get(keyOf(x, y)) ?? null;
  }

  /** Lava heat on a tile, 0 when there is none. */
  lavaAt(x: number, y: number): number {
    return this.overrides.get(keyOf(x, y))?.lava ?? 0;
  }

  /** Scar a tile (or update its scar). Clears the cached
   * chunk and elevation for it, so the next render re-bakes. */
  setTileOverride(x: number, y: number, patch: TileOverride): void {
    const k = keyOf(x, y);
    const cur = this.overrides.get(k) ?? {};
    this.overrides.set(k, { ...cur, ...patch });
    this.overrideVersion++;
    this.elevCache.delete(k);
    this.chunks.delete(`${Math.floor(x / CHUNK_TILES)},${Math.floor(y / CHUNK_TILES)}`);
  }

  /** Heal a tile back to its pure static state. */
  clearTileOverride(x: number, y: number): void {
    const k = keyOf(x, y);
    if (!this.overrides.delete(k)) return;
    this.overrideVersion++;
    this.elevCache.delete(k);
    this.chunks.delete(`${Math.floor(x / CHUNK_TILES)},${Math.floor(y / CHUNK_TILES)}`);
  }

  /** All scarred tiles, "x,y" — for tests and the probe. */
  overrideKeys(): string[] {
    return [...this.overrides.keys()];
  }

  /** Tectonic plates at the current drift year. */
  plateAt(x: number, y: number): number {
    return plateIdAt(x, y, this.seed, this.years);
  }

  boundaryAt(x: number, y: number): Boundary | null {
    return plateBoundaryAt(x, y, this.seed, this.years);
  }

  volcanoes(): Volcano[] {
    return plateVolcanoes(this.seed);
  }

  volcanoAt(x: number, y: number): Volcano | null {
    return plateVolcanoAt(x, y, this.seed);
  }

  private riverSystem(cellX: number, cellY: number): RiverSystem {
    const k = keyOf(cellX, cellY);
    let s = this.riverCache.get(k);
    if (!s) {
      s = generateRiverSystem(this.seed, cellX, cellY, this.years);
      this.riverCache.set(k, s);
      while (this.riverCache.size > World.RIVER_CACHE_MAX) {
        const first = this.riverCache.keys().next().value;
        if (first === undefined) break;
        this.riverCache.delete(first);
      }
    }
    return s;
  }

  /** River systems whose rivers could reach the given bounds. */
  private systemsFor(x0: number, y0: number, x1: number, y1: number): RiverSystem[] {
    const out: RiverSystem[] = [];
    const c0x = Math.floor((x0 - RIVER_REACH) / RIVER_CELL);
    const c1x = Math.floor((x1 + RIVER_REACH) / RIVER_CELL);
    const c0y = Math.floor((y0 - RIVER_REACH) / RIVER_CELL);
    const c1y = Math.floor((y1 + RIVER_REACH) / RIVER_CELL);
    for (let cy = c0y; cy <= c1y; cy++) {
      for (let cx = c0x; cx <= c1x; cx++) out.push(this.riverSystem(cx, cy));
    }
    return out;
  }

  /** River + lake water tiles in a region: "x,y" -> flow.
   * Busy stretches (flow >= 2) widen by one tile to the side.
   * Reads only the 16-tile chunks overlapping the region
   * (per-system index) instead of every tile of every nearby
   * system — the old scan was ~15k string splits per call. */
  riverTilesIn(x0: number, y0: number, x1: number, y1: number): Map<string, number> {
    const out = new Map<string, number>();
    const ccx0 = Math.floor(x0 / CHUNK_TILES);
    const ccx1 = Math.floor(x1 / CHUNK_TILES);
    const ccy0 = Math.floor(y0 / CHUNK_TILES);
    const ccy1 = Math.floor(y1 / CHUNK_TILES);
    for (const s of this.systemsFor(x0, y0, x1, y1)) {
      indexRiverSystem(s);
      for (let cy = ccy0; cy <= ccy1; cy++) {
        for (let cx = ccx0; cx <= ccx1; cx++) {
          const ck = `${cx},${cy}`;
          const arr = s.tilesByChunk!.get(ck);
          if (arr) {
            for (const [x, y, flow] of arr) {
              if (x < x0 || x > x1 || y < y0 || y > y1) continue;
              out.set(keyOf(x, y), flow);
              if (flow >= 2) {
                // Widen to one deterministic side.
                const side = hash2(x, y, this.seed ^ 0x1d) < 0.5 ? 1 : -1;
                const wk = keyOf(x + side, y);
                if (!out.has(wk)) out.set(wk, 1);
              }
            }
          }
          const larr = s.lakesByChunk!.get(ck);
          if (larr) {
            for (const [x, y] of larr) {
              if (x < x0 || x > x1 || y < y0 || y > y1) continue;
              const k = keyOf(x, y);
              if (!out.has(k)) out.set(k, 0);
            }
          }
        }
      }
    }
    return out;
  }

  /** Is this tile river/lake water from a river system?
   * Membership checks against the nearby systems — NOT a
   * full riverTilesIn scan (that made one tile cost ~15k
   * string splits, and startCenter calls this hundreds of
   * times per ship-route recompute). Note the widening rule
   * does NOT apply here: riverTilesIn adds a busy river's
   * side tile at (x±1, y), never at (x, y) itself, so a
   * 1-tile query's size is set by membership alone — the
   * old riverAt was exactly this membership test. */
  riverAt(x: number, y: number): boolean {
    const k = keyOf(x, y);
    for (const s of this.systemsFor(x, y, x, y)) {
      if (s.tiles.has(k) || s.lakes.has(k)) return true;
    }
    return false;
  }

  /** River paths (in flow order) clipped to a region. */
  riverPaths(x0: number, y0: number, x1: number, y1: number): Array<Array<[number, number]>> {
    const out: Array<Array<[number, number]>> = [];
    for (const s of this.systemsFor(x0, y0, x1, y1)) {
      for (const path of s.paths) {
        const clipped = path.filter(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
        if (clipped.length >= 4) out.push(clipped);
      }
    }
    return out;
  }

  /** Concentrated element deposits in a region: one entry per
   * tile that holds one. Capped — the map overlay only ever asks
   * for its own neighbourhood. */
  depositsIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    max = 5000,
  ): Array<{ x: number; y: number; element: string }> {
    const out: Array<{ x: number; y: number; element: string }> = [];
    for (let y = y0; y <= y1 && out.length < max; y++) {
      for (let x = x0; x <= x1 && out.length < max; x++) {
        const el = elementAt(x, y, this.seed, this.years);
        if (el) out.push({ x, y, element: el });
      }
    }
    return out;
  }

  tileAt(x: number, y: number): Terrain {
    const cx = Math.floor(x / CHUNK_TILES);
    const cy = Math.floor(y / CHUNK_TILES);
    const chunk = this.chunk(cx, cy);
    return chunk[y - cy * CHUNK_TILES][x - cx * CHUNK_TILES];
  }

  /** One chunk, 16x16 rows of terrain. Generated once, cached. */
  chunk(cx: number, cy: number): Terrain[][] {
    const key = `${cx},${cy}`;
    const cached = this.chunks.get(key);
    if (cached) return cached;
    const x0 = cx * CHUNK_TILES;
    const y0 = cy * CHUNK_TILES;
    const rivers = this.riverTilesIn(x0, y0, x0 + CHUNK_TILES - 1, y0 + CHUNK_TILES - 1);
    const rows: Terrain[][] = [];
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      const row: Terrain[] = [];
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        let t: Terrain;
        if (rivers.has(keyOf(x, y))) {
          t = this.elevation(x, y) < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
        } else {
          t = baseTerrainAt(x, y, this.seed, this.years);
        }
        // A disaster scar overrides the static terrain.
        const ov = this.overrides.get(keyOf(x, y));
        if (ov?.terrain) t = ov.terrain;
        row.push(t);
      }
      rows.push(row);
    }
    this.chunks.set(key, rows);
    // FIFO cap (oldest first — the chunks behind the camera).
    // Regeneration is deterministic, so eviction is invisible.
    while (this.chunks.size > World.CHUNK_CACHE_MAX) {
      const first = this.chunks.keys().next().value;
      if (first === undefined || first === key) break;
      this.chunks.delete(first);
    }
    return rows;
  }

  /** A chunk as one 256-character string (G/T/W/w/S/D/R/N/M), row-major. */
  chunkString(cx: number, cy: number): string {
    return this.chunk(cx, cy)
      .map((row) => row.map((t) => CODE[t]).join(''))
      .join('');
  }

  /** Where the view starts: on a river tile near the origin if
   * one exists, else on any water tile, else plain land. */
  /** Where the world starts: the first river tile near the
   * centre of the map, else the first sea tile, else (48,48).
   * Memoised — the scan calls riverAt hundreds of times and
   * shipRoutes calls this on every placement recompute, which
   * is what made 24x spend 70% of its CPU here. The answer is
   * a pure function of (seed, years, overrides). */
  startCenter(): { x: number; y: number } {
    const c = this.startCenterCache;
    if (c && c.years === this.years && c.ov === this.overrideVersion) {
      return { x: c.x, y: c.y };
    }
    let found: { x: number; y: number } | null = null;
    for (let r = 0; r <= 120 && !found; r += 8) {
      for (let y = 48 - r; y <= 48 + r; y += 4) {
        for (let x = 48 - r; x <= 48 + r; x += 4) {
          if (this.riverAt(x, y)) { found = { x, y }; break; }
        }
        if (found) break;
      }
    }
    if (!found) {
      for (let r = 0; r <= 120 && !found; r += 8) {
        for (let y = 48 - r; y <= 48 + r; y += 4) {
          for (let x = 48 - r; x <= 48 + r; x += 4) {
            if (this.elevation(x, y) < SEA_LEVEL) { found = { x, y }; break; }
          }
          if (found) break;
        }
      }
    }
    const out = found ?? { x: 48, y: 48 };
    this.startCenterCache = { x: out.x, y: out.y, years: this.years, ov: this.overrideVersion };
    return out;
  }

  generatedChunks(): number {
    return this.chunks.size;
  }

  /** Terrain counts across every chunk generated so far. */
  counts(): Record<Terrain, number> {
    const out: Record<Terrain, number> = {
      grass: 0,
      tree: 0,
      water: 0,
      shallow: 0,
      sand: 0,
      dirt: 0,
      rock: 0,
      snow: 0,
      wetland: 0,
    };
    for (const rows of this.chunks.values()) {
      for (const row of rows) {
        for (const t of row) out[t]++;
      }
    }
    return out;
  }

  /** Region statistics: generate every chunk in a tile rect and
   * summarise terrain, biomes, ores, elements and their presence,
   * species, habitats, rivers and elevation. Used by probes and
   * the seed test. */
  regionStats(x0: number, y0: number, x1: number, y1: number): {
    terrain: Record<Terrain, number>;
    biome: Record<Biome, number>;
    ore: Record<Ore, number>;
    elements: Record<string, number>;
    presence: string[];
    species: Record<TreeSpecies, number>;
    habitat: Record<Habitat, number>;
    riverTiles: number;
    maxElev: number;
    minElev: number;
    tiles: number;
  } {
    const terrain: Record<Terrain, number> = {
      grass: 0,
      tree: 0,
      water: 0,
      shallow: 0,
      sand: 0,
      dirt: 0,
      rock: 0,
      snow: 0,
      wetland: 0,
    };
    const biome: Record<Biome, number> = {
      ocean: 0,
      lake: 0,
      beach: 0,
      grassland: 0,
      forest: 0,
      denseForest: 0,
      desert: 0,
      tundra: 0,
      snow: 0,
      mountain: 0,
      wetland: 0,
    };
    const ore: Record<Ore, number> = { copper: 0, iron: 0, tin: 0, coal: 0, gold: 0, silver: 0 };
    const elements: Record<string, number> = {};
    for (const def of DEPOSIT_ELEMENTS) elements[def.symbol] = 0;
    const species: Record<TreeSpecies, number> = { oak: 0, birch: 0, pine: 0, spruce: 0, palm: 0, willow: 0, apple: 0, pear: 0, cherry: 0, plum: 0, maple: 0, cedar: 0, cypress: 0, acacia: 0, ash: 0, elm: 0, chestnut: 0, redwood: 0, baobab: 0, mangrove: 0, bamboo: 0 };
    const habitat: Record<Habitat, number> = {
      ocean: 0,
      freshwater: 0,
      shore: 0,
      plains: 0,
      woodland: 0,
      desert: 0,
      tundra: 0,
      alpine: 0,
      wetland: 0,
    };
    let maxElev = -1;
    let minElev = 2;
    let hasLand = false;
    let hasOcean = false;
    let hasUranium = false;
    const rivers = this.riverTilesIn(x0, y0, x1, y1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = this.tileAt(x, y);
        terrain[t]++;
        const b = biomeAt(x, y, this.seed, this.years);
        biome[b]++;
        const el = elementAt(x, y, this.seed, this.years);
        if (el) {
          elements[el]++;
          const o = ELEMENT_TO_ORE[el];
          if (o) ore[o]++;
          if (el === 'U' || el === 'Th') hasUranium = true;
        }
        const sp = treeSpeciesAt(x, y, this.seed, this.years);
        if (sp) species[sp]++;
        habitat[habitatAt(x, y, this.seed, this.years)]++;
        const e = elevationAt(x, y, this.seed, this.years);
        if (e > maxElev) maxElev = e;
        if (e < minElev) minElev = e;
        if (e >= SEA_LEVEL) hasLand = true;
        else if (b === 'ocean') hasOcean = true;
      }
    }
    // Presence across the region: deposits found, plus the air
    // over any land, the seawater of any ocean, and the decay
    // chain wherever uranium/thorium ore turned up.
    const presenceSet = new Set<string>();
    for (const [sym, n] of Object.entries(elements)) if (n > 0) presenceSet.add(sym);
    if (hasLand) {
      for (const s of AIR_ELEMENTS) presenceSet.add(s);
      presenceSet.add('Si');
      presenceSet.add('Al');
    }
    if (hasOcean) for (const s of SEAWATER_ELEMENTS) presenceSet.add(s);
    if (hasUranium) {
      for (const s of DECAY_ELEMENTS) presenceSet.add(s);
      presenceSet.add('Rn');
    }
    return {
      terrain,
      biome,
      ore,
      elements,
      presence: [...presenceSet].sort(),
      species,
      habitat,
      riverTiles: rivers.size,
      maxElev,
      minElev,
      tiles: (x1 - x0 + 1) * (y1 - y0 + 1),
    };
  }
}
