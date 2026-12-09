// disasters.ts — rain storms, tornadoes, volcanoes, tsunamis,
// forest fires, mudslides and earthquakes.
//
// A deterministic event scheduler: every event is a pure
// function of (seed, day) — the same seed + the same days
// always produces the same storms, quakes and eruptions, no
// matter when the world is visited. Application is ordered
// (days ascending, kinds in a fixed order) and every random
// draw comes from a hash of (seed, day, kind, tile), so a
// replayed history lands on the same scars.
//
// Every event has a VISIBLE effect in the ground view and a
// REAL sim effect: rain wets soil, tornadoes uproot trees and
// tear huts down, lava flows downhill and cools to basalt,
// tsunamis flood the coast and leave silt, fires consume
// plants and leave ash-rich ground, mudslides strip soil
// uphill and bury it downhill, quakes shake the camera and
// can trigger a tsunami or a mudslide.
//
// Events are paused in ?testmode=1 (main.ts skips update
// there) unless forced through the force* hooks, so the
// probe's world stays still until it strikes.

import { hash2, mulberry32, SEA_LEVEL } from './world';
import type { RockLayer, Terrain, TileOverride } from './world';
import type { PlantState, SoilState } from './sim';
import { volcanoes, eruptionOnDay } from './plates';
import type { Volcano } from './plates';
import { asteroidOnDay } from './deeptime';
import type { AsteroidSpec } from './deeptime';

export type DisasterKind =
  | 'storm'
  | 'tornado'
  | 'eruption'
  | 'tsunami'
  | 'fire'
  | 'mudslide'
  | 'quake'
  | 'asteroid';

export interface StormCell {
  /** Day the storm starts. */
  startDay: number;
  /** Days it lasts (1–2). */
  duration: number;
  /** Centre at the start day, tiles. */
  cx: number;
  cy: number;
  /** Radius, tiles. */
  r: number;
  /** Drift direction, radians (0 = east). */
  dir: number;
  /** Drift speed, tiles per day. */
  speed: number;
}

export interface TornadoSpec {
  day: number;
  /** Spawn minute of the day (0–1439). */
  spawnMinute: number;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  /** Path length, tiles. */
  length: number;
}

export interface QuakeSpec {
  day: number;
  x: number;
  y: number;
  /** 4–7. */
  magnitude: number;
}

export interface DisasterLogEntry {
  day: number;
  kind: DisasterKind;
  text: string;
  x: number;
  y: number;
}

/** What the disaster engine needs from the world. All reads
 * and writes go through this — disasters.ts never touches
 * World, Sim or People directly, so it stays testable in
 * Node with a stub env. */
