// sim.ts — The Long Run world simulation: plants, soil, water,
// geology. Practical and interconnected, not a scientific model.
//
// One tick per game-day per chunk, regional updates only — never
// per frame. Deterministic: every day's randomness comes from a
// seeded stream keyed by (seed, chunk, day), so the same seed +
// the same ticks = the same state, no matter when — or in what
// order — chunks are visited. A chunk first visited late catches
// up day by day from its own day 1.
//
// Systems, and how they touch each other:
//   plants — seed → growing → mature → dead. Growth reads soil
//     moisture + fertility, sunlight (season) and temperature
//     (biome climate). Mature plants spread seeds to neighbours;
//     dead plants return nutrients to the soil.
//   soil — moisture + fertility per tile. Rain refills moisture;
//     river/lake/wetland neighbours keep soil wet; plants drink
//     and eat as they grow; dead plants feed fertility back.
//   water — rivers, lakes and ocean are the static sources
//     (world.ts); rain is the dynamic input, rolled per
//     chunk-day from the rainfall field.
//   geology — deposits hold amounts (world.ts depositAmountAt,
//     scaled by geological region richness); extraction depletes
//     them. Rock layers and regions come from world.ts too.
//
// The static world (terrain, biomes, rivers, deposits) never
// changes. The sim only owns the living layer on top of it.

import {
  CHUNK_TILES,
  SEA_LEVEL,
  mulberry32,
  elevationAt,
  temperatureAt,
  rainfallAt,
  humidityAt,
  biomeAt,
  isTreeTile,
  treeSpeciesAt,
  TREE_INFO,
  decorationAt,
  elementAt,
  depositAmountAt,
  rockLayerAt,
  geoRegionAt,
} from './world';
import type { Biome, TreeSpecies, RockLayer, GeoRegion } from './world';

export type PlantKind = 'tree' | 'bush' | 'berry' | 'mushroom' | 'flower' | 'grass' | 'crop';
export type PlantStage = 'seed' | 'growing' | 'mature' | 'dead';
/** Grain variety on a crop plant (Milestone 5). */
export type CropVariety = 'wheat' | 'barley';

/** Fruit season by species (season 0 Spring, 1 Summer, 2
 * Autumn, 3 Winter): cherries in summer, apples/pears/plums
 * in autumn. */
export const FRUIT_SEASON: Record<string, number> = {
  apple: 2,
  pear: 2,
  cherry: 1,
  plum: 2,
};

/** Food a picked fruit tree gives: wild trees feed fewer
 * mouths than a tended orchard tree. */
export const FRUIT_YIELD_WILD = 4;
export const FRUIT_YIELD_CULTIVATED = 8;

export interface PlantState {
  kind: PlantKind;
  stage: PlantStage;
  species: TreeSpecies | null;
  /** 0..1 growth within the current stage journey (1 = mature). */
  growth: number;
  /** Days alive. */
  age: number;
  /** Consecutive dry days (moisture under the drought line). */
  dryDays: number;
  /** Days spent dead (nutrients trickle back, then it clears). */
  deadDays: number;
  /** Days this plant gets to live, set at birth from its tile. */
  lifespan: number;
  /** Planted by a person (field crop / orchard tree) rather
   * than wild: yields more, and tended trees grow faster. */
  cultivated: boolean;
  /** Grain variety on a crop plant; null on other kinds. */
  variety: CropVariety | null;
  /** Last game day fruit was picked from this tree (fruit
   * regrows after ~25 days, so one tree cannot be stripped
   * daily). 0 = never picked. */
  lastPickDay: number;
}

export interface SoilState {
  /** 0..1: how wet the ground is. */
  moisture: number;
  /** 0..1: how rich the ground is. */
  fertility: number;
}

export interface SimStats {
  plants: Record<PlantStage, number>;
  kinds: Record<PlantKind, number>;
  /** Mean moisture / fertility across land tiles in the region. */
  avgMoisture: number;
  avgFertility: number;
  /** Rain days recorded in the region's chunks since day 1. */
  rainDays: number;
  /** Deposits still holding ore, and total units left. */
  depositsLeft: number;
  depositUnits: number;
  tiles: number;
}

/** Season the clock is in on a given game day (day 1 = Summer,
 * a new season every 30 days — the same rule main.ts uses). */
export function seasonOfDay(day: number): number {
  return (1 + Math.floor((day - 1) / 30)) % 4;
}

// Sunlight by season: summer longest, winter shortest.
const SEASON_LIGHT = [0.85, 1.0, 0.75, 0.55];
// Rain chance multiplier by season.
const SEASON_RAIN = [1.0, 0.75, 1.1, 0.55];

