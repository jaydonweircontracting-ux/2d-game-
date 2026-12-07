// Stone Soup — the dungeon below Hollowvale. A separate chunk
// area underground, reached by the staircase by the spawn. The
// layout is deterministic from the world seed: the same seed
// always builds the same dungeon, so it never needs saving —
// only what lives in it (monsters, loot, you) saves.
import { World } from './world';
import type { AnimalKind } from './animals';

export const DUNGEON_W = 40;
export const DUNGEON_H = 28;

export interface DungeonLayout {
  w: number;
  h: number;
  /** Row-major grid, one string per row: '#' = stone wall,
   * '.' = floor. */
  tiles: string[];
  /** The staircase down (and back up): the entry tile. */
  stairs: { x: number; y: number };
  /** Wall torches — light and decoration, on floor tiles. */
  torches: { x: number; y: number }[];
  /** Where monsters start (kind, dungeon tile). */
  monsterSpawns: { kind: AnimalKind; x: number; y: number }[];
  /** Where loot starts: gold piles and food, on floor tiles. */
  lootSpawns: { id: string; name: string; count: number; x: number; y: number }[];
}

/** Small seeded RNG (mulberry32) so the same seed builds the
 * same dungeon every load. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The dungeon for the current world seed. Rooms joined by
 * corridors, stairs in the first room, monsters and gold deeper
 * in. The farthest room is the treasure room. */
export function generateDungeon(): DungeonLayout {
  const rng = mulberry32((World.seed * 2654435761 + 0x9e3779b9) | 0);
  const w = DUNGEON_W, h = DUNGEON_H;
  const grid: string[][] = Array.from({ length: h }, () => Array.from({ length: w }, () => '#'));
  const carve = (x: number, y: number): void => {
    if (x > 0 && x < w - 1 && y > 0 && y < h - 1) grid[y][x] = '.';
  };
  interface Room { x: number; y: number; w: number; h: number; cx: number; cy: number }
  const rooms: Room[] = [];
  // Seven rooms, none overlapping, all inside the border.
  for (let tries = 0; tries < 80 && rooms.length < 7; tries++) {
    const rw = 5 + Math.floor(rng() * 5);
    const rh = 4 + Math.floor(rng() * 4);
    const rx = 1 + Math.floor(rng() * (w - rw - 2));
    const ry = 1 + Math.floor(rng() * (h - rh - 2));
    const overlap = rooms.some((r) => rx < r.x + r.w + 1 && rx + rw + 1 > r.x && ry < r.y + r.h + 1 && ry + rh + 1 > r.y);
    if (overlap) continue;
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) carve(x, y);
    rooms.push({ x: rx, y: ry, w: rw, h: rh, cx: rx + Math.floor(rw / 2), cy: ry + Math.floor(rh / 2) });
  }
  // Corridors join each room to the next, so every room is
  // reachable from the stairs.
  for (let i = 1; i < rooms.length; i++) {
    let x = rooms[i - 1].cx, y = rooms[i - 1].cy;
    const tx = rooms[i].cx, ty = rooms[i].cy;
    while (x !== tx) { carve(x, y); x += Math.sign(tx - x); }
    while (y !== ty) { carve(x, y); y += Math.sign(ty - y); }
    carve(tx, ty);
  }
  if (rooms.length === 0) {
    // No rooms fit (should not happen): one room in the middle.
    for (let y = 10; y < 18; y++) for (let x = 14; x < 26; x++) carve(x, y);
    rooms.push({ x: 14, y: 10, w: 12, h: 8, cx: 20, cy: 14 });
  }
  const stairs = { x: rooms[0].cx, y: rooms[0].cy };
  // Torches: two per room, on floor tiles near the corners.
  const torches: { x: number; y: number }[] = [];
  for (const r of rooms) {
    const spots = [
      { x: r.x + 1, y: r.y + 1 },
      { x: r.x + r.w - 2, y: r.y + r.h - 2 },
    ];
    for (const s of spots) {
      if (grid[s.y][s.x] === '.' && !(s.x === stairs.x && s.y === stairs.y)) torches.push(s);
    }
  }
  // Monsters: slimes and bats in every room past the entry, one
  // wolf guarding the treasure room (the farthest room).
  const monsterSpawns: { kind: AnimalKind; x: number; y: number }[] = [];
  const floorIn = (r: Room): { x: number; y: number } => ({
    x: r.x + 1 + Math.floor(rng() * (r.w - 2)),
    y: r.y + 1 + Math.floor(rng() * (r.h - 2)),
  });
  for (let i = 1; i < rooms.length; i++) {
    const r = rooms[i];
    const n = i === rooms.length - 1 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const s = floorIn(r);
      monsterSpawns.push({ kind: rng() < 0.5 ? 'slime' : 'bat', x: s.x, y: s.y });
    }
  }
  if (rooms.length > 1) {
    const s = floorIn(rooms[rooms.length - 1]);
    monsterSpawns.push({ kind: 'wolf', x: s.x, y: s.y });
  }
  // Loot: a gold pile in every room, and the treasure room holds
  // the big pile plus food.
  const lootSpawns: { id: string; name: string; count: number; x: number; y: number }[] = [];
  for (let i = 0; i < rooms.length; i++) {
    const s = floorIn(rooms[i]);
    if (s.x === stairs.x && s.y === stairs.y) continue;
    lootSpawns.push({ id: 'gold', name: 'Gold', count: 5 + Math.floor(rng() * 11), x: s.x, y: s.y });
  }
  if (rooms.length > 1) {
    const t = rooms[rooms.length - 1];
    lootSpawns.push({ id: 'gold', name: 'Gold', count: 30, x: t.cx, y: t.cy });
    const f = floorIn(t);
    lootSpawns.push({ id: 'bread', name: 'Bread', count: 2, x: f.x, y: f.y });
  }
  return {
    w, h,
    tiles: grid.map((row) => row.join('')),
    stairs, torches, monsterSpawns, lootSpawns,
  };
}

/** Is this dungeon tile a wall (or outside the grid)? */
export function isDungeonWall(layout: DungeonLayout, x: number, y: number): boolean {
  if (x < 0 || x >= layout.w || y < 0 || y >= layout.h) return true;
  return layout.tiles[y][x] === '#';
}

/** Can something step onto this dungeon tile? Floors and the
 * stairs, never walls. */
export function isDungeonWalkable(layout: DungeonLayout, x: number, y: number): boolean {
  return !isDungeonWall(layout, x, y);
}