export interface DisasterEnv {
  seed: number;
  elevation(x: number, y: number): number;
  isWater(x: number, y: number): boolean;
  temperature(x: number, y: number): number;
  plantAt(x: number, y: number): PlantState | null;
  killPlant(x: number, y: number): boolean;
  soilAt(x: number, y: number): SoilState;
  adjustSoil(x: number, y: number, dMoisture: number, dFertility: number): void;
  setTerrain(x: number, y: number, patch: TileOverride): void;
  clearTerrain(x: number, y: number): void;
  lavaAt(x: number, y: number): number;
  removeHutAt(x: number, y: number): boolean;
  huts(): Array<{ x: number; y: number }>;
  onEvent(kind: DisasterKind, text: string, x: number, y: number): void;
  invalidateGround(x: number, y: number): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

const keyOf = (x: number, y: number): string => `${x},${y}`;

// — Pure schedule: same seed + same day = same events. —

/** The storm that starts on a day, or null (~1 storm per 11
 * days). Centre, size, drift and duration all come from the
 * day's hash, so a storm is the same storm on every replay. */
export function stormStarting(seed: number, day: number): StormCell | null {
  if (hash2(day, 5, seed ^ 0x5709) >= 0.09) return null;
  const rng = mulberry32((seed ^ Math.imul(day + 1, 974634211) ^ 0x5709) | 0);
  return {
    startDay: day,
    duration: rng() < 0.5 ? 1 : 2,
    cx: Math.floor((rng() * 2 - 1) * 480),
    cy: Math.floor((rng() * 2 - 1) * 480),
    r: 16 + Math.floor(rng() * 15),
    dir: rng() * Math.PI * 2,
    speed: 6 + rng() * 6,
  };
}

/** Storms active on a day (a storm lasts 1–2 days, so check
 * today and yesterday's starts), with the centre drifted to
 * where it is today. */
export function stormsOnDay(seed: number, day: number): StormCell[] {
  const out: StormCell[] = [];
  for (const start of [day - 1, day]) {
    if (start < 1) continue;
    const s = stormStarting(seed, start);
    if (!s || day >= s.startDay + s.duration) continue;
    const drift = s.speed * (day - s.startDay);
    out.push({
      ...s,
      cx: Math.round(s.cx + Math.cos(s.dir) * drift),
      cy: Math.round(s.cy + Math.sin(s.dir) * drift),
    });
  }
  return out;
}

/** A tornado spawns inside a storm (~30% of storm days). */
export function tornadoOnDay(seed: number, day: number): TornadoSpec | null {
  const storms = stormsOnDay(seed, day);
  if (storms.length === 0) return null;
  if (hash2(day, 11, seed ^ 0x709) >= 0.3) return null;
  const s = storms[0];
  const rng = mulberry32((seed ^ Math.imul(day + 1, 974634211) ^ 0x709) | 0);
  const dir = s.dir + (rng() - 0.5) * 0.8;
  return {
    day,
    spawnMinute: Math.floor(rng() * 1200),
    x: Math.round(s.cx + (rng() * 2 - 1) * s.r * 0.5),
    y: Math.round(s.cy + (rng() * 2 - 1) * s.r * 0.5),
    dirX: Math.cos(dir),
    dirY: Math.sin(dir),
    length: 10 + Math.floor(rng() * 9),
  };
}

/** An earthquake (~1 per 50 days) at a hash-picked point. */
export function quakeOnDay(seed: number, day: number): QuakeSpec | null {
  if (hash2(day, 13, seed ^ 0x9a9) >= 0.02) return null;
  const rng = mulberry32((seed ^ Math.imul(day + 1, 974634211) ^ 0x9a9) | 0);
  return {
    day,
    x: Math.floor((rng() * 2 - 1) * 480),
    y: Math.floor((rng() * 2 - 1) * 480),
    magnitude: 4 + rng() * 3,
  };
}

/** Lightning on a storm day (~half of them): a strike
 * somewhere inside the storm cell. */
export function lightningOnDay(seed: number, day: number): boolean {
  return stormsOnDay(seed, day).length > 0 && hash2(day, 17, seed ^ 0xf19) < 0.5;
}

/** The deterministic daily wind direction the disasters use
 * for fire spread and ash fall (a hash of the day, not the
 * live animation-clock wind — the live wind is a function of
 * real seconds, so it can never be part of a replayable
 * schedule). */
export function disasterWindDir(seed: number, day: number): number {
  return hash2(day, 23, seed ^ 0xd1d) * Math.PI * 2;
}

/** Volcanoes erupting on a day (each on its own long cycle). */
export function eruptionsOnDay(seed: number, day: number): Volcano[] {
  return volcanoes(seed).filter((v) => eruptionOnDay(day, v));
}

/** The full schedule for a day — what the seed test compares
 * across same-seed runs (and across seeds for difference).
 * Asteroids are on the schedule too: rare, so most days
 * read null, and the rare strike day is identical on every
 * replay. */
export function scheduleForDay(seed: number, day: number): {
  storms: StormCell[];
  tornado: TornadoSpec | null;
  quake: QuakeSpec | null;
  lightning: boolean;
  eruptions: Array<{ x: number; y: number; name: string }>;
  asteroid: AsteroidSpec | null;
} {
  return {
    storms: stormsOnDay(seed, day),
    tornado: tornadoOnDay(seed, day),
    quake: quakeOnDay(seed, day),
    lightning: lightningOnDay(seed, day),
    eruptions: eruptionsOnDay(seed, day).map((v) => ({ x: v.x, y: v.y, name: v.name })),
    asteroid: asteroidOnDay(seed, day),
  };
}

const FIRE_SPREAD_BASE = 0.22;
const LAVA_COOL_PER_DAY = 0.25;
const FLOOD_DAYS = 2;
const CHAR_DAYS = 10;

export class Disasters {
  readonly seed: number;
  private env: DisasterEnv;
  /** Last day processed (0 = nothing yet). */
  private lastDay = 0;
  /** Current day (set by update / force calls). */
  day = 1;
  readonly log: DisasterLogEntry[] = [];
  private burning = new Map<string, { x: number; y: number; ignitedDay: number }>();
  private lava = new Map<string, { x: number; y: number; heat: number }>();
  private floods = new Map<string, { x: number; y: number; untilDay: number }>();
  private chars = new Map<string, { x: number; y: number; untilDay: number }>();
  private eruptions = new Map<string, { x: number; y: number; untilDay: number }>();
  /** Asteroid strikes applied (day, place, crater size) —
   * the Timeline panel and the probe read the real history. */
  private asteroidImpacts: Array<{ day: number; x: number; y: number; radius: number }> = [];
  private shake: { day: number; untilMinute: number } | null = null;
  private tornadoes: TornadoSpec[] = [];