// Growth per day at perfect conditions, by kind.
const GROWTH_RATE: Record<PlantKind, number> = {
  tree: 0.05,
  bush: 0.12,
  berry: 0.08,
  mushroom: 0.22,
  flower: 0.2,
  grass: 0.3,
  crop: 0.25,
};
// Chance per day a mature plant seeds a neighbour.
const SPREAD_CHANCE: Record<PlantKind, number> = {
  tree: 0.015,
  bush: 0.04,
  berry: 0.025,
  mushroom: 0.018,
  flower: 0.06,
  grass: 0.1,
  crop: 0.05,
};
// Lifespan range (days) by kind.
const LIFESPAN: Record<PlantKind, [number, number]> = {
  tree: [240, 600],
  bush: [60, 140],
  berry: [180, 420],
  mushroom: [12, 35],
  flower: [30, 90],
  grass: [20, 60],
  crop: [30, 30],
};
// Moisture a plant drinks per day, by stage.
const DRINK: Record<PlantStage, number> = { seed: 0.004, growing: 0.012, mature: 0.006, dead: 0 };
// Fertility a plant eats per day, by stage.
const EAT: Record<PlantStage, number> = { seed: 0.001, growing: 0.002, mature: 0.001, dead: 0 };
// Minimum temperature a kind tolerates (0..1 climate scale).
const MIN_TEMP: Record<PlantKind, number> = {
  tree: 0.12,
  bush: 0.15,
  berry: 0.18,
  mushroom: 0.12,
  flower: 0.25,
  grass: 0.1,
  crop: 0.3,
};
// Fertility returned to the soil when a plant dies, and per day
// while it lies dead.
const DEATH_RETURN = 0.12;
const DEAD_TRICKLE = 0.01;
const DEAD_DAYS = 5;
// Moisture under which a plant starts drying out, and how many
// dry days in a row kill it. Woody plants have deep roots, so
// trees and bushes tolerate dry soil far longer than grass,
// flowers and crops — without this, a forest planted on dry
// starting soil dies in its first week (caught 2026-12-05).
const DROUGHT_LINE: Record<PlantKind, number> = {
  tree: 0.08,
  bush: 0.05,
  berry: 0.06,
  mushroom: 0.08,
  flower: 0.12,
  grass: 0.12,
  crop: 0.12,
};
const DROUGHT_DAYS: Record<PlantKind, number> = {
  tree: 7,
  bush: 10,
  berry: 12,
  mushroom: 5,
  flower: 3,
  grass: 3,
  crop: 3,
};

