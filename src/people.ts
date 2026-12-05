// people.ts — the first people in The Long Run.
//
// Adapted from Hollowvale's NPC/settler systems (read-only
// reference — that checkout is never edited): an NPC has a tile
// and a previous tile (smooth interpolation between them), a
// facing, a work target and carried stacks; they gather within
// NPC_HOME_RADIUS (12) of home, and a settler carrying enough
// wood builds a cottage near the settlement centre (5 wood in
// Hollowvale, 5 wood here — a tree yields 6-12, so one tree is
// one or two huts); movement is one tile per step along a BFS
// path (Hollowvale's findPath, 4-directional). What is
// different here:
//
//   * Steps run on GAME time, not every frame: one tile per 2
//     game-minutes, so the clock speed (1x/6x/24x/paused) drives
//     the people, and a paused clock pauses them.
//   * Trees are real sim plants: chopping calls sim.harvestAt,
//     which removes the plant — the sim regrows the forest, so
//     a worked-out patch recovers on its own.
//   * Trails are the PERSISTENT version of Hollowvale's
//     grassTrail (a short-lived footstep press, ~20 ticks):
//     wear accumulates per crossing and fades slowly per
//     game-day, so the paths people actually walk become dirt.
//   * Huts persist for the session and render on the terrain,
//     the map and the minimap.
//
// People are NOT in the sim digest: their movement is
// real-time/dt-based and non-deterministic. The seed test
// never touches this module.

import { mulberry32 } from './world';
import type { Terrain } from './world';
import type { PlantState } from './sim';

/** What people.ts needs from the world — a narrow interface
 * so the module never imports main.ts (which would be a
 * cycle). main.ts wires the real World/Sim in. */
export interface PeopleWorld {
  terrainAt(x: number, y: number): Terrain;
  plantAt(x: number, y: number): PlantState | null;
  harvestAt(x: number, y: number): { wood: number; food: number; fibre: number } | null;
}

export type PersonState = 'toTree' | 'chop' | 'toHome' | 'build' | 'idle' | 'walk';

export interface Person {
  id: number;
  name: string;
  /** Tile the person is standing on (integer). */
  x: number;
  y: number;
  /** Tile they stepped from — kept for the step timer, but
   * the render position is rx/ry below (it glides). */
  prevX: number;
  prevY: number;
  /** Render position in tiles (float): glides toward the
   * logical tile at ~3 tiles/s of real time, so figures
   * move continuously instead of popping tile to tile. */
  rx: number;
  ry: number;
  /** Accumulated render distance, in tiles: drives the
   * continuous leg swing (one full swing per tile walked). */
  bob: number;
  /** Per-person step-speed multiplier (0.8–1.25): people
   * walk at visibly different paces instead of lockstep. */
  speed: number;
  facingX: number;
  facingY: number;
  homeX: number;
  homeY: number;
  /** This person's own doorstep: a random walkable tile
   * within 2 of home, so they do not all walk home to the
   * exact same centre tile and bunch into one cluster. */
  doorX: number;
  doorY: number;
  site: number;
  state: PersonState;
  path: Array<{ x: number; y: number }>;
  pathI: number;
  /** Tree tile being chopped, or the walk destination. */
  target: { x: number; y: number } | null;
  chopLeft: number;
  buildLeft: number;
  carried: number;
  wait: number;
  tunic: string;
  /** Game-minutes until this person's next step (staggered
   * per person, so they do not all move in lockstep). */
  timer: number;
}

export interface Hut {
  id: number;
  x: number;
  y: number;
  site: number;
  /** Drawn mirrored when true: the hut sprite is
   * asymmetric (chimney right, lit window left), so a flip
   * visibly varies the hut's orientation. */
  flip: boolean;
}

/** Short first names, picked by hash — the video's people are
 * named individuals, not "Settler 3". */
const FIRST_NAMES = [
  'Bram', 'Eda', 'Tomas', 'Mira', 'Haldor', 'Sella', 'Oskar', 'Nia',
  'Fen', 'Greta', 'Aldous', 'Wren', 'Joren', 'Lysa', 'Caspian', 'Maren',
  'Tobias', 'Elin', 'Rurik', 'Sable', 'Emric', 'Tilda', 'Boden', 'Anya',
  'Kester', 'Liora', 'Dain', 'Petra',
];

