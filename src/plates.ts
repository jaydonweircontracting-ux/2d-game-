// plates.ts — tectonic plates: seeded Voronoi plates that drift
// over game years, with classified boundaries and volcanoes.
//
// The world is divided into ~10 plates (seeded Voronoi over a
// 1024-tile span). Each plate drifts in its own direction at
// 0.01–0.03 tiles/year, so boundaries slide a few tiles per
// century and the land genuinely forms and changes over long
// timescales. Boundaries are classified by the relative motion
// of the two plates: convergent (closing — mountain belts),
// divergent (separating — rifts on land, trenches in ocean),
// transform (sliding past — fault lines). Volcanoes sit on
// convergent boundaries plus a few hotspots.
//
// Pure functions of (seed, x, y, years) — no state except a
// small per-seed volcano cache. The world adds the plate
// elevation contribution in elevationAt (world.ts); the drift
// is slow enough that the ground re-bakes (every season
// change) always keep up.
//
// Note on the world.ts import: world.ts imports this module
// for plateElevationAt, so this is a cycle — it is safe
// because neither module calls the other's bindings at module
// scope; elevationAt is only read inside volcanoes() at call
// time, long after both modules have evaluated.

import { SEA_LEVEL, elevationAt } from './world';

export type BoundaryType = 'convergent' | 'divergent' | 'transform';

export interface PlateSite {
  id: number;
  /** Base position (years = 0), tiles. */
  x: number;
  y: number;
  /** Drift velocity, tiles per game year. */
  vx: number;
  vy: number;
}

export interface Boundary {
  type: BoundaryType;
  /** 0..1: how strong the boundary is here. */
  strength: number;
  /** Tiles to the boundary line (0 = on it). */
  dist: number;
  plateA: number;
  plateB: number;
}

export interface Volcano {
  x: number;
  y: number;
  name: string;
  /** Days between eruptions. */
  periodDays: number;
  /** Phase offset, days. */
  phaseDays: number;
  /** A hotspot, not a boundary volcano. */
  hotspot: boolean;
}

