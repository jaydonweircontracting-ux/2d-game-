// deeptime.ts — deep time: continental drift made visible,
// land bridges and seas opening, asteroid impacts, and
// deep-time climate drift. All pure functions of (seed,
// years / day) — the same seed always gives the same
// history, and nothing here touches live game state, so
// the seed test and the Timeline panel can both read the
// past and the future without running the sim.
//
// The drift itself lives in plates.ts / world.ts (plates
// move 0.01–0.03 tiles/year and the plate term lifts or
// sinks the land near boundaries): measured on seed 42, a
// 512x512 region flips 448 tiles land<->sea in 100 years
// and 1,848 in 500, both directions. This module only
// measures and classifies that motion — it never changes
// the elevation field, so the year-0 world is untouched.

import { elevationAt, biomeAt, temperatureAt, climateDriftTemp, SEA_LEVEL, hash2, mulberry32 } from './world';

export interface CoastFlip {
  x: number;
  y: number;
}

/** Land at a tile in a given plate year. */
export function isLandAt(seed: number, x: number, y: number, years: number): boolean {
  return elevationAt(x, y, seed, years) >= SEA_LEVEL;
}

/** Every tile in a region that flips land<->sea between
 * two plate years. Lists are capped (the totals are not)
 * so a millennium scan stays cheap. */
export function coastFlips(
  seed: number,
  yearsA: number,
  yearsB: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  max = 2000,
): { landToSea: CoastFlip[]; seaToLand: CoastFlip[]; landToSeaTotal: number; seaToLandTotal: number } {
  const landToSea: CoastFlip[] = [];
  const seaToLand: CoastFlip[] = [];
  let landToSeaTotal = 0;
  let seaToLandTotal = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const wasLand = isLandAt(seed, x, y, yearsA);
      const isLand = isLandAt(seed, x, y, yearsB);
      if (wasLand === isLand) continue;
      if (wasLand) {
        landToSeaTotal++;
        if (landToSea.length < max) landToSea.push({ x, y });
      } else {
        seaToLandTotal++;
        if (seaToLand.length < max) seaToLand.push({ x, y });
      }
    }
  }
  return { landToSea, seaToLand, landToSeaTotal, seaToLandTotal };
}

/** The land component a tile belongs to at a plate year:
 * flood fill over land, 4-neighbourhood, capped — the
 * anchor is the component's lowest tile (deterministic).
 * Used to tell whether a plant population or a settlement
 * is cut off from the rest of its kind. */
export function landComponent(
  seed: number,
  x: number,
  y: number,
  years: number,
  maxTiles = 600,
): { tiles: Set<string>; anchor: { x: number; y: number } } {
  const tiles = new Set<string>();
  if (!isLandAt(seed, x, y, years)) return { tiles, anchor: { x, y } };
  const queue: Array<[number, number]> = [[x, y]];
  tiles.add(`${x},${y}`);
  let anchor = { x, y };
  while (queue.length > 0 && tiles.size < maxTiles) {
    const [cx, cy] = queue.pop()!;
    if (cy < anchor.y || (cy === anchor.y && cx < anchor.x)) anchor = { x: cx, y: cy };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      const k = `${nx},${ny}`;
      if (tiles.has(k)) continue;
      if (!isLandAt(seed, nx, ny, years)) continue;
      tiles.add(k);
      queue.push([nx, ny]);
      if (tiles.size >= maxTiles) break;
    }
  }
  return { tiles, anchor };
}

/** How many distinct land components touch a tile's 8
 * neighbours in a window at a plate year (the tile itself
 * treated as blocked). Flood fill is bounded to the window
 * so this stays cheap. */
function neighbourComponents(
  seed: number,
  x: number,
  y: number,
  years: number,
  halfWindow = 10,
): number {
  const seen = new Set<string>();
  let components = 0;
  const neighbours: Array<[number, number]> = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (isLandAt(seed, nx, ny, years)) neighbours.push([nx, ny]);
    }
  }
  for (const [sx, sy] of neighbours) {
    if (seen.has(`${sx},${sy}`)) continue;
    components++;
    const queue: Array<[number, number]> = [[sx, sy]];
    seen.add(`${sx},${sy}`);
    while (queue.length > 0) {
      const [cx, cy] = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx === x && ny === y) continue;
        if (Math.abs(nx - x) > halfWindow || Math.abs(ny - y) > halfWindow) continue;
        const k = `${nx},${ny}`;
        if (seen.has(k)) continue;
        if (!isLandAt(seed, nx, ny, years)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }
  return components;
}

/** What a coastline flip MEANS. A sea->land flip that joins
 * two landmasses which were separate before is a land
 * bridge; a land->sea flip that splits one landmass into
 * two is a sea opening; anything else is the coast
 * shifting. Both are real Specieon moments: a bridge opens
 * a route, a split isolates what lives on either side. */