/** Single-colour tunics, like the video's people: one flat
 * colour per person, readable at ~10px. */
const TUNICS = ['#b8442e', '#2e5fb8', '#3f7d2c', '#c79a2e', '#7a4a21', '#6b3fa0', '#c96a1e', '#2e8a8a'];

export const PEOPLE_START = 12;
export const PEOPLE_MAX = 36;
export const HUTS_PER_SITE = 4;
export const HUT_WOOD = 5;
export const HOME_RADIUS = 12;
export const MAX_CARRY = 20;
/** Game-minutes per step (one tile) at speed 1. */
export const STEP_MINUTES = 2;
const CHOPS_PER_TREE = 3;
const BUILD_STEPS = 3;
const TRAIL_GAIN = 0.05;
const TRAIL_SHOW = 0.3;
const TRAIL_DECAY = 0.95;

const key = (x: number, y: number): string => `${x},${y}`;

export class People {
  readonly seed: number;
  private w: PeopleWorld;
  private rng: () => number;
  enabled: boolean;
  /** Step-rate multiplier (probe only; normal play is 1). */
  speedMul = 1;
  /** Bumps whenever a hut appears or a trail first shows —
   * the far view repaints on it (it otherwise only repaints
   * when the camera moves). */
  version = 0;
  people: Person[] = [];
  huts: Hut[] = [];
  /** Tile key -> wear 0..1. */
  private trails = new Map<string, number>();
  private claimed = new Map<string, number>();
  private sites: Array<{ x: number; y: number }> = [];
  private nextPerson = 0;
  private nextHut = 0;
  private lastDay = 1;

  constructor(seed: number, world: PeopleWorld, startX: number, startY: number, enabled: boolean) {
    this.seed = seed;
    this.w = world;
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.enabled = enabled;
    // Spread the first people over several sites near wood +
    // water, 30-80 tiles out from the start — different areas,
    // not one clump.
    const siteCount = 4;
    for (let i = 0; i < siteCount; i++) {
      const site = this.findSite(startX, startY, 30, 80);
      if (!site) break;
      this.sites.push(site);
    }
    if (this.sites.length === 0) {
      // No good site anywhere nearby (an ocean start): fall
      // back to the start itself and let them work outward.
      this.sites.push({ x: Math.round(startX), y: Math.round(startY) });
    }
    for (let i = 0; i < PEOPLE_START; i++) {
      const site = this.sites[i % this.sites.length];
      this.spawnPerson(site, i);
    }
  }

  // — Spawning —

  private spawnPerson(site: { x: number; y: number }, siteIdx: number): Person | null {
    // Stand on a walkable tile near the site centre.
    const spot = this.nearWalkable(site.x, site.y, 3) ?? { x: site.x, y: site.y };
    const id = this.nextPerson++;
    const door = this.doorstepFor(site.x, site.y);
    const p: Person = {
      id,
      name: FIRST_NAMES[Math.floor(mulberry32(this.seed ^ (id * 2654435761))() * FIRST_NAMES.length) % FIRST_NAMES.length],
      x: spot.x,
      y: spot.y,
      prevX: spot.x,
      prevY: spot.y,
      rx: spot.x,
      ry: spot.y,
      bob: this.rng() * 2,
      speed: 0.8 + this.rng() * 0.45,
      facingX: 1,
      facingY: 0,
      homeX: site.x,
      homeY: site.y,
      doorX: door.x,
      doorY: door.y,
      site: siteIdx,
      state: 'toTree',
      path: [],
      pathI: 0,
      target: null,
      chopLeft: 0,
      buildLeft: 0,
      carried: 0,
      wait: 0,
      tunic: TUNICS[id % TUNICS.length],
      timer: (id % 5) * (STEP_MINUTES / 5),
    };
    this.people.push(p);
    return p;
  }