  /** Storm cells forced in by a hook (probe/debug): the schedule
   * only knows the seeded storms, so forced ones are tracked
   * here or the rain would wet the soil but never render. */
  private forcedStorms: StormCell[] = [];

  constructor(seed: number, env: DisasterEnv) {
    this.seed = seed;
    this.env = env;
  }

  /** Process every day from lastDay+1 to `day`, in order.
   * Called every frame in normal play (cheap when the day
   * has not changed) and from advanceDays/setDay in tests.
   * In ?testmode=1 main.ts never calls it — events stay
   * paused unless forced. */
  update(day: number, _minutes: number): void {
    this.day = Math.max(1, Math.floor(day));
    if (this.lastDay >= this.day) return;
    for (let d = this.lastDay + 1; d <= this.day; d++) this.processDay(d);
    this.lastDay = this.day;
  }

  private processDay(d: number): void {
    // Forced storms only live for their own day.
    this.forcedStorms = this.forcedStorms.filter((c) => d < c.startDay + c.duration);
    // Storms first: they wet the ground a mudslide or a
    // lightning fire then reads.
    const storms = stormsOnDay(this.seed, d);
    for (const s of storms) {
      if (d === s.startDay) this.logEvent('storm', `A storm gathers over the land`, s.cx, s.cy);
      this.applyStorm(d, s);
    }
    const tor = tornadoOnDay(this.seed, d);
    if (tor) {
      this.tornadoes.push(tor);
      this.applyTornado(d, tor);
    }
    for (const v of eruptionsOnDay(this.seed, d)) this.applyEruption(d, v);
    const ast = asteroidOnDay(this.seed, d);
    if (ast) this.applyImpact(d, ast);
    const q = quakeOnDay(this.seed, d);
    if (q) this.applyQuake(d, q);
    if (storms.length > 0 && lightningOnDay(this.seed, d)) this.applyLightning(d, storms[0]);
    // Daily maintenance: fire spreads and burns out, lava
    // cools, floods recede, char heals.
    this.spreadFire(d);
    this.coolLava(d);
    this.expireFloods(d);
    this.expireChars(d);
    // Old tornadoes fall out of the visual list.
    this.tornadoes = this.tornadoes.filter((t) => d - t.day <= 1);
  }

  private logEvent(kind: DisasterKind, text: string, x: number, y: number): void {
    const entry: DisasterLogEntry = { day: this.day, kind, text, x, y };
    this.log.push(entry);
    if (this.log.length > 200) this.log.shift();
    this.env.onEvent(kind, text, x, y);
  }

  // — Storms and rain —

  /** Wet the ground under a storm cell (falloff to the edge),
   * and let a heavy core trigger a mudslide on a steep,
   * saturated slope. */
  private applyStorm(d: number, cell: StormCell): void {
    const { env } = this;
    for (let y = cell.cy - cell.r; y <= cell.cy + cell.r; y++) {
      for (let x = cell.cx - cell.r; x <= cell.cx + cell.r; x++) {
        const dist = Math.hypot(x - cell.cx, y - cell.cy);
        if (dist > cell.r) continue;
        if (env.isWater(x, y)) continue;
        const falloff = 1 - dist / cell.r;
        env.adjustSoil(x, y, 0.35 * falloff, 0);
      }
    }
    // Mudslide: sample the heavy core for a steep slope whose
    // soil is now saturated.
    const rng = mulberry32((this.seed ^ Math.imul(d + 1, 974634211) ^ 0x9d) | 0);
    for (let tries = 0; tries < 40; tries++) {
      const x = Math.round(cell.cx + (rng() * 2 - 1) * cell.r * 0.6);
      const y = Math.round(cell.cy + (rng() * 2 - 1) * cell.r * 0.6);
      if (env.isWater(x, y)) continue;
      if (env.soilAt(x, y).moisture < 0.75) continue;
      if (!this.isSteep(x, y)) continue;
      if (rng() < 0.5) {
        this.applyMudslide(d, x, y);
        break;
      }
    }
  }

