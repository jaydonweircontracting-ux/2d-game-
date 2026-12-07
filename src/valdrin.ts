// valdrin.ts — Valdrin V1: ships, bridges, piers, windmill, market stalls.
//
// Pure deterministic placement over the existing square-grid
// world: every structure is a function of (world, seed, sites,
// fields, huts), so the same seed builds the same town every
// time. No sim state, no parallel registry — main.ts reads
// these each frame (cached by a placement key) and draws them
// in the live ground pass.

import type { World } from './world';
import { hash2 } from './world';

export interface ShipRoute {
  /** Water tiles in sailing order (river path or coast walk). */
  tiles: Array<{ x: number; y: number }>;
  /** Home port: the site this ship sails from. */
  site: number;
}

export interface ShipPos {
  /** Fractional tile position (smooth sailing, not tile hops). */
  x: number;
  y: number;
  /** Heading, unit-ish, for the sprite's facing. */
  dirX: number;
  dirY: number;
}

export interface Bridge {
  x: number;
  y: number;
  /** Span direction: land-to-land across the river. */
  dx: number;
  dy: number;
  /** 'wood' on a small stream, 'drawbridge' on a main river. */
  kind: 'wood' | 'drawbridge';
  site: number;
}

export interface Pier {
  x: number;
  y: number;
  dx: number;
  dy: number;
  len: number;
  site: number;
}

export interface WindmillSpot {
  x: number;
  y: number;
  site: number;
}

export interface Stall {
  x: number;
  y: number;
  site: number;
  /** Awning stripes: dark red or slate blue over cream. */
  awning: 'red' | 'blue';
}

const isWater = (w: World, x: number, y: number): boolean => {
  const t = w.tileAt(x, y);
  return t === 'water' || t === 'shallow';
};

const isLand = (w: World, x: number, y: number): boolean => {
  const t = w.tileAt(x, y);
  return t !== 'water' && t !== 'shallow';
};

/** Nearest water tile to (x, y) within radius r, or null. */
function nearestWater(w: World, x: number, y: number, r: number): { x: number; y: number } | null {
  for (let rad = 1; rad <= r; rad++) {
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
        if (isWater(w, x + dx, y + dy)) return { x: x + dx, y: y + dy };
      }
    }
  }
  return null;
}

/** Walk a coast: from a water tile, step to adjacent water
 * tiles that stay beside land, preferring to keep going the
 * same way. Up to `max` tiles; returns the walked path. */
function coastWalk(w: World, sx: number, sy: number, max: number): Array<{ x: number; y: number }> {
  const path: Array<{ x: number; y: number }> = [{ x: sx, y: sy }];
  let dx = 1;
  let dy = 0;
  const seen = new Set<string>([`${sx},${sy}`]);
  for (let i = 0; i < max; i++) {
    const cur = path[path.length - 1];
    // Try: straight, then the two turns, then back — first
    // water tile beside land wins.
    const tries: Array<[number, number]> = [
      [dx, dy],
      [dy, -dx],
      [-dy, dx],
      [-dx, -dy],
    ];
    let next: { x: number; y: number } | null = null;
    for (const [tx, ty] of tries) {
      const nx = cur.x + tx;
      const ny = cur.y + ty;
      if (seen.has(`${nx},${ny}`)) continue;
      if (!isWater(w, nx, ny)) continue;
      // Beside land?
      let beside = false;
      for (let oy = -1; oy <= 1 && !beside; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (isLand(w, nx + ox, ny + oy)) { beside = true; break; }
        }
      }
      if (!beside) continue;
      next = { x: nx, y: ny };
      dx = tx;
      dy = ty;
      break;
    }
    if (!next) break;
    seen.add(`${next.x},${next.y}`);
    path.push(next);
  }
  return path;
}

/** Ship routes: one per site that has water nearby, up to 3.
 * A route is a river path near the site (sailing in flow
 * order) or, where there is no river, a coast walk. The ship
 * sails the route out and back, forever. */