export const PLATE_COUNT = 10;
/** Plates span this many tiles each way from the origin. */
export const PLATE_SPAN = 512;
/** Drift speed range, tiles per game year. */
const DRIFT_MIN = 0.01;
const DRIFT_MAX = 0.03;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** mulberry32 — same small seeded RNG as world.ts (kept local
 * so plates.ts never imports world.ts: world.ts imports this
 * module, and a cycle would break the seed test's bundling). */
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

const siteCache = new Map<number, PlateSite[]>();

/** The plate sites for a seed: spread over the span, each with
 * its own drift direction and speed. */
export function plateSites(seed: number): PlateSite[] {
  const cached = siteCache.get(seed);
  if (cached) return cached;
  const rng = mulberry32((seed ^ 0x9a7e) | 0);
  const sites: PlateSite[] = [];
  for (let i = 0; i < PLATE_COUNT; i++) {
    const angle = rng() * Math.PI * 2;
    const speed = DRIFT_MIN + rng() * (DRIFT_MAX - DRIFT_MIN);
    sites.push({
      id: i,
      x: (rng() * 2 - 1) * PLATE_SPAN,
      y: (rng() * 2 - 1) * PLATE_SPAN,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
    });
  }
  siteCache.set(seed, sites);
  return sites;
}

/** The plate id at a tile, years into the drift.
 * Memoised: boundaryAt calls this up to 13x per tile and
 * neighbouring tiles re-ask the same points, so the raw
 * 10-site scan was ~24% of CPU during a globe spin. Pure
 * function of (seed, years, x, y); one memo for the current
 * seed + year, cleared on change (the game runs one seed at
 * a time; tests interleaving seeds just re-fill it). Bounded
 * — a full clear only costs recomputation. */
let plateMemoSeed = 0;
let plateMemoYears = -1;
let plateMemoSize = 0;
const plateMemo = new Map<number, Map<number, number>>();
const PLATE_MEMO_MAX = 131072;
export function plateAt(x: number, y: number, seed: number, years = 0): number {
  if (seed !== plateMemoSeed || years !== plateMemoYears) {
    plateMemoSeed = seed;
    plateMemoYears = years;
    plateMemo.clear();
    plateMemoSize = 0;
  }
  let col = plateMemo.get(x);
  let v = col?.get(y);
  if (v === undefined) {
    v = plateAtScan(x, y, seed, years);
    if (!col) { col = new Map(); plateMemo.set(x, col); }
    col.set(y, v);
    if (++plateMemoSize > PLATE_MEMO_MAX) {
      plateMemo.clear();
      plateMemoSize = 0;
      plateMemo.set(x, new Map([[y, v]]));
      plateMemoSize = 1;
    }
  }
  return v;
}

function plateAtScan(x: number, y: number, seed: number, years = 0): number {
  const sites = plateSites(seed);
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    const dx = x - (s.x + s.vx * years);
    const dy = y - (s.y + s.vy * years);
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** A plate's drift velocity (tiles/year). */
export function plateVelocity(id: number, seed: number): { vx: number; vy: number } {
  const s = plateSites(seed)[id];
  return { vx: s.vx, vy: s.vy };
}

/** Per plate-pair boundary classification: the normal,
 * closing/shear and type depend only on the two plates
 * (seed + years), not on the tile — boundaryAt recomputed
 * them, including a Math.hypot, for every tile it checked.
 * Classified once per pair per seed + year (at most 100
 * pairs); the ring multiplier is applied by the caller. */
let pairMemoSeed = 0;
let pairMemoYears = -1;
const pairMemo = new Map<number, { type: BoundaryType; strength: number }>();
function pairBoundary(here: number, other: number, seed: number, years: number): { type: BoundaryType; strength: number } {
  if (seed !== pairMemoSeed || years !== pairMemoYears) {
    pairMemoSeed = seed;
    pairMemoYears = years;
    pairMemo.clear();
  }
  const k = here * PLATE_COUNT + other;
  const hit = pairMemo.get(k);
  if (hit) return hit;
  const sites = plateSites(seed);
  const a = sites[here];
  const b = sites[other];
  const ax = a.x + a.vx * years;
  const ay = a.y + a.vy * years;
  const bx = b.x + b.vx * years;
  const by = b.y + b.vy * years;
  // Boundary normal: from plate A's centre toward B's.
  let nx = bx - ax;
  let ny = by - ay;
  const nl = Math.hypot(nx, ny) || 1;
  nx /= nl;
  ny /= nl;
  // Relative velocity of B with respect to A, along the
  // normal (closing < 0) and across it (shear).
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const closing = -(rvx * nx + rvy * ny); // > 0 = moving together
  const shear = Math.abs(rvx * -ny + rvy * nx);
  let type: BoundaryType;
  let strength: number;
  if (closing > 0.004) {
    type = 'convergent';
    strength = clamp01(closing / 0.02);
  } else if (closing < -0.004) {
    type = 'divergent';
    strength = clamp01(-closing / 0.02);
  } else {
    type = 'transform';
    strength = clamp01(shear / 0.02);
  }
  const v = { type, strength };
  pairMemo.set(k, v);
  return v;
}

const BOUNDARY_RINGS: Array<{ r: number; dist: number; mul: number }> = [
  { r: 4, dist: 2, mul: 1 },
  { r: 8, dist: 4, mul: 0.6 },
  { r: 12, dist: 6, mul: 0.35 },
];

/** The boundary at a tile, if one is near. Rings at 4, 8 and
 * 12 tiles are checked: a boundary found at the inner ring is
 * on the tile's doorstep (dist 2, full strength), the outer
 * rings are farther (dist 4 / 6, weaker). The type comes from
 * the two plates' relative motion along the boundary normal:
 * closing = convergent, separating = divergent, sliding =
 * transform. */
export function boundaryAt(x: number, y: number, seed: number, years = 0): Boundary | null {
  const here = plateAt(x, y, seed, years);
  let best: Boundary | null = null;
  for (const ring of BOUNDARY_RINGS) {
    for (const [dx, dy] of [[ring.r, 0], [-ring.r, 0], [0, ring.r], [0, -ring.r]] as const) {
      const other = plateAt(x + dx, y + dy, seed, years);
      if (other === here) continue;
      const pb = pairBoundary(here, other, seed, years);
      const strength = pb.strength * ring.mul;
      if (!best || strength > best.strength) {
        best = { type: pb.type, strength, dist: ring.dist, plateA: here, plateB: other };
      }
    }
    // An inner-ring boundary is the one that matters: don't
    // let a faint outer ring outvote it.
    if (best && best.dist === 2) break;
  }
  return best;
}

/** The plate contribution to elevation at a tile, added to the
 * continent/hill/mountain field in elevationAt. Convergent
 * boundaries build mountain belts (up to +0.08 at the line,
 * fading over ~6 tiles); divergent boundaries rift the land
 * and trench the ocean floor; transform boundaries barely
 * wrinkle it. baseElev is the pre-plate elevation, so a
 * divergent boundary knows whether it is rifting land or
 * trenching ocean. */
export function plateElevationAt(x: number, y: number, seed: number, baseElev: number, years = 0): number {
  const b = boundaryAt(x, y, seed, years);
  if (!b || b.strength < 0.05) return 0;
  const falloff = 1 - b.dist / 7;
  if (b.type === 'convergent') return 0.08 * b.strength * falloff;
  if (b.type === 'divergent') {
    return (baseElev < SEA_LEVEL ? -0.07 : -0.04) * b.strength * falloff;
  }
  return (hash2(x, y, seed ^ 0x7a9) - 0.5) * 0.03 * b.strength * falloff;
}

const VOLCANO_NAMES = [
  'Mount Ash', 'Cinderpeak', 'Emberfall', 'Smokespire', 'Firemaw',
  'Ashen Crown', 'Molten Tooth', 'Cindermount', 'Blacksmoke', 'Lavahold',
  'Sootspire', 'Burning Crown',
];

const volcanoCache = new Map<number, Volcano[]>();

/** The world's volcanoes: on strong convergent boundaries,
 * plus two hotspots on warm land away from any boundary.
 * Deterministic per seed. */
export function volcanoes(seed: number): Volcano[] {
  const cached = volcanoCache.get(seed);
  if (cached) return cached;
  const out: Volcano[] = [];
  const rng = mulberry32((seed ^ 0x501c) | 0);
  // Boundary volcanoes: scan a coarse grid for strong
  // convergent boundaries, keep the best, spread apart.
  const cands: Array<{ x: number; y: number; s: number }> = [];
  for (let gy = -512; gy <= 512; gy += 16) {
    for (let gx = -512; gx <= 512; gx += 16) {
      const b = boundaryAt(gx, gy, seed, 0);
      if (b && b.type === 'convergent' && b.strength > 0.55) {
        cands.push({ x: gx, y: gy, s: b.strength });
      }
    }
  }
  // Best first, seeded jitter so ties break deterministically.
  cands.sort((a, b) => b.s + hash2(b.x, b.y, seed ^ 0x1ca) * 0.1 - (a.s + hash2(a.x, a.y, seed ^ 0x1ca) * 0.1));
  for (const c of cands) {
    if (out.length >= 4) break;
    if (out.some((v) => Math.hypot(v.x - c.x, v.y - c.y) < 120)) continue;
    out.push({
      x: c.x,
      y: c.y,
      name: VOLCANO_NAMES[Math.floor(rng() * VOLCANO_NAMES.length)],
      periodDays: 240 + Math.floor(rng() * 660),
      phaseDays: Math.floor(rng() * 240),
      hotspot: false,
    });
  }
  // Hotspots: warm land (elevation 0.45–0.7), away from
  // boundaries and from the boundary volcanoes.
  let tries = 0;
  while (out.filter((v) => v.hotspot).length < 2 && tries < 400) {
    tries++;
    const x = Math.floor((rng() * 2 - 1) * 480);
    const y = Math.floor((rng() * 2 - 1) * 480);
    const e = elevationAt(x, y, seed, 0);
    if (e < 0.45 || e > 0.7) continue;
    const b = boundaryAt(x, y, seed, 0);
    if (b && b.strength > 0.3) continue;
    if (out.some((v) => Math.hypot(v.x - x, v.y - y) < 150)) continue;
    out.push({
      x,
      y,
      name: VOLCANO_NAMES[Math.floor(rng() * VOLCANO_NAMES.length)],
      periodDays: 300 + Math.floor(rng() * 600),
      phaseDays: Math.floor(rng() * 300),
      hotspot: true,
    });
  }
  volcanoCache.set(seed, out);
  return out;
}

/** The volcano at (or within 3 tiles of) a tile, or null. */
export function volcanoAt(x: number, y: number, seed: number): Volcano | null {
  let best: Volcano | null = null;
  let bestD = 3 * 3 + 1;
  for (const v of volcanoes(seed)) {
    const d = (v.x - x) * (v.x - x) + (v.y - y) * (v.y - y);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

/** True when this volcano erupts on this game day. */
export function eruptionOnDay(day: number, v: Volcano): boolean {
  return (day + v.phaseDays) % v.periodDays === 0;
}

/** The next eruption day for a volcano, on or after fromDay. */
export function nextEruptionDay(v: Volcano, fromDay: number): number {
  const r = (fromDay + v.phaseDays) % v.periodDays;
  return r === 0 ? fromDay : fromDay + (v.periodDays - r);
}