  /** A person's own doorstep: a random walkable tile within
   * 2 of home, re-rolled whenever home moves. */
  private doorstepFor(hx: number, hy: number): { x: number; y: number } {
    const cands: Array<{ x: number; y: number }> = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (this.walkable(hx + dx, hy + dy)) cands.push({ x: hx + dx, y: hy + dy });
      }
    }
    if (cands.length === 0) return { x: hx, y: hy };
    return cands[Math.floor(this.rng() * cands.length)];
  }

  /** A camp site: walkable ground, trees within 6 tiles and
   * water within 12 — people settle where they can chop and
   * drink. Deterministic from the seed. */
  private findSite(cx: number, cy: number, minR: number, maxR: number): { x: number; y: number } | null {
    for (let tries = 0; tries < 24; tries++) {
      const angle = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = Math.round(cx + Math.cos(angle) * dist);
      const y = Math.round(cy + Math.sin(angle) * dist);
      if (!this.walkable(x, y)) continue;
      if (this.sites.some((s) => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) < 30)) continue;
      // Trees nearby (a 7x7 box is enough to know a forest
      // edge when you see one).
      let trees = 0;
      for (let dy = -3; dy <= 3 && trees < 3; dy++) {
        for (let dx = -3; dx <= 3 && trees < 3; dx++) {
          const pl = this.w.plantAt(x + dx, y + dy);
          if (pl && pl.kind === 'tree' && pl.stage !== 'seed' && pl.stage !== 'dead') trees++;
        }
      }
      if (trees < 3) continue;
      // Water within 12 (stride 2 — a lake or river is wide).
      let water = false;
      for (let dy = -12; dy <= 12 && !water; dy += 2) {
        for (let dx = -12; dx <= 12 && !water; dx += 2) {
          const t = this.w.terrainAt(x + dx, y + dy);
          if (t === 'water' || t === 'shallow') water = true;
        }
      }
      if (!water) continue;
      return { x, y };
    }
    return null;
  }

  private nearWalkable(x: number, y: number, r: number): { x: number; y: number } | null {
    for (let rad = 0; rad <= r; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          if (this.walkable(x + dx, y + dy)) return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  // — Walkability + BFS (Hollowvale's findPath shape) —

  walkable(x: number, y: number): boolean {
    const t = this.w.terrainAt(x, y);
    if (t === 'water' || t === 'shallow' || t === 'tree') return false;
    if (this.huts.some((h) => h.x === x && h.y === y)) return false;
    return true;
  }

  private findPath(from: { x: number; y: number }, to: { x: number; y: number }, maxNodes = 20000): Array<{ x: number; y: number }> | null {
    // The neighbour order is shuffled per path: a fixed
    // order made every person take the identical route and
    // walk in a line. (BFS still finds a shortest path —
    // only which shortest path varies.)
    const shuffledDirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = shuffledDirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [shuffledDirs[i], shuffledDirs[j]] = [shuffledDirs[j], shuffledDirs[i]];
    }
    const prev = new Map<string, { x: number; y: number }>();
    const seen = new Set<string>([key(from.x, from.y)]);
    const queue: Array<{ x: number; y: number }> = [{ ...from }];
    let head = 0;
    while (head < queue.length && queue.length <= maxNodes) {
      const cur = queue[head++];
      if (cur.x === to.x && cur.y === to.y) {
        const path: Array<{ x: number; y: number }> = [];
        let c: { x: number; y: number } | undefined = cur;
        while (c && !(c.x === from.x && c.y === from.y)) {
          path.push({ ...c });
          c = prev.get(key(c.x, c.y));
        }
        path.reverse();
        return path;
      }
      for (const d of shuffledDirs) {
        const nx = cur.x + d.x;
        const ny = cur.y + d.y;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        // The destination itself is always reachable — a
        // person can arrive at their tree even if another
        // person is standing beside it.
        if ((nx !== to.x || ny !== to.y) && !this.walkable(nx, ny)) continue;
        seen.add(k);
        prev.set(k, { ...cur });
        queue.push({ x: nx, y: ny });
      }
    }
    return null;
  }

  // — The step loop: game time, not frames —

  /** Advance the people by real dt at the current clock speed
   * (game-minutes per real second). A paused clock pauses the
   * people. Called once per frame from main.ts. */
  update(dt: number, gameMinutesPerSecond: number, day: number): void {
    if (!this.enabled) return;
    if (day !== this.lastDay) {
      this.lastDay = day;
      this.decayTrails();
    }
    // The render glide runs on REAL time, before the paused
    // check below: when the clock pauses mid-step, figures
    // settle onto their tiles instead of freezing mid-glide.
    // Max 3 tiles/s, so a step (one tile) settles in ~0.33s
    // and the figure never lags its logical tile by more
    // than a step.
    const glide = 3 * dt;
    for (const p of this.people) {
      const ox = p.rx;
      const oy = p.ry;
      p.rx += Math.max(-glide, Math.min(glide, p.x - p.rx));
      p.ry += Math.max(-glide, Math.min(glide, p.y - p.ry));
      p.bob += Math.hypot(p.rx - ox, p.ry - oy);
    }
    if (gameMinutesPerSecond <= 0) return;
    for (const p of this.people) {
      p.timer += dt * gameMinutesPerSecond;
      const interval = STEP_MINUTES / (this.speedMul * p.speed);
      if (p.timer >= interval) {
        p.timer -= interval;
        this.step(p);
      }
    }
  }

  /** Fraction of the current step interval elapsed — kept
   * for the step timer; the render position no longer uses
   * it (rx/ry glide instead). */
  stepFrac(p: Person): number {
    const interval = STEP_MINUTES / (this.speedMul * p.speed);
    return Math.max(0, Math.min(1, p.timer / interval));
  }

  private step(p: Person): void {
    // Following a path: one tile per step.
    if (p.pathI < p.path.length) {
      const next = p.path[p.pathI++];
      p.prevX = p.x;
      p.prevY = p.y;
      p.facingX = Math.sign(next.x - p.x);
      p.facingY = Math.sign(next.y - p.y);
      p.x = next.x;
      p.y = next.y;
      this.wear(p.x, p.y);
      if (p.pathI >= p.path.length) this.arrive(p);
      return;
    }
    // No path: act on the current state.
    switch (p.state) {
      case 'toTree': {
        this.pickTree(p);
        break;
      }
      case 'chop': {
        p.chopLeft--;
        if (p.chopLeft <= 0) this.finishChop(p);
        break;
      }
      case 'toHome': {
        // Already home (no path to follow).
        this.arriveHome(p);
        break;
      }
      case 'build': {
        p.buildLeft--;
        if (p.buildLeft <= 0) this.finishBuild(p);
        break;
      }
      case 'idle': {
        if (p.wait > 0) {
          p.wait--;
          // Standing around: look around now and then, like
          // a person watching the site, not a statue.
          if (this.rng() < 0.3) p.facingX = this.rng() < 0.5 ? 1 : -1;
        } else if (this.rng() < 0.45) {
          this.wander(p);
        } else {
          p.state = 'toTree';
        }
        break;
      }
      case 'walk': {
        p.state = 'idle';
        if (p.wait <= 0) p.wait = 2;
        break;
      }
    }
  }

  private arrive(p: Person): void {
    switch (p.state) {
      case 'toTree': {
        // Beside the tree: start chopping.
        p.state = 'chop';
        p.chopLeft = CHOPS_PER_TREE;
        break;
      }
      case 'toHome': {
        this.arriveHome(p);
        break;
      }
      case 'walk': {
        p.state = 'idle';
        if (p.wait <= 0) p.wait = 2;
        break;
      }
      default:
        break;
    }
  }

  /** Wander: pick a random walkable spot near home, walk
   * there, and stand around for a while. This is what makes
   * the site look lived-in between jobs — people drift to
   * different spots at different times instead of marching
   * straight from tree to hut and back. */
  private wander(p: Person): boolean {
    const spot = this.nearWalkable(
      p.homeX + Math.floor(this.rng() * 17) - 8,
      p.homeY + Math.floor(this.rng() * 17) - 8,
      4,
    );
    if (!spot) return false;
    const path = this.findPath({ x: p.x, y: p.y }, spot);
    if (!path || path.length === 0) return false;
    p.path = path;
    p.pathI = 0;
    p.state = 'walk';
    p.target = { x: spot.x, y: spot.y };
    p.wait = 4 + Math.floor(this.rng() * 7);
    return true;
  }

  private arriveHome(p: Person): void {
    if (p.carried >= HUT_WOOD && this.hutsAt(p.site) < HUTS_PER_SITE) {
      p.state = 'build';
      p.buildLeft = BUILD_STEPS;
    } else if (p.carried >= MAX_CARRY) {
      // Hands full and nowhere to build: rest at home until
      // the site grows (or a new site opens).
      p.state = 'idle';
      p.wait = 10;
    } else if (this.rng() < 0.35 && this.wander(p)) {
      // Back home with nothing urgent: drift off and live a
      // little before the next tree.
    } else {
      p.state = 'toTree';
    }
  }

  /** Pick an unclaimed tree within HOME_RADIUS of home,
   * walk to a tile beside it, and chop. Several people
   * working at once must not all take the same tree and
   * the same path: the pick is random among the ~6 nearest
   * unclaimed trees, and the approach tile is shuffled. */
  private pickTree(p: Person): void {
    const cands: Array<{ x: number; y: number }> = [];
    for (let r = 1; r <= HOME_RADIUS && cands.length < 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = p.homeX + dx;
          const ty = p.homeY + dy;
          const pl = this.w.plantAt(tx, ty);
          if (!pl || pl.kind !== 'tree' || pl.stage === 'seed' || pl.stage === 'dead') continue;
          if (this.claimed.has(key(tx, ty))) continue;
          cands.push({ x: tx, y: ty });
        }
      }
    }
    // Random among the nearest few, not the single nearest —
    // that is what sent everyone to the same tree in a line.
    // (Candidates arrive in ring order, nearest first, so
    // trimming to 8 keeps the walks short.)
    const near = cands.slice(0, 8);
    for (let i = near.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [near[i], near[j]] = [near[j], near[i]];
    }
    for (const { x: tx, y: ty } of near) {
      // A walkable tile beside the tree to chop from, in a
      // shuffled order so two people at one tree approach
      // from different sides.
      const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
      for (let i = dirs.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
      }
      for (const d of dirs) {
        const ax = tx + d.x;
        const ay = ty + d.y;
        if (!this.walkable(ax, ay)) continue;
        const path = this.findPath({ x: p.x, y: p.y }, { x: ax, y: ay });
        if (!path) continue;
        this.claimed.set(key(tx, ty), p.id);
        p.target = { x: tx, y: ty };
        p.path = path;
        p.pathI = 0;
        p.state = 'toTree';
        if (path.length === 0) {
          p.state = 'chop';
          p.chopLeft = CHOPS_PER_TREE;
        }
        return;
      }
    }
    // No tree in reach — the patch is worked out (it regrows
    // through the sim). Wander nearby and try again later.
    const spot = this.nearWalkable(p.homeX + Math.floor(this.rng() * 11) - 5, p.homeY + Math.floor(this.rng() * 11) - 5, 4);
    if (spot) {
      const path = this.findPath({ x: p.x, y: p.y }, spot);
      if (path && path.length > 0) {
        p.path = path;
        p.pathI = 0;
        p.state = 'walk';
        p.wait = 6;
        return;
      }
    }
    p.state = 'idle';
    p.wait = 8;
  }

  private finishChop(p: Person): void {
    if (p.target) {
      this.claimed.delete(key(p.target.x, p.target.y));
      const yld = this.w.harvestAt(p.target.x, p.target.y);
      if (yld) p.carried = Math.min(MAX_CARRY, p.carried + yld.wood);
      p.target = null;
    }
    p.state = p.carried >= HUT_WOOD ? 'toHome' : 'toTree';
    if (p.state === 'toHome') {
      // Walk home to this person's own doorstep, not the
      // site centre — that is what bunched everyone onto
      // one tile.
      const path = this.findPath({ x: p.x, y: p.y }, { x: p.doorX, y: p.doorY });
      p.path = path ?? [];
      p.pathI = 0;
      if (p.path.length === 0) this.arriveHome(p);
    }
  }

  private finishBuild(p: Person): void {
    const spot = this.findHutSpot(p.homeX, p.homeY, p.site);
    if (spot) {
      // A town clears the ground it builds on: a bush or
      // flower under the hut is harvested away.
      const pl = this.w.plantAt(spot.x, spot.y);
      if (pl && pl.kind !== 'tree') this.w.harvestAt(spot.x, spot.y);
      this.huts.push({ id: this.nextHut++, x: spot.x, y: spot.y, site: p.site, flip: spot.flip });
      this.version++;
      p.carried = Math.max(0, p.carried - HUT_WOOD);
      if (this.hutsAt(p.site) >= HUTS_PER_SITE) this.siteFull(p.site);
    } else {
      // Nowhere to build after all — keep the wood, try later.
      p.state = 'idle';
      p.wait = 10;
      return;
    }
    p.state = 'toTree';
  }

  /** A free spot for a hut near a site centre. The old ring
   * scan returned the first spot in fixed dx/dy order, so
   * every hut landed at the same relative offsets — perfect
   * rows. Now: gather the candidates in radius 2..9, score
   * them for clustering near this site's existing huts (a
   * village grows around its first huts, with irregular
   * gaps), and pick randomly among the best — never a grid. */
  private findHutSpot(hx: number, hy: number, site: number): { x: number; y: number; flip: boolean } | null {
    const cands: Array<{ x: number; y: number; score: number }> = [];
    for (let r = 2; r <= 9; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = hx + dx;
          const y = hy + dy;
          if (!this.walkable(x, y)) continue;
          const pl = this.w.plantAt(x, y);
          if (pl && pl.kind === 'tree') continue;
          if (this.huts.some((h) => Math.max(Math.abs(h.x - x), Math.abs(h.y - y)) <= 1)) continue;
          // Cluster near an existing hut of this site (within
          // 4 tiles), but not at a fixed distance from it —
          // the jitter below is what breaks the rows.
          let near = 0;
          for (const h of this.huts) {
            if (h.site !== site) continue;
            const d = Math.max(Math.abs(h.x - x), Math.abs(h.y - y));
            if (d <= 4) near = Math.max(near, 5 - d);
          }
          cands.push({ x, y, score: near * 2 - r * 0.15 + this.rng() * 1.6 });
        }
      }
    }
    if (cands.length === 0) return null;
    cands.sort((a, b) => b.score - a.score);
    const top = cands.slice(0, Math.min(6, cands.length));
    const pick = top[Math.floor(this.rng() * top.length)];
    return { x: pick.x, y: pick.y, flip: this.rng() < 0.5 };
  }

  private hutsAt(site: number): number {
    let n = 0;
    for (const h of this.huts) if (h.site === site) n++;
    return n;
  }

  /** A site with 4 huts is full: a new person founds a new
   * site (the tribe grows), and the people here walk to it —
   * the frontier moves on. */
  private siteFull(siteIdx: number): void {
    const old = this.sites[siteIdx];
    if (!old) return;
    const next = this.findSite(old.x, old.y, 30, 80);
    if (!next) return;
    const newIdx = this.sites.length;
    this.sites.push(next);
    if (this.people.length < PEOPLE_MAX) {
      this.spawnPerson(next, newIdx);
    }
    for (const p of this.people) {
      if (p.site !== siteIdx) continue;
      // Moving on abandons any tree they were chopping.
      if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
      p.target = null;
      p.site = newIdx;
      p.homeX = next.x;
      p.homeY = next.y;
      const door = this.doorstepFor(next.x, next.y);
      p.doorX = door.x;
      p.doorY = door.y;
      p.state = 'toHome';
      const path = this.findPath({ x: p.x, y: p.y }, { x: next.x, y: next.y });
      p.path = path ?? [];
      p.pathI = 0;
    }
  }

  // — Trails: wear where people walk —

  private wear(x: number, y: number): void {
    const t = this.w.terrainAt(x, y);
    if (t !== 'grass' && t !== 'dirt' && t !== 'sand') return;
    const k = key(x, y);
    const before = this.trails.get(k) ?? 0;
    const after = Math.min(1, before + TRAIL_GAIN);
    this.trails.set(k, after);
    if (before < TRAIL_SHOW && after >= TRAIL_SHOW) this.version++;
    if (this.trails.size > 8000) {
      // Prune the faintest trails first.
      for (const [kk, v] of this.trails) {
        if (v < 0.3) this.trails.delete(kk);
        if (this.trails.size <= 8000) break;
      }
    }
  }

  private decayTrails(): void {
    for (const [k, v] of this.trails) {
      const nv = v * TRAIL_DECAY;
      if (nv < 0.05) this.trails.delete(k);
      else this.trails.set(k, nv);
    }
  }

  trailWearAt(x: number, y: number): number {
    return this.trails.get(key(x, y)) ?? 0;
  }

  trailsIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number; wear: number }> {
    const out: Array<{ x: number; y: number; wear: number }> = [];
    for (const [k, v] of this.trails) {
      if (v < TRAIL_SHOW) continue;
      const [x, y] = k.split(',').map(Number);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push({ x, y, wear: v });
    }
    return out;
  }

  // — Test / probe controls —

  /** Teleport a person to a tile (probe only): clears their
   * path and state so the next step starts clean from there. */
  directPerson(id: number, x: number, y: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
    p.target = null;
    p.path = [];
    p.pathI = 0;
    p.x = x;
    p.y = y;
    p.prevX = x;
    p.prevY = y;
    p.rx = x;
    p.ry = y;
    p.homeX = x;
    p.homeY = y;
    const door = this.doorstepFor(x, y);
    p.doorX = door.x;
    p.doorY = door.y;
    p.state = 'idle';
    p.wait = 0;
    p.timer = 0;
    return true;
  }

  /** Walk a person to a tile and idle there (probe only). */
  sendPersonTo(id: number, x: number, y: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    const path = this.findPath({ x: p.x, y: p.y }, { x, y });
    if (!path) return false;
    // Walking away abandons any tree they were chopping —
    // release the claim so another person can take it.
    if (p.target && p.state !== 'walk') this.claimed.delete(key(p.target.x, p.target.y));
    p.path = path;
    p.pathI = 0;
    p.state = 'walk';
    p.target = { x, y };
    return true;
  }

  /** Render list: the gliding render positions (rx/ry) for
   * the live pass, y-sorted by the caller like the plants.
   * bob drives the continuous leg swing. */
  renderList(): Array<{ x: number; y: number; facingX: number; tunic: string; name: string; state: PersonState; bob: number }> {
    const out: Array<{ x: number; y: number; facingX: number; tunic: string; name: string; state: PersonState; bob: number }> = [];
    for (const p of this.people) {
      out.push({
        x: p.rx,
        y: p.ry,
        facingX: p.facingX,
        tunic: p.tunic,
        name: p.name,
        state: p.state,
        bob: p.bob,
      });
    }
    return out;
  }

  /** Render positions (probe only): the gliding rx/ry the
   * figures actually draw at, for the smoothness checks. */
  peopleRender(): Array<{ id: number; rx: number; ry: number; x: number; y: number; state: PersonState }> {
    return this.people.map((p) => ({ id: p.id, rx: p.rx, ry: p.ry, x: p.x, y: p.y, state: p.state }));
  }

  /** Send a person wandering now (probe only). */
  wanderPerson(id: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
    p.target = null;
    p.path = [];
    p.pathI = 0;
    return this.wander(p);
  }

  peopleList(): Array<{ id: number; name: string; x: number; y: number; state: PersonState; carried: number; homeX: number; homeY: number; site: number }> {
    return this.people.map((p) => ({
      id: p.id,
      name: p.name,
      x: p.x,
      y: p.y,
      state: p.state,
      carried: p.carried,
      homeX: p.homeX,
      homeY: p.homeY,
      site: p.site,
    }));
  }

  hutsList(): Hut[] {
    return this.huts.map((h) => ({ ...h }));
  }

  siteList(): Array<{ x: number; y: number }> {
    return this.sites.map((s) => ({ ...s }));
  }
}