  /** Steep enough to slide: drops > 0.06 to a neighbour. */
  private isSteep(x: number, y: number): boolean {
    const here = this.env.elevation(x, y);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (here - this.env.elevation(x + dx, y + dy) > 0.06) return true;
      }
    }
    return false;
  }

  /** Downhill direction from a tile (steepest descent). */
  private downhill(x: number, y: number): { dx: number; dy: number } {
    const here = this.env.elevation(x, y);
    let best = { dx: 0, dy: 1 };
    let bestE = here;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const e = this.env.elevation(x + dx, y + dy);
        if (e < bestE - 1e-9) {
          bestE = e;
          best = { dx, dy };
        }
      }
    }
    return best;
  }

  // — Tornadoes —

  /** Tear a path: uproot plants, flatten the ground to dirt,
   * tear down any hut in the way. */
  private applyTornado(d: number, tor: TornadoSpec): void {
    const { env } = this;
    let uprooted = 0;
    let huts = 0;
    let x = tor.x;
    let y = tor.y;
    for (let i = 0; i < tor.length; i++) {
      const tx = Math.round(x);
      const ty = Math.round(y);
      if (!env.isWater(tx, ty)) {
        if (env.killPlant(tx, ty)) uprooted++;
        if (env.removeHutAt(tx, ty)) huts++;
        env.setTerrain(tx, ty, { terrain: 'dirt' });
        env.invalidateGround(tx, ty);
      }
      x += tor.dirX;
      y += tor.dirY;
    }
    this.logEvent(
      'tornado',
      `A tornado tears across the land, uprooting ${uprooted} trees${huts > 0 ? ` and destroying ${huts} hut${huts > 1 ? 's' : ''}` : ''}`,
      tor.x,
      tor.y,
    );
  }

  // — Volcanoes —

  /** An eruption: lava walks downhill from the cone (killing
   * everything in its path), ash falls downwind and feeds the
   * soil, and nearby dry plants catch fire. */
  private applyEruption(d: number, v: Volcano): void {
    const { env, seed } = this;
    const rng = mulberry32((seed ^ Math.imul(d + 1, 974634211) ^ 0xe9) | 0);
    let flowTiles = 0;
    let x = v.x;
    let y = v.y;
    for (let i = 0; i < 24; i++) {
      const tx = Math.round(x);
      const ty = Math.round(y);
      if (env.elevation(tx, ty) < SEA_LEVEL) break; // into the sea
      this.setLava(tx, ty, 1);
      if (env.killPlant(tx, ty)) flowTiles++;
      flowTiles++;
      // The flow widens: side tiles catch with a coin flip.
      const dir = this.downhill(tx, ty);
      for (const [sx, sy] of [[-dir.dy, dir.dx], [dir.dy, -dir.dx]] as const) {
        if (rng() < 0.4) {
          const nx = tx + sx;
          const ny = ty + sy;
          if (env.elevation(nx, ny) >= SEA_LEVEL) {
            this.setLava(nx, ny, 1);
            env.killPlant(nx, ny);
          }
        }
      }
      const next = this.downhill(tx, ty);
      if (next.dx === 0 && next.dy === 0) break;
      x = tx + next.dx;
      y = ty + next.dy;
    }
    // Ash falls downwind: a long ellipse from the cone, rich
    // soil where it lands.
    const wdir = disasterWindDir(seed, d);
    const wx = Math.cos(wdir);
    const wy = Math.sin(wdir);
    let ashTiles = 0;
    for (let ay = -22; ay <= 22; ay++) {
      for (let ax = -22; ax <= 22; ax++) {
        // Ellipse, long axis downwind.
        const along = ax * wx + ay * wy;
        const across = -ax * wy + ay * wx;
        if (along < -4 || along > 22) continue;
        if ((along * along) / (22 * 22) + (across * across) / (10 * 10) > 1) continue;
        const tx = v.x + ax;
        const ty = v.y + ay;
        if (env.isWater(tx, ty)) continue;
        env.adjustSoil(tx, ty, 0.05, 0.25);
        ashTiles++;
        // Dry plants downwind of the flow catch fire.
        const p = env.plantAt(tx, ty);
        if (p && (p.stage === 'mature' || p.stage === 'growing') && env.soilAt(tx, ty).moisture < 0.4 && rng() < 0.06) {
          this.ignite(d, tx, ty, false);
        }
      }
    }
    this.eruptions.set(keyOf(v.x, v.y), { x: v.x, y: v.y, untilDay: d + 3 });
    this.logEvent('eruption', `${v.name} erupts — lava flows ${flowTiles} tiles and ash feeds ${ashTiles} tiles downwind`, v.x, v.y);
  }

  private setLava(x: number, y: number, heat: number): void {
    this.env.setTerrain(x, y, { terrain: 'rock', lava: heat });
    this.env.invalidateGround(x, y);
    this.lava.set(keyOf(x, y), { x, y, heat });
  }

  /** Lava cools a little every day; cold lava is basalt rock. */
  private coolLava(d: number): void {
    for (const [k, tile] of [...this.lava.entries()]) {
      const heat = tile.heat - LAVA_COOL_PER_DAY;
      if (heat <= 0) {
        this.env.setTerrain(tile.x, tile.y, { terrain: 'rock', rockLayer: 'basalt', lava: 0 });
        this.env.invalidateGround(tile.x, tile.y);
        this.lava.delete(k);
      } else {
        tile.heat = heat;
        this.env.setTerrain(tile.x, tile.y, { lava: heat });
        this.env.invalidateGround(tile.x, tile.y);
      }
    }
  }

  // — Earthquakes and tsunamis —

  /** An asteroid strike (Specieon): a crater bowl sunk
   * into the land, plants destroyed at the impact, fires
   * at the rim, and an ash blanket that feeds the soil
   * for two radii out. The crater is a permanent scar
   * (elevationDelta + rock floor) — the land remembers
   * the strike — and the impact winter that follows dims
   * plant growth for 180 days (see impactDim). */
  private applyImpact(d: number, a: AsteroidSpec): void {
    const { env } = this;
    const r = a.radius;
    let killed = 0;
    let craterTiles = 0;
    for (let dy = -r * 2; dy <= r * 2; dy++) {
      for (let dx = -r * 2; dx <= r * 2; dx++) {
        const dist = Math.hypot(dx, dy);
        const tx = a.x + dx;
        const ty = a.y + dy;
        if (env.isWater(tx, ty)) continue;
        if (dist <= r) {
          const depth = -0.12 * (1 - dist / (r + 1));
          const patch: TileOverride =
            dist <= r * 0.5 ? { terrain: 'rock', elevationDelta: depth } : { elevationDelta: depth };
          env.setTerrain(tx, ty, patch);
          if (env.killPlant(tx, ty)) killed++;
          craterTiles++;
          if (dist > r * 0.5) this.ignite(d, tx, ty, false);
          env.invalidateGround(tx, ty);
        } else if (dist <= r * 2) {
          env.adjustSoil(tx, ty, 0.05, 0.2);
          env.invalidateGround(tx, ty);
        }
      }
    }
    this.asteroidImpacts.push({ day: d, x: a.x, y: a.y, radius: r });
    this.logEvent(
      'asteroid',
      `An asteroid strikes the land — a crater ${r * 2} tiles wide, ${killed} plants destroyed, ash feeding the ground for seasons`,
      a.x,
      a.y,
    );
  }

  /** Every asteroid strike applied so far, in order. */
  impacts(): Array<{ day: number; x: number; y: number; radius: number }> {
    return this.asteroidImpacts.map((i) => ({ ...i }));
  }

  /** Force an asteroid strike at a point (probe/debug):
   * the same impact the schedule would apply, on demand. */
  forceAsteroid(x: number, y: number): AsteroidSpec {
    const spec: AsteroidSpec = { day: this.day, x, y, radius: 8 };
    this.applyImpact(this.day, spec);
    return spec;
  }

  private applyQuake(d: number, q: QuakeSpec): void {
    // The ground shakes for the first six game-hours of the day.
    this.shake = { day: d, untilMinute: 360 };
    const offshore = this.env.elevation(q.x, q.y) < SEA_LEVEL;
    if (offshore) {
      // Find the nearest coast and send a wave at it.
      const coast = this.nearestLand(q.x, q.y, 40);
      if (coast) {
        this.logEvent('quake', `An earthquake shakes the sea — a tsunami races for the coast`, q.x, q.y);
        this.applyTsunami(d, coast.x, coast.y);
        return;
      }
    }
    // On land: shake loose any steep, wet slope nearby.
    const rng = mulberry32((this.seed ^ Math.imul(d + 1, 974634211) ^ 0x9a) | 0);
    for (let tries = 0; tries < 30; tries++) {
      const x = q.x + Math.floor((rng() * 2 - 1) * 20);
      const y = q.y + Math.floor((rng() * 2 - 1) * 20);
      if (this.env.isWater(x, y)) continue;
      if (this.env.soilAt(x, y).moisture < 0.7) continue;
      if (!this.isSteep(x, y)) continue;
      this.applyMudslide(d, x, y);
      break;
    }
    this.logEvent('quake', `An earthquake shakes the land (magnitude ${q.magnitude.toFixed(1)})`, q.x, q.y);
  }

  /** Nearest land tile within range, or null. */
  private nearestLand(x: number, y: number, range: number): { x: number; y: number } | null {
    for (let r = 1; r <= range; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!this.env.isWater(x + dx, y + dy)) return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  /** A wave floods low coastal tiles for two days, drowning
   * plants; when it recedes it leaves sand and silt. */
  private applyTsunami(d: number, coastX: number, coastY: number): void {
    const { env } = this;
    let flooded = 0;
    let drowned = 0;
    for (let y = coastY - 12; y <= coastY + 12; y++) {
      for (let x = coastX - 12; x <= coastX + 12; x++) {
        if (Math.hypot(x - coastX, y - coastY) > 12) continue;
        if (env.isWater(x, y)) continue;
        if (env.elevation(x, y) >= SEA_LEVEL + 0.06) continue;
        env.setTerrain(x, y, { terrain: 'shallow' });
        env.invalidateGround(x, y);
        if (env.killPlant(x, y)) drowned++;
        this.floods.set(keyOf(x, y), { x, y, untilDay: d + FLOOD_DAYS });
        flooded++;
      }
    }
    this.logEvent('tsunami', `A tsunami floods ${flooded} coastal tiles, drowning ${drowned} plants`, coastX, coastY);
  }

  private expireFloods(d: number): void {
    for (const [k, f] of [...this.floods.entries()]) {
      if (d <= f.untilDay) continue;
      // Half the flooded tiles keep a sand/silt scar.
      if (hash2(f.x, f.y, this.seed ^ 0x71d) < 0.5) {
        this.env.setTerrain(f.x, f.y, { terrain: 'sand' });
        this.env.adjustSoil(f.x, f.y, 0.1, 0.2);
      } else {
        this.env.clearTerrain(f.x, f.y);
      }
      this.env.invalidateGround(f.x, f.y);
      this.floods.delete(k);
    }
  }

  // — Fire —

  /** Lightning finds a dry mature plant inside the storm. */
  private applyLightning(d: number, cell: StormCell): void {
    const rng = mulberry32((this.seed ^ Math.imul(d + 1, 974634211) ^ 0xf19) | 0);
    for (let tries = 0; tries < 60; tries++) {
      const x = Math.round(cell.cx + (rng() * 2 - 1) * cell.r * 0.7);
      const y = Math.round(cell.cy + (rng() * 2 - 1) * cell.r * 0.7);
      if (this.env.isWater(x, y)) continue;
      const p = this.env.plantAt(x, y);
      if (!p || (p.stage !== 'mature' && p.stage !== 'growing')) continue;
      if (this.env.soilAt(x, y).moisture >= 0.45) continue;
      this.ignite(d, x, y, true);
      return;
    }
  }

  /** Set a tile burning (if it holds a plant worth burning). */
  private ignite(d: number, x: number, y: number, logIt: boolean): boolean {
    const k = keyOf(x, y);
    if (this.burning.has(k)) return false;
    const p = this.env.plantAt(x, y);
    if (!p || p.stage === 'dead') return false;
    this.burning.set(k, { x, y, ignitedDay: d });
    if (logIt) this.logEvent('fire', `Lightning strikes — a forest fire starts`, x, y);
    return true;
  }

  /** Fire spreads to dry neighbours (biased downwind) and
   * burns out after two days, leaving ash-rich charred ground
   * that heals over ten days. */
  private spreadFire(d: number): void {
    const wdir = disasterWindDir(this.seed, d);
    const wx = Math.cos(wdir);
    const wy = Math.sin(wdir);
    const ignite: Array<[number, number]> = [];
    for (const [k, b] of [...this.burning.entries()]) {
      if (d - b.ignitedDay >= 2) {
        // Burned out: the plant is char, the ash feeds the soil.
        this.env.killPlant(b.x, b.y);
        this.env.adjustSoil(b.x, b.y, 0, 0.15);
        this.env.setTerrain(b.x, b.y, { terrain: 'dirt' });
        this.env.invalidateGround(b.x, b.y);
        this.chars.set(k, { x: b.x, y: b.y, untilDay: d + CHAR_DAYS });
        this.burning.delete(k);
        continue;
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = b.x + dx;
          const ny = b.y + dy;
          if (this.burning.has(keyOf(nx, ny))) continue;
          const p = this.env.plantAt(nx, ny);
          if (!p || (p.stage !== 'mature' && p.stage !== 'growing')) continue;
          if (this.env.soilAt(nx, ny).moisture >= 0.5) continue;
          const downwind = dx * wx + dy * wy;
          let prob = FIRE_SPREAD_BASE + (downwind > 0.5 ? 0.2 : downwind < -0.5 ? -0.1 : 0);
          prob = clamp01(prob);
          if (hash2(d, nx * 31 + ny, this.seed ^ 0xf1e) < prob) ignite.push([nx, ny]);
        }
      }
    }
    for (const [x, y] of ignite) this.ignite(d, x, y, false);
  }

  private expireChars(d: number): void {
    for (const [k, c] of [...this.chars.entries()]) {
      if (d <= c.untilDay) continue;
      this.env.clearTerrain(c.x, c.y);
      this.env.invalidateGround(c.x, c.y);
      this.chars.delete(k);
    }
  }

  // — Mudslides —

  /** Soil and plants slide downhill: the slope is stripped to
   * rock, the foot of the slope is buried in rich soil. */
  private applyMudslide(d: number, x: number, y: number): void {
    const { env } = this;
    const { dx, dy } = this.downhill(x, y);
    let stripped = 0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const sx = x + ox;
        const sy = y + oy;
        if (env.isWater(sx, sy)) continue;
        env.killPlant(sx, sy);
        env.setTerrain(sx, sy, { terrain: 'rock', elevationDelta: -0.02 });
        env.adjustSoil(sx, sy, -0.3, -0.4);
        env.invalidateGround(sx, sy);
        stripped++;
      }
    }
    const bx = x + dx * 3;
    const by = y + dy * 3;
    let buried = 0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const tx = bx + ox;
        const ty = by + oy;
        if (env.isWater(tx, ty)) continue;
        if (env.killPlant(tx, ty)) buried++;
        env.setTerrain(tx, ty, { elevationDelta: 0.02 });
        env.adjustSoil(tx, ty, 0.2, 0.3);
        env.invalidateGround(tx, ty);
      }
    }
    this.logEvent('mudslide', `A mudslide strips ${stripped} tiles of soil and buries ${buried} plants below`, x, y);
  }

  // — Forced events (probe hooks; also how the player-facing
  // debug triggers work). Each applies immediately, today. —

  forceRain(x: number, y: number): StormCell {
    const d = this.day;
    const cell: StormCell = {
      startDay: d,
      duration: 1,
      cx: x,
      cy: y,
      r: 20,
      dir: disasterWindDir(this.seed, d),
      speed: 0,
    };
    this.applyStorm(d, cell);
    this.forcedStorms.push(cell);
    this.logEvent('storm', `Rain falls hard`, x, y);
    return cell;
  }

  /** A funnel struck at (x, y) right now: it lives for six
   * game-hours from the minute it is struck, so the caller
   * passes the current game minute (noon by default would
   * otherwise be past a midnight spawn and the funnel would
   * never be seen). */
  forceTornado(x: number, y: number, minutes = 0): TornadoSpec {
    const d = this.day;
    const dir = disasterWindDir(this.seed, d);
    const tor: TornadoSpec = {
      day: d,
      spawnMinute: minutes,
      x,
      y,
      dirX: Math.cos(dir),
      dirY: Math.sin(dir),
      length: 14,
    };
    this.tornadoes.push(tor);
    this.applyTornado(d, tor);
    return tor;
  }

  forceEruption(x: number, y: number): Volcano {
    const d = this.day;
    let best: Volcano | null = null;
    let bestD = Infinity;
    for (const v of volcanoes(this.seed)) {
      const dist = (v.x - x) * (v.x - x) + (v.y - y) * (v.y - y);
      if (dist < bestD) {
        bestD = dist;
        best = v;
      }
    }
    // No volcano near the point: the point itself is the vent.
    const v: Volcano = best && bestD < 100 * 100 ? best : { x, y, name: 'Unnamed vent', periodDays: 365, phaseDays: 0, hotspot: true };
    this.applyEruption(d, v);
    return v;
  }

  forceTsunami(x: number, y: number): { x: number; y: number } | null {
    const d = this.day;
    // Find low land near the point (or the point itself).
    let coast: { x: number; y: number } | null = null;
    for (let r = 0; r <= 20 && !coast; r++) {
      for (let dy = -r; dy <= r && !coast; dy++) {
        for (let dx = -r; dx <= r && !coast; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = x + dx;
          const ty = y + dy;
          if (this.env.isWater(tx, ty)) continue;
          if (this.env.elevation(tx, ty) < SEA_LEVEL + 0.06) coast = { x: tx, y: ty };
        }
      }
    }
    if (!coast) return null;
    this.applyTsunami(d, coast.x, coast.y);
    return coast;
  }

  forceFire(x: number, y: number): { x: number; y: number } | null {
    const d = this.day;
    // Find the nearest burnable plant to the point.
    for (let r = 0; r <= 12; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = x + dx;
          const ty = y + dy;
          const p = this.env.plantAt(tx, ty);
          if (!p || p.stage === 'dead') continue;
          if (this.ignite(d, tx, ty, true)) return { x: tx, y: ty };
        }
      }
    }
    return null;
  }

  forceMudslide(x: number, y: number): { x: number; y: number } | null {
    const d = this.day;
    // Find the steepest tile near the point.
    let best: { x: number; y: number; drop: number } | null = null;
    for (let ty = y - 10; ty <= y + 10; ty++) {
      for (let tx = x - 10; tx <= x + 10; tx++) {
        if (this.env.isWater(tx, ty)) continue;
        const here = this.env.elevation(tx, ty);
        let drop = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            drop = Math.max(drop, here - this.env.elevation(tx + dx, ty + dy));
          }
        }
        if (!best || drop > best.drop) best = { x: tx, y: ty, drop };
      }
    }
    if (!best || best.drop < 0.02) return null;
    this.applyMudslide(d, best.x, best.y);
    return { x: best.x, y: best.y };
  }

  forceQuake(x: number, y: number): QuakeSpec {
    const d = this.day;
    const q: QuakeSpec = { day: d, x, y, magnitude: 6 };
    this.applyQuake(d, q);
    return q;
  }

  // — Visual state (main.ts reads these every frame). —

  /** Storm cells over the world today. */
  stormsToday(day: number): StormCell[] {
    const forced = this.forcedStorms.filter((c) => day >= c.startDay && day < c.startDay + c.duration);
    return [...stormsOnDay(this.seed, day), ...forced];
  }

  /** Tornadoes alive right now (spawned today, within their
   * six game-hour life), with the funnel's current position. */
  tornadoesNow(day: number, minutes: number): Array<{ x: number; y: number; dirX: number; dirY: number; length: number }> {
    const out: Array<{ x: number; y: number; dirX: number; dirY: number; length: number }> = [];
    for (const t of this.tornadoes) {
      if (t.day !== day) continue;
      const elapsed = minutes - t.spawnMinute;
      if (elapsed < 0 || elapsed > 360) continue;
      const travelled = (elapsed / 60) * 12; // 12 tiles/hour
      out.push({
        x: t.x + t.dirX * travelled,
        y: t.y + t.dirY * travelled,
        dirX: t.dirX,
        dirY: t.dirY,
        length: t.length,
      });
    }
    return out;
  }

  /** Burning tiles in a rect. */
  burningIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const b of this.burning.values()) {
      if (b.x >= x0 && b.x <= x1 && b.y >= y0 && b.y <= y1) out.push({ x: b.x, y: b.y });
    }
    return out;
  }

  /** Live lava tiles in a rect (with heat). */
  lavaIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number; heat: number }> {
    const out: Array<{ x: number; y: number; heat: number }> = [];
    for (const l of this.lava.values()) {
      if (l.x >= x0 && l.x <= x1 && l.y >= y0 && l.y <= y1) out.push({ x: l.x, y: l.y, heat: l.heat });
    }
    return out;
  }

  /** Volcanoes smoking right now. */
  eruptionsNow(day: number): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const e of this.eruptions.values()) {
      if (day <= e.untilDay) out.push({ x: e.x, y: e.y });
    }
    return out;
  }

  /** 0..1 camera shake right now (a quake's first six hours). */
  shakeAmp(day: number, minutes: number): number {
    if (!this.shake || this.shake.day !== day) return 0;
    if (minutes >= this.shake.untilMinute) return 0;
    return 0.5 + 0.5 * (1 - minutes / this.shake.untilMinute);
  }

  /** Flooded tiles in a rect. */
  floodsIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const f of this.floods.values()) {
      if (f.x >= x0 && f.x <= x1 && f.y >= y0 && f.y <= y1) out.push({ x: f.x, y: f.y });
    }
    return out;
  }

  /** Summary for the hook + the probe: counts and the log. */
  summary(): {
    day: number;
    lastDay: number;
    burning: number;
    lava: number;
    floods: number;
    storms: number;
    log: DisasterLogEntry[];
    counts: Record<DisasterKind, number>;
  } {
    const counts: Record<DisasterKind, number> = {
      storm: 0,
      tornado: 0,
      eruption: 0,
      tsunami: 0,
      fire: 0,
      mudslide: 0,
      quake: 0,
      asteroid: 0,
    };
    for (const e of this.log) counts[e.kind]++;
    return {
      day: this.day,
      lastDay: this.lastDay,
      burning: this.burning.size,
      lava: this.lava.size,
      floods: this.floods.size,
      storms: this.stormsToday(this.day).length,
      log: [...this.log].slice(-20),
      counts,
    };
  }
}
