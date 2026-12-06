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

/** Bridges: where a trail would cross a river near a site.
 * A river tile whose two opposite neighbours are land is a
 * crossing: the bridge spans land-to-land across the channel.
 * Main rivers (flow >= 2) get a stone drawbridge, streams a
 * wooden bridge. One per site, nearest first. */
export function bridgeSites(
  w: World,
  sites: Array<{ x: number; y: number }>,
): Bridge[] {
  const out: Bridge[] = [];
  for (let si = 0; si < sites.length; si++) {
    const site = sites[si];
    const rivers = w.riverTilesIn(site.x - 16, site.y - 16, site.x + 16, site.y + 16);
    let best: Bridge | null = null;
    let bestD = Infinity;
    for (const [k, flow] of rivers) {
      const [x, y] = k.split(',').map(Number);
      const d = Math.max(Math.abs(x - site.x), Math.abs(y - site.y));
      if (d >= bestD) continue;
      // Crossing: opposite neighbours land, the other pair water.
      for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
        const landA = isLand(w, x + dx, y + dy);
        const landB = isLand(w, x - dx, y - dy);
        const waterA = isWater(w, x - dy, y + dx);
        const waterB = isWater(w, x + dy, y - dx);
        if (landA && landB && (waterA || waterB)) {
          best = { x, y, dx, dy, kind: flow >= 2 ? 'drawbridge' : 'wood', site: si };
          bestD = d;
          break;
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

/** Piers: at coastal sites, planks reaching from the shore
 * into the water — a harbour stub where ships could moor.
 * One per site that has water within 10 tiles. */
export function pierSites(
  w: World,
  sites: Array<{ x: number; y: number }>,
): Pier[] {
  const out: Pier[] = [];
  for (let si = 0; si < sites.length; si++) {
    const site = sites[si];
    const water = nearestWater(w, site.x, site.y, 10);
    if (!water) continue;
    // Step from the water back to land: the shore tile.
    let shore: { x: number; y: number } | null = null;
    let dir: { x: number; y: number } = { x: 0, y: 0 };
    outer: for (let rad = 1; rad <= 3; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const nx = water.x + dx;
          const ny = water.y + dy;
          if (!isLand(w, nx, ny)) continue;
          // The pier runs from this shore tile toward the water.
          shore = { x: nx, y: ny };
          dir = { x: Math.sign(water.x - nx), y: Math.sign(water.y - ny) };
          break outer;
        }
      }
    }
    if (!shore) continue;
    // Length: how far the water runs in that direction.
    let len = 0;
    for (let i = 1; i <= 4; i++) {
      if (!isWater(w, shore.x + dir.x * i, shore.y + dir.y * i)) break;
      len = i;
    }
    if (len < 2) continue;
    out.push({ x: shore.x, y: shore.y, dx: dir.x, dy: dir.y, len, site: si });
  }
  return out;
}

/** Windmills: one per farming site, on grass beside the
 * fields — the site with the most field tiles first. */
export function windmillSites(
  w: World,
  sites: Array<{ x: number; y: number }>,
  fields: Array<{ site: number; tiles: Array<{ x: number; y: number }> }>,
): WindmillSpot[] {
  const bySite = new Map<number, number>();
  for (const f of fields) bySite.set(f.site, (bySite.get(f.site) ?? 0) + f.tiles.length);
  const ranked = [...bySite.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  const out: WindmillSpot[] = [];
  for (const [siteIdx] of ranked) {
    const site = sites[siteIdx];
    if (!site) continue;
    // A grass tile near a field of this site, not on a field.
    const fieldTiles = fields.filter((f) => f.site === siteIdx).flatMap((f) => f.tiles);
    if (fieldTiles.length === 0) continue;
    const anchor = fieldTiles[Math.floor(hash2(site.x, site.y, w.seed) * fieldTiles.length) % fieldTiles.length];
    let spot: { x: number; y: number } | null = null;
    for (let rad = 1; rad <= 6 && !spot; rad++) {
      for (let dy = -rad; dy <= rad && !spot; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const nx = anchor.x + dx;
          const ny = anchor.y + dy;
          const t = w.tileAt(nx, ny);
          if (t !== 'grass' && t !== 'dirt') continue;
          if (fieldTiles.some((ft) => ft.x === nx && ft.y === ny)) continue;
          spot = { x: nx, y: ny };
          break;
        }
      }
    }
    if (spot) out.push({ ...spot, site: siteIdx });
  }
  return out;
}

/** Market stalls: a site with 3+ huts gets a little market —
 * two stalls beside the site centre, striped awnings over a
 * counter. The awning colour is fixed per site. */
export function stallSites(
  sites: Array<{ x: number; y: number }>,
  hutCounts: Array<number>,
): Stall[] {
  const out: Stall[] = [];
  for (let si = 0; si < sites.length; si++) {
    if ((hutCounts[si] ?? 0) < 3) continue;
    const site = sites[si];
    const awning: 'red' | 'blue' = hash2(site.x, site.y, 0x5a11) < 0.5 ? 'red' : 'blue';
    const offsets: Array<[number, number]> = [[2, 1], [-2, 2]];
    for (const [ox, oy] of offsets) {
      out.push({ x: site.x + ox, y: site.y + oy, site: si, awning });
    }
  }
  return out;
}

/** A torch post for a site: two posts flanking the site
 * centre, lit at night. Positions are fixed per site. */
export function torchSites(
  sites: Array<{ x: number; y: number }>,
): Array<{ x: number; y: number; site: number }> {
  const out: Array<{ x: number; y: number; site: number }> = [];
  for (let si = 0; si < sites.length; si++) {
    const site = sites[si];
    out.push({ x: site.x - 2, y: site.y - 1, site: si });
    out.push({ x: site.x + 2, y: site.y - 1, site: si });
  }
  return out;
}