export function shipRoutes(
  w: World,
  sites: Array<{ x: number; y: number }>,
): ShipRoute[] {
  const out: ShipRoute[] = [];
  const sc = w.startCenter();
  const paths = w.riverPaths(sc.x - 160, sc.y - 160, sc.x + 160, sc.y + 160);
  // Longest rivers first — a ship needs room to sail.
  paths.sort((a, b) => b.length - a.length);
  for (let si = 0; si < sites.length && out.length < 3; si++) {
    const site = sites[si];
    const home = nearestWater(w, site.x, site.y, 14);
    if (!home) continue;
    // A river path that passes near the site's water.
    let tiles: Array<{ x: number; y: number }> | null = null;
    for (const p of paths) {
      const near = p.some(([x, y]) => Math.max(Math.abs(x - home.x), Math.abs(y - home.y)) <= 6);
      if (!near) continue;
      if (p.length < 12) continue;
      tiles = p.map(([x, y]) => ({ x, y }));
      break;
    }
    if (!tiles) {
      const walk = coastWalk(w, home.x, home.y, 40);
      if (walk.length < 12) continue;
      tiles = walk;
    }
    out.push({ tiles, site: si });
  }
  return out;
}

/** Where a ship is at (day, minutes): one tile per 30 game
 * minutes, ping-ponging the route so it never leaves the
 * water. Fractional, so the ship glides instead of hopping. */
export function shipAt(route: ShipRoute, day: number, minutes: number): ShipPos {
  const n = route.tiles.length;
  if (n < 2) {
    const t = route.tiles[0];
    return { x: t.x, y: t.y, dirX: 1, dirY: 0 };
  }
  const totalMin = (day - 1) * 1440 + minutes;
  const leg = totalMin / 30; // tiles travelled
  const period = 2 * (n - 1);
  let pos = leg % period;
  if (pos < 0) pos += period;
  const idx = pos > n - 1 ? period - pos : pos;
  const i0 = Math.floor(idx);
  const i1 = Math.min(n - 1, i0 + 1);
  const f = idx - i0;
  const a = route.tiles[i0];
  const b = route.tiles[i1];
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    dirX: b.x - a.x,
    dirY: b.y - a.y,
  };
}

/** The beached founding boat (Empty Island): the first
 * site's shore, where the founders dragged their boats
 * ashore on the first day. One boat, on dry land beside
 * the nearest water, facing it — the landing, kept. */
export interface BeachedBoat { x: number; y: number; dirX: number; dirY: number }
export function beachedBoat(
  w: World,
  sites: Array<{ x: number; y: number }>,
): BeachedBoat | null {
  const first = sites[0];
  if (!first) return null;
  const water = nearestWater(w, first.x, first.y, 12);
  if (!water) return null;
  // The shore tile nearest the water: dry land beside it.
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (let dy = -12; dy <= 12; dy++) {
    for (let dx = -12; dx <= 12; dx++) {
      const x = first.x + dx, y = first.y + dy;
      if (!isLand(w, x, y)) continue;
      const d = Math.hypot(x - water.x, y - water.y);
      if (d < bestD) { bestD = d; best = { x, y }; }
    }
  }
  if (!best) return null;
  return { x: best.x, y: best.y, dirX: Math.sign(water.x - best.x), dirY: Math.sign(water.y - best.y) };
}

/** Bridges are built by NPC work orders, never inferred from terrain.
 * Empty until a completed construction is recorded. */
export function bridgeSites(_w: World, _sites: Array<{ x: number; y: number }>): Bridge[] { return []; }

/** Piers are built and paid for by settlers, not auto-placed. */
export function pierSites(_w: World, _sites: Array<{ x: number; y: number }>): Pier[] { return []; }

/** Windmills require an NPC construction job and stored materials. */
export function windmillSites(
  _w: World,
  _sites: Array<{ x: number; y: number }>,
  _fields: Array<{ site: number; tiles: Array<{ x: number; y: number }> }>,
): WindmillSpot[] { return []; }

/** Markets require actual construction and stocked goods. */
export function stallSites(
  _sites: Array<{ x: number; y: number }>,
  _hutCounts: Array<number>,
): Stall[] { return []; }

/** Lighting infrastructure requires real construction. */
/** No free torch posts at settlement founding. */
export function torchSites(_sites: Array<{ x: number; y: number }>): Array<{ x: number; y: number; site: number }> { return []; }