const FERTILITY_BASE: Record<Biome, number> = {
  ocean: 0.1,
  lake: 0.1,
  beach: 0.2,
  grassland: 0.55,
  forest: 0.7,
  denseForest: 0.8,
  desert: 0.15,
  tundra: 0.3,
  snow: 0.2,
  mountain: 0.25,
  wetland: 0.72,
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Deterministic lattice hash: integer grid point -> [0, 1). */
function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** A tile's initial soil, from the static world: wet where it
 * rains and near water, fertile where the biome is rich. */
function initialSoil(x: number, y: number, seed: number): SoilState {
  const e = elevationAt(x, y, seed);
  if (e < SEA_LEVEL) return { moisture: 1, fertility: 0.1 };
  const biome = biomeAt(x, y, seed);
  const rain = rainfallAt(x, y, seed);
  const hum = humidityAt(x, y, seed);
  const temp = temperatureAt(x, y, seed);
  const nearWater =
    elevationAt(x - 1, y, seed) < SEA_LEVEL ||
    elevationAt(x + 1, y, seed) < SEA_LEVEL ||
    elevationAt(x, y - 1, seed) < SEA_LEVEL ||
    elevationAt(x, y + 1, seed) < SEA_LEVEL;
  const moisture = clamp01(
    rain * 0.45 + hum * 0.25 + (nearWater ? 0.3 : 0) + (biome === 'wetland' ? 0.25 : 0) - temp * 0.05 + (hash2(x, y, seed ^ 0x5011) - 0.5) * 0.1,
  );
  const fertility = clamp01(
    FERTILITY_BASE[biome] + (hash2(x, y, seed ^ 0x5012) - 0.5) * 0.15,
  );
  return { moisture, fertility };
}

/** The plant a tile starts with, from the static world — or null.
 * Tree tiles start as trees (mostly mature, some young), decorated
 * tiles as bushes/flowers/grass, and a few grassland tiles as wild
 * grain crops. Water and bare ground start empty. */
function initialPlant(x: number, y: number, seed: number): PlantState | null {
  const e = elevationAt(x, y, seed);
  if (e < SEA_LEVEL) return null;
  const r = hash2(x, y, seed ^ 0x9a7);
  const mk = (kind: PlantKind, species: TreeSpecies | null): PlantState => {
    const [lo, hi] = LIFESPAN[kind];
    const lifespan = Math.round(lo + hash2(x, y, seed ^ 0x11fe) * (hi - lo));
    let stage: PlantStage;
    let growth: number;
    if (r < 0.68) {
      stage = 'mature';
      growth = 1;
    } else if (r < 0.9) {
      stage = 'growing';
      growth = 0.25 + (r - 0.68) * 2;
    } else {
      stage = 'seed';
      growth = 0.05;
    }
    // Wild grain is mostly wheat, some barley — the two
    // varieties people learn to tell apart (Milestone 5).
    const variety: CropVariety | null = kind === 'crop' ? (hash2(x, y, seed ^ 0xba91) < 0.7 ? 'wheat' : 'barley') : null;
    return { kind, stage, species, growth, age: Math.floor(hash2(x, y, seed ^ 0xa6e) * 5), dryDays: 0, deadDays: 0, lifespan, cultivated: false, variety, lastPickDay: 0 };
  };
  if (isTreeTile(x, y, seed)) {
    return mk('tree', treeSpeciesAt(x, y, seed));
  }
  const deco = decorationAt(x, y, seed);
  if (deco === 'bush' || deco === 'cactus') return mk(hash2(x, y, seed ^ 0xbe221) < 0.34 ? 'berry' : 'bush', null);
  if (deco === 'flower') return mk('flower', null);
  // Edible wild mushrooms favour damp forest floors and are patchy, not carpeted.
  if ((biomeAt(x, y, seed) === 'forest' || biomeAt(x, y, seed) === 'denseForest' || biomeAt(x, y, seed) === 'wetland') && hash2(x, y, seed ^ 0x6d057) < 0.012) return mk('mushroom', null);
  if (deco === 'tuft') return mk('grass', null);
  // Wild grain: a few grassland tiles grow crops on their own.
  if (biomeAt(x, y, seed) === 'grassland' && hash2(x, y, seed ^ 0xc90) < 0.04) {
    return mk('crop', null);
  }
  return null;
}

/** What a mature plant yields when harvested (data the sim
 * tracks; no harvesting gameplay yet). Cultivated field
 * crops yield more than wild grain — that is the point of
 * farming — and barley grows faster but yields a little less
 * than wheat. */
export function plantYield(p: PlantState): { wood: number; food: number; fibre: number; kind: PlantKind; variety: CropVariety | null } {
  if (p.stage === 'seed') return { wood: 0, food: 0, fibre: 0, kind: p.kind, variety: p.variety };
  const half = p.stage === 'growing' ? 0.5 : 1;
  const cult = p.cultivated ? 1.5 : 1;
  switch (p.kind) {
    case 'tree': {
      // Wood by species from the one shared table (world.ts
      // TREE_INFO) — a redwood gives 20, a bamboo clump 4.
      const wood = TREE_INFO[p.species ?? 'oak']?.wood ?? 8;
      return { wood: Math.round(wood * half), food: 0, fibre: 0, kind: p.kind, variety: null };
    }
    case 'crop': {
      const base = p.variety === 'barley' ? 5 : 6;
      return { wood: 0, food: Math.round(base * half * cult), fibre: Math.round(2 * half), kind: p.kind, variety: p.variety };
    }
    case 'bush':
      return { wood: 0, food: Math.round(2 * half), fibre: Math.round(3 * half), kind: p.kind, variety: null };
    case 'berry':
      return { wood: 0, food: Math.round(5 * half), fibre: Math.round(2 * half), kind: p.kind, variety: null };
    case 'mushroom':
      return { wood: 0, food: Math.round(3 * half), fibre: 0, kind: p.kind, variety: null };
    case 'flower':
      return { wood: 0, food: 0, fibre: Math.round(1 * half), kind: p.kind, variety: null };
    case 'grass':
      return { wood: 0, food: 0, fibre: Math.round(1 * half), kind: p.kind, variety: null };
  }
}

interface ChunkSim {
  cx: number;
  cy: number;
  /** Last day this chunk has ticked to (0 = untouched). */
  lastDay: number;
  moisture: Float32Array;
  fertility: Float32Array;
  plants: Map<number, PlantState>;
  /** Tile index -> ore units left (only tiles ever extracted). */
  depleted: Map<number, number>;
  /** Rain days this chunk has seen since day 1. */
  rainDays: number;
}

const idx = (tx: number, ty: number): number => ty * CHUNK_TILES + tx;

export class Sim {
  readonly seed: number;
  private chunks = new Map<string, ChunkSim>();
  /** Game day the sim has ticked every active chunk to. */
  private currentDay = 1;
  private active = new Set<string>();

  constructor(seed: number) {
    this.seed = seed;
  }

  get day(): number {
    return this.currentDay;
  }

  /** Chunks currently simulated (around the camera). */
  activeChunks(): number {
    return this.active.size;
  }

  /** Days of catch-up still owed across active chunks. */
  pendingDays(): number {
    let n = 0;
    for (const k of this.active) {
      const c = this.chunks.get(k);
      if (!c) n += this.currentDay;
      else n += Math.max(0, this.currentDay - c.lastDay);
    }
    return n;
  }

  private chunkKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  /** Is this chunk's sim state built? */
  chunkReady(cx: number, cy: number): boolean {
    return this.chunks.has(this.chunkKey(cx, cy));
  }

  /** Rain on a given day for a chunk — a pure function, so tests
   * can find a rain day without running the sim. */
  rainOn(day: number, cx: number, cy: number): boolean {
    const season = seasonOfDay(day);
    const wx = cx * CHUNK_TILES + 8;
    const wy = cy * CHUNK_TILES + 8;
    const prob = clamp01(rainfallAt(wx, wy, this.seed) * 0.75) * SEASON_RAIN[season];
    const rng = mulberry32(
      (this.seed ^ Math.imul(cx + 1000, 374761393) ^ Math.imul(cy + 1000, 668265263) ^ Math.imul(day + 1, 974634211)) | 0,
    );
    return rng() < prob;
  }

  /** Build a chunk's day-0 state from the static world. */
  private initChunk(cx: number, cy: number): ChunkSim {
    const moisture = new Float32Array(CHUNK_TILES * CHUNK_TILES);
    const fertility = new Float32Array(CHUNK_TILES * CHUNK_TILES);
    const plants = new Map<number, PlantState>();
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = cx * CHUNK_TILES + tx;
        const y = cy * CHUNK_TILES + ty;
        const s = initialSoil(x, y, this.seed);
        const p = initialPlant(x, y, this.seed);
        // A plant only takes root where the ground can keep it
        // alive: the static world placed it, so its soil starts
        // wet enough to survive the first dry spell. Without this
        // floor, rainfall-driven soil left half a forest under the
        // drought line and it died in week one (caught 2026-12-05).
        moisture[idx(tx, ty)] = p ? Math.max(s.moisture, 0.4) : s.moisture;
        fertility[idx(tx, ty)] = s.fertility;
        if (p) plants.set(idx(tx, ty), p);
      }
    }
    const c: ChunkSim = { cx, cy, lastDay: 0, moisture, fertility, plants, depleted: new Map(), rainDays: 0 };
    this.chunks.set(this.chunkKey(cx, cy), c);
    return c;
  }

  /** The chunk a tile belongs to, built on demand. */
  private chunkFor(x: number, y: number): ChunkSim {
    const cx = Math.floor(x / CHUNK_TILES);
    const cy = Math.floor(y / CHUNK_TILES);
    const k = this.chunkKey(cx, cy);
    return this.chunks.get(k) ?? this.initChunk(cx, cy);
  }

  /** Set the active set to the 7x7 chunks around the camera. */
  private setActive(camX: number, camY: number): void {
    const ccx = Math.floor(camX / CHUNK_TILES);
    const ccy = Math.floor(camY / CHUNK_TILES);
    this.active.clear();
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) this.active.add(this.chunkKey(ccx + dx, ccy + dy));
    }
  }

  /** Tick one chunk forward by one game day. Every random draw
   * comes from a stream seeded by (seed, chunk, day), in a fixed
   * order — so this day's result depends only on the prior state
   * and the day number, never on visit order. */
  private tickChunk(c: ChunkSim, day: number): void {
    const seed = this.seed;
    const season = seasonOfDay(day);
    // Plate-drift years: the land under a chunk can sink or
    // rise over centuries, so elevation reads carry the year.
    const years = Math.floor((day - 1) / 120);
    const rng = mulberry32(
      (seed ^ Math.imul(c.cx + 1000, 374761393) ^ Math.imul(c.cy + 1000, 668265263) ^ Math.imul(day + 1, 974634211)) | 0,
    );
    const rain = this.rainOn(day, c.cx, c.cy);
    if (rain) c.rainDays++;
    const light = SEASON_LIGHT[season];
    const x0 = c.cx * CHUNK_TILES;
    const y0 = c.cy * CHUNK_TILES;

    // Soil: rain, evaporation, water sources, drift to baseline.
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        const i = idx(tx, ty);
        const e = elevationAt(x, y, seed, years);
        if (e < SEA_LEVEL) continue; // water tiles stay wet
        let m = c.moisture[i];
        if (rain) m += 0.35;
        const temp = temperatureAt(x, y, seed, years);
        // Evaporation is moisture-limited: dry soil loses water
        // much slower than wet soil, so a rainless spell thins
        // moisture out over weeks instead of crashing it to zero
        // in days and killing half a forest (caught 2026-12-05).
        const evap = (0.015 + temp * 0.05 + (season === 1 ? 0.01 : 0)) * (0.25 + 0.75 * m);
        m -= evap;
        // River / lake / wetland neighbours keep soil wet.
        const nearFresh =
          elevationAt(x - 1, y, seed, years) < SEA_LEVEL ||
          elevationAt(x + 1, y, seed, years) < SEA_LEVEL ||
          elevationAt(x, y - 1, seed, years) < SEA_LEVEL ||
          elevationAt(x, y + 1, seed, years) < SEA_LEVEL;
        if (nearFresh) m = Math.max(m, 0.5);
        c.moisture[i] = clamp01(m);
        const base = FERTILITY_BASE[biomeAt(x, y, seed)];
        c.fertility[i] = clamp01(c.fertility[i] + (base - c.fertility[i]) * 0.004);
      }
    }

    // Plants: grow, drink, eat, wither, die, spread. Snapshot the
    // list first — newborns join after this pass, never mid-pass.
    const entries = [...c.plants.entries()];
    const newborns: Array<[number, PlantState]> = [];
    for (const [i, p] of entries) {
      const tx = i % CHUNK_TILES;
      const ty = Math.floor(i / CHUNK_TILES);
      const x = x0 + tx;
      const y = y0 + ty;
      if (p.stage === 'dead') {
        p.deadDays++;
        c.fertility[i] = clamp01(c.fertility[i] + DEAD_TRICKLE);
        if (p.deadDays >= DEAD_DAYS) c.plants.delete(i);
        continue;
      }
      // Flooded ground drowns the plant: the tile sank under
      // the sea (plate drift over centuries) or a tsunami
      // covered it. It dies and feeds the soil like any death.
      if (elevationAt(x, y, seed, years) < SEA_LEVEL) {
        p.stage = 'dead';
        p.deadDays = 0;
        c.fertility[i] = clamp01(c.fertility[i] + DEATH_RETURN);
        this.feedNeighbours(c, tx, ty);
        continue;
      }
      p.age++;
      const soil = { moisture: c.moisture[i], fertility: c.fertility[i] };
      // Drink and eat.
      c.moisture[i] = clamp01(c.moisture[i] - DRINK[p.stage]);
      c.fertility[i] = clamp01(c.fertility[i] - EAT[p.stage]);
      // Drought: dry days in a row kill (woody plants last longer).
      if (soil.moisture < DROUGHT_LINE[p.kind]) {
        p.dryDays++;
        if (p.dryDays >= DROUGHT_DAYS[p.kind]) {
          p.stage = 'dead';
          p.deadDays = 0;
          c.fertility[i] = clamp01(c.fertility[i] + DEATH_RETURN);
          this.feedNeighbours(c, tx, ty);
          continue;
        }
      } else {
        p.dryDays = 0;
      }
      // Old age.
      if (p.age >= p.lifespan) {
        p.stage = 'dead';
        p.deadDays = 0;
        c.fertility[i] = clamp01(c.fertility[i] + DEATH_RETURN);
        this.feedNeighbours(c, tx, ty);
        continue;
      }
      // Grow — only while seed or growing. Barley grows
      // faster than wheat; a tended (cultivated) tree grows
      // faster than a wild one.
      if (p.stage !== 'mature') {
        const temp = temperatureAt(x, y, seed, years);
        const waterF = smoothstep(0.1, 0.5, soil.moisture);
        const fertF = 0.3 + 0.7 * soil.fertility;
        const tempF = clamp01((temp - MIN_TEMP[p.kind]) / 0.3);
        let rate = GROWTH_RATE[p.kind];
        if (p.kind === 'crop' && p.variety === 'barley') rate *= 1.2;
        if (p.kind === 'tree' && p.cultivated) rate *= 1.5;
        p.growth += rate * waterF * fertF * light * tempF;
        if (p.growth >= 1) {
          p.growth = 1;
          p.stage = 'mature';
        } else if (p.growth >= 0.25 && p.stage === 'seed') {
          p.stage = 'growing';
        }
      }
      // Spread: a mature plant seeds one neighbour.
      if (p.stage === 'mature' && rng() < SPREAD_CHANCE[p.kind]) {
        const dx = Math.floor(rng() * 3) - 1;
        const dy = Math.floor(rng() * 3) - 1;
        if (dx !== 0 || dy !== 0) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx >= 0 && nx < CHUNK_TILES && ny >= 0 && ny < CHUNK_TILES) {
            const ni = idx(nx, ny);
            if (!c.plants.has(ni)) {
              const sx = x0 + nx;
              const sy = y0 + ny;
              if (this.suitableFor(sx, sy, p.kind, p.species, years)) {
                const [lo, hi] = LIFESPAN[p.kind];
                newborns.push([
                  ni,
                  {
                    kind: p.kind,
                    stage: 'seed',
                    species: p.kind === 'tree' ? p.species : null,
                    growth: 0.05,
                    age: 0,
                    dryDays: 0,
                    deadDays: 0,
                    lifespan: Math.round(lo + hash2(sx, sy, seed ^ 0x11fe) * (hi - lo)),
                    cultivated: false,
                    variety: p.kind === 'crop' ? (rng() < 0.7 ? 'wheat' : 'barley') : null,
                    lastPickDay: 0,
                  },
                ]);
              }
            }
          }
        }
      }
    }
    for (const [i, p] of newborns) c.plants.set(i, p);

    // Spontaneous seeding: bare suitable ground sometimes sprouts
    // on its own, so cleared land regrows.
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const i = idx(tx, ty);
        if (c.plants.has(i)) continue;
        const x = x0 + tx;
        const y = y0 + ty;
        if (elevationAt(x, y, seed, years) < SEA_LEVEL) continue;
        if (rng() >= 0.0015) continue;
        const biome = biomeAt(x, y, seed);
        let kind: PlantKind | null = null;
        if (biome === 'forest' || biome === 'denseForest') kind = rng() < 0.36 ? 'tree' : rng() < 0.12 ? 'mushroom' : rng() < 0.18 ? 'berry' : 'grass';
        else if (biome === 'grassland') kind = rng() < 0.48 ? 'grass' : rng() < 0.12 ? 'berry' : 'crop';
        else if (biome === 'wetland') kind = rng() < 0.15 ? 'mushroom' : 'grass';
        else if (biome === 'desert') kind = 'bush';
        else if (biome === 'tundra' || biome === 'snow') kind = 'grass';
        if (!kind) continue;
        if (!this.suitableFor(x, y, kind, null, years)) continue;
        const species = kind === 'tree' ? treeSpeciesAt(x, y, seed) : null;
        const [lo, hi] = LIFESPAN[kind];
        c.plants.set(i, {
          kind,
          stage: 'seed',
          species,
          growth: 0.05,
          age: 0,
          dryDays: 0,
          deadDays: 0,
          lifespan: Math.round(lo + hash2(x, y, seed ^ 0x11fe) * (hi - lo)),
          cultivated: false,
          variety: kind === 'crop' ? (rng() < 0.7 ? 'wheat' : 'barley') : null,
          lastPickDay: 0,
        });
      }
    }
    c.lastDay = day;
  }

  /** A dead plant feeds its neighbours a little fertility. */
  private feedNeighbours(c: ChunkSim, tx: number, ty: number): void {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx < 0 || nx >= CHUNK_TILES || ny < 0 || ny >= CHUNK_TILES) continue;
      const i = idx(nx, ny);
      c.fertility[i] = clamp01(c.fertility[i] + 0.03);
    }
  }

  /** Can this kind grow on this tile? Land, biome fits, and trees
   * need a tree-friendly biome (they do not take root in desert
   * or on snow). */
  private suitableFor(x: number, y: number, kind: PlantKind, species: TreeSpecies | null, years = 0): boolean {
    if (elevationAt(x, y, this.seed, years) < SEA_LEVEL) return false;
    const biome = biomeAt(x, y, this.seed);
    if (kind === 'tree') {
      return biome === 'forest' || biome === 'denseForest' || biome === 'grassland' || biome === 'wetland' || biome === 'tundra' || biome === 'snow' || biome === 'beach' || biome === 'mountain' || biome === 'desert';
    }
    if (kind === 'crop') return biome === 'grassland' || biome === 'wetland';
    if (kind === 'berry') return biome === 'forest' || biome === 'denseForest' || biome === 'grassland' || biome === 'wetland';
    if (kind === 'mushroom') return biome === 'forest' || biome === 'denseForest' || biome === 'wetland';
    if (kind === 'flower') return biome !== 'desert' && biome !== 'snow' && biome !== 'mountain';
    return true;
  }

  /** Advance every active chunk to the given day. Budgets keep
   * one frame cheap: at most 3 new chunks and 6 chunk-days per
   * call. Returns true when fully caught up. */
  sync(day: number, camX: number, camY: number): boolean {
    this.currentDay = Math.max(1, Math.floor(day));
    this.setActive(camX, camY);
    let newChunks = 0;
    let chunkDays = 0;
    const keys = [...this.active].sort();
    for (const k of keys) {
      let c = this.chunks.get(k);
      if (!c) {
        if (newChunks >= 3) continue;
        const [cx, cy] = k.split(',').map(Number);
        c = this.initChunk(cx, cy);
        newChunks++;
      }
      while (c.lastDay < this.currentDay && chunkDays < 6) {
        this.tickChunk(c, c.lastDay + 1);
        chunkDays++;
      }
    }
    return this.pendingDays() === 0;
  }

  /** Advance every active chunk to the given day with no budget
   * — for tests and the advanceDays hook, which need the sim
   * fully caught up before they read it. */
  advanceToDay(day: number, camX: number, camY: number): void {
    this.currentDay = Math.max(1, Math.floor(day));
    this.setActive(camX, camY);
    const keys = [...this.active].sort();
    for (const k of keys) {
      let c = this.chunks.get(k);
      if (!c) {
        const [cx, cy] = k.split(',').map(Number);
        c = this.initChunk(cx, cy);
      }
      while (c.lastDay < this.currentDay) this.tickChunk(c, c.lastDay + 1);
    }
  }

  /** Touch chunks for a tile rect (tests): build them if missing. */
  touch(x0: number, y0: number, x1: number, y1: number): void {
    const cx0 = Math.floor(x0 / CHUNK_TILES);
    const cy0 = Math.floor(y0 / CHUNK_TILES);
    const cx1 = Math.floor(x1 / CHUNK_TILES);
    const cy1 = Math.floor(y1 / CHUNK_TILES);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = this.chunkKey(cx, cy);
        if (!this.chunks.has(k)) this.initChunk(cx, cy);
        this.active.add(k);
      }
    }
  }

  // — Reads —

  plantAt(x: number, y: number): PlantState | null {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    return c.plants.get(idx(tx, ty)) ?? null;
  }

  soilAt(x: number, y: number): SoilState {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    const i = idx(tx, ty);
    return { moisture: c.moisture[i], fertility: c.fertility[i] };
  }

  /** Ore units left under a tile, or null where there is no
   * deposit. Untouched deposits report their full amount. */
  depositRemainingAt(x: number, y: number): number | null {
    const full = depositAmountAt(x, y, this.seed);
    if (full <= 0) return null;
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    return c.depleted.get(idx(tx, ty)) ?? full;
  }

  /** The deposit element at a tile, or null once it is mined out.
   * The static world still holds the deposit; the sim knows it
   * is gone. */
  simElementAt(x: number, y: number): string | null {
    const rem = this.depositRemainingAt(x, y);
    if (rem === null || rem <= 0) return null;
    return elementAt(x, y, this.seed);
  }

  /** Take ore from a deposit. Returns what actually came out and
   * what is left. Depleted deposits read as gone. */
  extractAt(x: number, y: number, amount: number): { element: string | null; extracted: number; remaining: number } {
    const sym = elementAt(x, y, this.seed);
    if (!sym) return { element: null, extracted: 0, remaining: 0 };
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    const i = idx(tx, ty);
    const full = depositAmountAt(x, y, this.seed);
    const left = c.depleted.get(i) ?? full;
    const extracted = Math.min(Math.max(0, Math.floor(amount)), left);
    c.depleted.set(i, left - extracted);
    return { element: sym, extracted, remaining: left - extracted };
  }

  /** Harvest a plant for its resources. The plant is gone and
   * the ground is bare again, ready to regrow. */
  harvestAt(x: number, y: number): { wood: number; food: number; fibre: number; kind: PlantKind; variety: CropVariety | null } | null {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    const i = idx(tx, ty);
    const p = c.plants.get(i);
    if (!p) return null;
    const yld = plantYield(p);
    c.plants.delete(i);
    return yld;
  }

  /** Kill a plant outright (disaster: fire, tornado, lava,
   * flood, mudslide). The plant is gone and the ground is
   * bare, ready to regrow. Unlike harvestAt, nothing is
   * yielded — the wood/food is destroyed, not gathered. */
  killPlantAt(x: number, y: number): boolean {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    return c.plants.delete(idx(tx, ty));
  }

  /** Nudge a tile's soil (disasters: storm rain, volcanic ash,
   * tsunami silt, mudslide stripping). Clamped 0..1. */
  adjustSoilAt(x: number, y: number, dMoisture: number, dFertility: number): void {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    const i = idx(tx, ty);
    c.moisture[i] = clamp01(c.moisture[i] + dMoisture);
    c.fertility[i] = clamp01(c.fertility[i] + dFertility);
  }

  /** Plant a seed on a bare land tile (Milestone 5): a field
   * crop or an orchard tree. Returns the new plant, or null
   * when the tile is occupied, water, or unsuitable for the
   * kind. Cultivated plants yield more and (for trees) grow
   * faster. */
  sowAt(
    x: number,
    y: number,
    kind: PlantKind,
    opts?: { species?: TreeSpecies | null; variety?: CropVariety | null; cultivated?: boolean },
  ): PlantState | null {
    const c = this.chunkFor(x, y);
    const tx = x - c.cx * CHUNK_TILES;
    const ty = y - c.cy * CHUNK_TILES;
    const i = idx(tx, ty);
    if (c.plants.has(i)) return null;
    if (elevationAt(x, y, this.seed) < SEA_LEVEL) return null;
    const species = opts?.species ?? null;
    if (!this.suitableFor(x, y, kind, species, Math.floor((this.currentDay - 1) / 120))) return null;
    const [lo, hi] = LIFESPAN[kind];
    const p: PlantState = {
      kind,
      stage: 'seed',
      species: kind === 'tree' ? species : null,
      growth: 0.05,
      age: 0,
      dryDays: 0,
      deadDays: 0,
      lifespan: Math.round(lo + hash2(x, y, this.seed ^ 0x11fe) * (hi - lo)),
      cultivated: opts?.cultivated ?? false,
      variety: kind === 'crop' ? (opts?.variety ?? 'wheat') : null,
      lastPickDay: 0,
    };
    c.plants.set(i, p);
    return p;
  }

  /** Pick fruit from a mature fruit tree in its fruit season.
   * The tree stays — fruit regrows after ~25 days. Returns
   * the food gained and the species, or null when the tree
   * is not fruiting right now. */
  pickFruitAt(x: number, y: number): { food: number; species: TreeSpecies } | null {
    const p = this.plantAt(x, y);
    if (!p || p.kind !== 'tree' || p.stage !== 'mature' || !p.species) return null;
    const fruitSeason = FRUIT_SEASON[p.species];
    if (fruitSeason === undefined) return null;
    if (seasonOfDay(this.currentDay) !== fruitSeason) return null;
    if (this.currentDay - (p.lastPickDay ?? 0) < 25 && (p.lastPickDay ?? 0) > 0) return null;
    p.lastPickDay = this.currentDay;
    return { food: p.cultivated ? FRUIT_YIELD_CULTIVATED : FRUIT_YIELD_WILD, species: p.species };
  }

  /** Is a mature fruit tree fruiting right now (its season,
   * fruit not recently picked)? For the renderer and tests. */
  fruitingAt(x: number, y: number): boolean {
    const p = this.plantAt(x, y);
    if (!p || p.kind !== 'tree' || p.stage !== 'mature' || !p.species) return false;
    const fruitSeason = FRUIT_SEASON[p.species];
    if (fruitSeason === undefined) return false;
    if (seasonOfDay(this.currentDay) !== fruitSeason) return false;
    if ((p.lastPickDay ?? 0) > 0 && this.currentDay - p.lastPickDay < 25) return false;
    return true;
  }

  /** Region summary: plant stages and kinds, mean soil, rain
   * days, deposits left. Touching the region builds its chunks
   * at their current day (no ticking — call after advancing). */
  stats(x0: number, y0: number, x1: number, y1: number): SimStats {
    this.touch(x0, y0, x1, y1);
    const plants: Record<PlantStage, number> = { seed: 0, growing: 0, mature: 0, dead: 0 };
    const kinds: Record<PlantKind, number> = { tree: 0, bush: 0, berry: 0, mushroom: 0, flower: 0, grass: 0, crop: 0 };
    let moistureSum = 0;
    let fertilitySum = 0;
    let landTiles = 0;
    let rainDays = 0;
    let depositsLeft = 0;
    let depositUnits = 0;
    const seenChunks = new Set<string>();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const c = this.chunkFor(x, y);
        if (!seenChunks.has(this.chunkKey(c.cx, c.cy))) {
          seenChunks.add(this.chunkKey(c.cx, c.cy));
          rainDays += c.rainDays;
        }
        const tx = x - c.cx * CHUNK_TILES;
        const ty = y - c.cy * CHUNK_TILES;
        const i = idx(tx, ty);
        const p = c.plants.get(i);
        if (p) {
          plants[p.stage]++;
          kinds[p.kind]++;
        }
        if (elevationAt(x, y, this.seed) >= SEA_LEVEL) {
          moistureSum += c.moisture[i];
          fertilitySum += c.fertility[i];
          landTiles++;
        }
        const rem = this.depositRemainingAt(x, y);
        if (rem !== null && rem > 0) {
          depositsLeft++;
          depositUnits += rem;
        }
      }
    }
    return {
      plants,
      kinds,
      avgMoisture: landTiles ? moistureSum / landTiles : 0,
      avgFertility: landTiles ? fertilitySum / landTiles : 0,
      rainDays,
      depositsLeft,
      depositUnits,
      tiles: (x1 - x0 + 1) * (y1 - y0 + 1),
    };
  }
}

// Re-export the geological helpers so the seed test can reach
// them through the sim bundle.
export { geoRegionAt, depositAmountAt, rockLayerAt };
export type { GeoRegion, RockLayer };