export function classifyFlip(seed: number, x: number, y: number, yearsA: number, yearsB: number): 'bridge' | 'rift' | 'shift' {
  const wasLand = isLandAt(seed, x, y, yearsA);
  const isLand = isLandAt(seed, x, y, yearsB);
  if (wasLand === isLand) return 'shift';
  // Either way, count the land components around the tile
  // at the earlier year, with the tile itself blocked: a
  // new-land tile joining 2+ components is a bridge; a
  // lost-land tile whose neighbours were 2+ components
  // held the land together, so losing it is a rift.
  return neighbourComponents(seed, x, y, yearsA) >= 2 ? (isLand ? 'bridge' : 'rift') : 'shift';
}

/** The bridge/rift events in a region between two plate
 * years — the ones the chronicle records. Capped: a
 * millennium can flip thousands of tiles, but only the
 * first few shape the story. */
export function bridgeAndRiftEvents(
  seed: number,
  yearsA: number,
  yearsB: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  max = 6,
): Array<{ kind: 'bridge' | 'rift'; x: number; y: number }> {
  const out: Array<{ kind: 'bridge' | 'rift'; x: number; y: number }> = [];
  const flips = coastFlips(seed, yearsA, yearsB, x0, y0, x1, y1, 2000);
  // Alternate the two flip lists and cap each kind at half
  // the total: the sea→land flips come first in scan order
  // and cluster, so a plain first-N pass with a small cap
  // returns six bridges and never reaches a rift. The
  // result is a balanced sample of joins and splits.
  const perKind = Math.ceil(max / 2);
  const counts = { bridge: 0, rift: 0 };
  const sea = flips.seaToLand;
  const land = flips.landToSea;
  for (let i = 0; i < Math.max(sea.length, land.length) && out.length < max; i++) {
    for (const f of [sea[i], land[i]]) {
      if (!f || out.length >= max) continue;
      const kind = classifyFlip(seed, f.x, f.y, yearsA, yearsB);
      if (kind === 'shift' || counts[kind] >= perKind) continue;
      counts[kind]++;
      out.push({ kind, x: f.x, y: f.y });
    }
  }
  return out;
}

// — Asteroids —

export interface AsteroidSpec {
  day: number;
  x: number;
  y: number;
  /** Crater radius, tiles. */
  radius: number;
}

/** The asteroid that strikes on a day, or null. Rare by
 * design: ~1 per 2,900 days (~24 years), so a strike is
 * an event, not weather. Position and crater size come
 * from the day's seeded stream. */
export function asteroidOnDay(seed: number, day: number): AsteroidSpec | null {
  if (hash2(day, 31, seed ^ 0xa571) >= 0.00035) return null;
  const rng = mulberry32((seed ^ Math.imul(day + 1, 974634211) ^ 0xa571) | 0);
  return {
    day,
    x: Math.floor((rng() * 2 - 1) * 480),
    y: Math.floor((rng() * 2 - 1) * 480),
    radius: 6 + Math.floor(rng() * 5),
  };
}

/** Every strike in a day range, in order. */
export function asteroidsInRange(seed: number, dayA: number, dayB: number): AsteroidSpec[] {
  const out: AsteroidSpec[] = [];
  for (let d = Math.max(1, dayA); d <= dayB; d++) {
    const a = asteroidOnDay(seed, d);
    if (a) out.push(a);
  }
  return out;
}

/** Growth dimming during an impact winter: 0.4 for the 180
 * days after a strike (ash in the sky), 1 otherwise. Pure
 * — the sim reads it per day, so live play and a
 * fast-forward jump see the same dimming. */
export function impactDim(seed: number, day: number): number {
  for (let d = Math.max(1, day - 179); d <= day; d++) {
    if (asteroidOnDay(seed, d)) return 0.4;
  }
  return 1;
}

// — Climate drift —

/** How the climate moved between two plate years over a
 * region: the mean temperature shift and the share of
 * tiles whose biome changed — the number the Timeline
 * panel shows, and the proof that biomes migrate. */
export function climateShift(
  seed: number,
  yearsA: number,
  yearsB: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): { tempDelta: number; biomeChanged: number; total: number } {
  let tempSum = 0;
  let biomeChanged = 0;
  let total = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      total++;
      tempSum += temperatureAt(x, y, seed, yearsB) - temperatureAt(x, y, seed, yearsA);
      if (biomeAt(x, y, seed, yearsA) !== biomeAt(x, y, seed, yearsB)) biomeChanged++;
    }
  }
  return { tempDelta: total ? tempSum / total : 0, biomeChanged, total };
}

export { climateDriftTemp };
