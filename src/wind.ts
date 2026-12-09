// wind.ts — The Long Run wind: direction + strength with gusts.
//
// A pure function of (seed, seconds): the same seed at the same
// moment always has the same wind, so the world is deterministic
// and any moment can be replayed by a test. The wind is one
// coherent field for the whole world — every tree leans the same
// way in a gust — with per-plant phase so neighbours sway out of
// step instead of in lockstep.
//
// Shape: direction drifts slowly (a few degrees a minute),
// strength swells and fades on two timescales — gusts of ~20 s
// riding a slow ~90 s swell — with genuinely calm moments
// (speed ~0.06, nearly still) between them. No randomness per
// frame: everything is smooth value noise over time, so the
// sway never jitters.
//
// The wind never touches world data, the sim or the ground
// canvases — it only bends the live plant sprites at draw time.

export interface Wind {
  /** Radians, 0 = blowing east (+x), positive toward south (+y). */
  dir: number;
  /** 0..1: 0 = calm, 1 = howling. */
  speed: number;
  /** 0..1: the gust envelope alone (for tests and tuning). */
  gust: number;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Deterministic 0..1 hash of an integer bucket + seed. */
function hash1(n: number, seed: number): number {
  let h = (n * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}

/** Smooth 0..1 value noise over time t (seconds). */
function smoothNoise(seed: number, t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return hash1(i, seed) + (hash1(i + 1, seed) - hash1(i, seed)) * u;
}

/** 0..1 hash of a tile position + seed (per-plant phase). */
function hash2i(tx: number, ty: number, seed: number): number {
  let h = (Math.imul(tx, 374761393) ^ Math.imul(ty, 668265263) ^ Math.imul(seed, 974634211)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * The wind at a moment. Direction drifts ±0.6 rad over ~4 min;
 * strength is a ~22 s gust envelope on a ~90 s swell, floored
 * near-calm so still moments happen.
 */
export function windAt(seed: number, tSec: number): Wind {
  const dirBase = hash1(0, seed ^ 0x51ab) * Math.PI * 2;
  const drift = (smoothNoise(seed ^ 0x9e37, tSec / 240) - 0.5) * 1.2;
  const gust = smoothNoise(seed ^ 0x51f7, tSec / 22);
  const slow = smoothNoise(seed ^ 0x2b4d, tSec / 95);
  const speed = clamp01(0.06 + 0.62 * gust * gust + 0.25 * slow);
  return { dir: dirBase + drift, speed, gust };
}

export type SwayKind = 'tree' | 'tuft' | 'bush' | 'flower' | 'cactus' | 'crop' | 'berry' | 'mushroom';

export interface Sway {
  /** Canopy offset in px at zoom 1, along the wind. */
  dx: number;
  /** Canopy offset in px at zoom 1, across the wind (north/south). */
  dy: number;
  /** Shear: canopy shifts by -lean * sprite height (see draw). */
  lean: number;
}

/**
 * How far a plant bends right now. Per-plant phase from its
 * tile so neighbours sway out of step, but the mean lean is
 * always along the shared wind direction — the whole forest
 * leans the same way in a gust. Dead plants never sway; seeds
 * barely do. Amplitudes are in px at zoom 1.
 */
export function swayAt(
  seed: number,
  tx: number,
  ty: number,
  tSec: number,
  wind: Wind,
  kind: SwayKind,
  stage: 'seed' | 'growing' | 'mature' | 'dead',
): Sway {
  if (stage === 'dead' || wind.speed <= 0.01) return { dx: 0, dy: 0, lean: 0 };
  const amp: Record<SwayKind, number> = {
    tree: 6, tuft: 3.5, bush: 3, flower: 3, cactus: 0.8, crop: 3, berry: 3, mushroom: 0.8,
  };
  const leanMax: Record<SwayKind, number> = {
    tree: 0.1, tuft: 0.22, bush: 0.16, flower: 0.16, cactus: 0.03, crop: 0.16, berry: 0.16, mushroom: 0.03,
  };
  const stageMul = stage === 'seed' ? 0.3 : stage === 'growing' ? 0.7 : 1;
  const phase = hash2i(tx, ty, seed) * Math.PI * 2;
  // Oscillation around the mean lean: the plant breathes while
  // the gust holds it over. 1.7 rad/s ≈ one sway every ~3.7 s.
  const osc = Math.sin(tSec * 1.7 + phase);
  const along = 0.65 + 0.35 * osc;
  const strength = wind.speed * stageMul;
  // The sway floor is small (0.05): in calm the plant is
  // nearly still; the 0.95 term carries the gust.
  const a = amp[kind] * (0.05 + 0.95 * strength);
  return {
    dx: Math.cos(wind.dir) * a * along,
    dy: Math.sin(wind.dir) * a * along * 0.5,
    lean: -Math.cos(wind.dir) * leanMax[kind] * strength * (0.7 + 0.3 * osc),
  };
}
