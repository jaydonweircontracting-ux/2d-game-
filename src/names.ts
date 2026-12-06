// names.ts — emergent place-names for The Long Run.
//
// Places start UNNAMED. No continent, area, chunk or
// settlement has a name at world start — names only come
// into existence when PEOPLE create them, through a naming
// event: founders naming their settlement (and the land
// around it), or a traveller first naming a place they
// reach. The syllable vocabulary below is the linguistic
// material people draw from, but a name is never assigned
// by worldgen alone.
//
// A name is deterministic per seed + sim history: the name
// string derives from (seed, place, day, first namer), so
// the same seed + the same ticks = the same names. Names
// spread like knowledge: the namers know a name first, and
// it spreads person to person (gossip, visits, teaching)
// until more than one person knows it — only then does it
// show on the map, the globe or the ground. A lone
// explorer's name stays theirs until they tell someone.
// Names are never un-named: once known, a name stays.
//
// How a place is found (geography, unchanged):
// - Continents: a coarse flood fill over the elevation field
//   (land = above sea level) on a grid around the start
//   centre. One connected landmass = one continent.
// - Areas: each continent is split by a seeded Voronoi —
//   farthest-point region seeds, every sample assigned to its
//   nearest seed — so area borders are organic, not squares.
// - Chunks: a pure hash of (seed, chunk x, chunk y). A chunk
//   never shares its name with a neighbour: its candidate
//   names are checked against every neighbour's whole
//   candidate list (and against its area's name), with a
//   directional suffix as a deterministic last resort — so
//   two adjacent chunks can never end up with the same name.
//
// The grid is built lazily on first query (a one-time cost),
// so boot stays fast; chunk names need no grid at all except
// the area-collision check.
import { SEA_LEVEL, CHUNK_TILES, elevationAt, mulberry32 } from './world';

const STRIDE = 8; // coarse-grid sample spacing, tiles
const HALF = 1024; // region half-size around the start centre, tiles
const GRID = (HALF * 2) / STRIDE; // 256 samples per side

const FIRST = [
  'Ael', 'Ash', 'Bel', 'Bran', 'Cael', 'Cor', 'Dal', 'Eld', 'Fal', 'Gal',
  'Hal', 'Ith', 'Kel', 'Lor', 'Mor', 'Nor', 'Ost', 'Per', 'Quel', 'Rav',
  'Sel', 'Thor', 'Ul', 'Val', 'Wyn', 'Yar', 'Zel', 'Bram', 'Dun', 'Fen',
  'Grim', 'Hald', 'Ivar', 'Jor', 'Keld', 'Lind', 'Mirk', 'Nym', 'Rhon',
  'Skar', 'Tarn', 'Ulf', 'Vig', 'Wald', 'Yew', 'Beryl', 'Cind', 'Dain',
  'Em', 'Fjor', 'Garr', 'Hesk', 'Ild', 'Jarn', 'Keth', 'Lorn', 'Maer',
  'Nyx', 'Orin', 'Pell', 'Quill', 'Rhos', 'Sarn', 'Tal', 'Uther', 'Vael',
  'Wren', 'Xan', 'Ysol', 'Zeph',
];
const MID = [
  'a', 'e', 'i', 'o', 'u', 'an', 'en', 'in', 'on', 'un', 'ar', 'er',
  'ir', 'or', 'ur', 'el', 'il', 'ol', 'al', 'ath', 'eth', 'ith', 'oth',
  'and', 'end', 'ond', 'ash', 'ish', 'ust', 'ae', 'ia', 'eo',
];
const END = [
  'dor', 'ford', 'dale', 'shire', 'wood', 'haven', 'mouth', 'wick', 'land',
  'ia', 'or', 'heim', 'gard', 'holm', 'fell', 'mere', 'brook', 'field',
  'stone', 'bridge', 'watch', 'rest', 'fall', 'mark', 'burg', 'ton',
  'stead', 'garth', 'ness', 'bury',
];
const DIRS = ['North', 'South', 'East', 'West', 'Upper', 'Lower'];

function rngFor(seed: number, a: number, b: number, salt = 0): () => number {
  const h = (seed ^ Math.imul(a + 1000, 374761393) ^ Math.imul(b + 1000, 668265263) ^ Math.imul(salt + 1, 974634211)) | 0;
  return mulberry32(h);
}

function buildName(rng: () => number, long: boolean): string {
  const first = FIRST[Math.floor(rng() * FIRST.length)];
  const mid = rng() < (long ? 0.8 : 0.55) ? MID[Math.floor(rng() * MID.length)] : '';
  const mid2 = long && rng() < 0.4 ? MID[Math.floor(rng() * MID.length)] : '';
  const end = END[Math.floor(rng() * END.length)];
  return first + mid + mid2 + end;
}

interface Component {
  id: number;
  count: number; // land samples
  cx: number; // centroid, tiles
  cy: number;
  seeds: Array<{ x: number; y: number }>; // area seeds, tiles
}

export type PlaceKind = 'continent' | 'area' | 'chunk' | 'site';

/** One given name: the event that created it, who named it,
 * and who knows it now. */
export interface GivenName {
  key: string;
  kind: PlaceKind;
  name: string;
  day: number;
  namers: number[];
  knownBy: Set<number>;
}

/** A name shows on the map, globe and ground once more than
 * one person knows it — the namers, or a namer plus someone
 * they told. A lone explorer's name stays theirs until it
 * spreads. */
export const SHOWN_MIN_KNOWERS = 2;

export class Names {
  private seed: number;
  private ox: number; // region origin, tiles
  private oy: number;
  private built = false;
  private comp = new Int16Array(0);
  private area = new Int16Array(0);
  private nearest = new Int32Array(0);
  private components: Component[] = [];
  /** Names people have created, by place key. Empty at world
   * start: nothing is named until a naming event. */
  private given = new Map<string, GivenName>();

  constructor(seed: number, centreX: number, centreY: number) {
    this.seed = seed;
    this.ox = Math.floor(centreX) - HALF;
    this.oy = Math.floor(centreY) - HALF;
  }

  /** Whether the continent/area grid is built. */
  get ready(): boolean {
    return this.built;
  }

  /** Build the grid now (one-time, ~250ms) — call it after
   * boot so the first frame never pays for it. */
  warmup(): void {
    this.ensureGrid();
  }

  // — Grid: continents and areas, built once, lazily. —
  private ensureGrid(): void {
    if (this.built) return;
    this.built = true;
    const n = GRID;
    const land = new Uint8Array(n * n);
    for (let gy = 0; gy < n; gy++) {
      for (let gx = 0; gx < n; gx++) {
        land[gy * n + gx] = elevationAt(this.ox + gx * STRIDE, this.oy + gy * STRIDE, this.seed) >= SEA_LEVEL ? 1 : 0;
      }
    }
    // Flood fill, 8-connected, scan order → component ids.
    this.comp = new Int16Array(n * n).fill(-1);
    const stack: number[] = [];
    let nextId = 0;
    for (let i = 0; i < n * n; i++) {
      if (!land[i] || this.comp[i] !== -1) continue;
      const id = nextId++;
      this.comp[i] = id;
      stack.push(i);
      let count = 0;
      let sx = 0;
      let sy = 0;
      while (stack.length > 0) {
        const cur = stack.pop()!;
        count++;
        const gx = cur % n;
        const gy = Math.floor(cur / n);
        sx += gx;
        sy += gy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = gx + dx;
            const ny = gy + dy;
            if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
            const ni = ny * n + nx;
            if (land[ni] && this.comp[ni] === -1) {
              this.comp[ni] = id;
              stack.push(ni);
            }
          }
        }
      }
      this.components.push({
        id,
        count,
        cx: this.ox + (sx / count) * STRIDE,
        cy: this.oy + (sy / count) * STRIDE,
        seeds: [],
      });
    }
    // Areas: farthest-point region seeds per component, then
    // every sample assigned to its nearest seed.
    this.area = new Int16Array(n * n).fill(-1);
    for (const comp of this.components) {
      const samples: number[] = [];
      for (let i = 0; i < n * n; i++) if (this.comp[i] === comp.id) samples.push(i);
      const k = Math.max(1, Math.min(40, Math.round(comp.count / 600)));
      // First seed: nearest the centroid.
      let best = samples[0];
      let bestD = Infinity;
      for (const i of samples) {
        const gx = i % n;
        const gy = Math.floor(i / n);
        const dx = this.ox + gx * STRIDE - comp.cx;
        const dy = this.oy + gy * STRIDE - comp.cy;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      const seeds: number[] = [best];
      // Incremental farthest-point: keep each sample's
      // distance to its nearest picked seed, so each round is
      // one linear scan, not one scan per seed.
      const minD = new Float64Array(n * n).fill(Infinity);
      const seedOf = (s: number): void => {
        const sgx = s % n;
        const sgy = Math.floor(s / n);
        for (const i of samples) {
          const gx = i % n;
          const gy = Math.floor(i / n);
          const d = (gx - sgx) * (gx - sgx) + (gy - sgy) * (gy - sgy);
          if (d < minD[i]) minD[i] = d;
        }
      };
      seedOf(best);
      while (seeds.length < k) {
        let far = -1;
        let farD = -1;
        for (const i of samples) {
          if (minD[i] > farD) {
            farD = minD[i];
            far = i;
          }
        }
        if (far === -1 || farD === 0) break;
        seeds.push(far);
        seedOf(far);
      }
      // Assign each sample to its nearest seed.
      for (const i of samples) {
        const gx = i % n;
        const gy = Math.floor(i / n);
        let nearestSeed = 0;
        let nearestD = Infinity;
        for (let s = 0; s < seeds.length; s++) {
          const sgx = seeds[s] % n;
          const sgy = Math.floor(seeds[s] / n);
          const d = (gx - sgx) * (gx - sgx) + (gy - sgy) * (gy - sgy);
          if (d < nearestD) {
            nearestD = d;
            nearestSeed = s;
          }
        }
        this.area[i] = nearestSeed;
      }
      comp.seeds = seeds.map((s) => ({
        x: this.ox + (s % n) * STRIDE,
        y: this.oy + Math.floor(s / n) * STRIDE,
      }));
    }
    // Nearest land sample for every ocean sample, by a
    // multi-source BFS — so the sea also has a nearest
    // continent and area.
    this.nearest = new Int32Array(n * n).fill(-1);
    const queue: number[] = [];
    for (let i = 0; i < n * n; i++) {
      if (land[i]) {
        this.nearest[i] = i;
        queue.push(i);
      }
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      const gx = cur % n;
      const gy = Math.floor(cur / n);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const ni = ny * n + nx;
        if (this.nearest[ni] === -1) {
          this.nearest[ni] = this.nearest[cur];
          queue.push(ni);
        }
      }
    }
  }

  private sampleIndex(x: number, y: number): number {
    const n = GRID;
    const gx = Math.max(0, Math.min(n - 1, Math.floor((x - this.ox) / STRIDE)));
    const gy = Math.max(0, Math.min(n - 1, Math.floor((y - this.oy) / STRIDE)));
    return gy * n + gx;
  }

  /** The continent id under a tile (nearest land's continent
   * when the tile itself is sea). -1 only if the region has
   * no land at all. */
  continentIdAt(x: number, y: number): number {
    this.ensureGrid();
    const i = this.sampleIndex(x, y);
    const near = this.nearest[i];
    if (near === -1) return -1;
    return this.comp[near];
  }

  // — Given names: the registry. Nothing is named until a
  // naming event records it here. —

  private static continentKey(id: number): string {
    return `continent:${id}`;
  }
  private static areaKey(compId: number, regionIdx: number): string {
    return `area:${compId}:${regionIdx}`;
  }
  private static chunkKey(cx: number, cy: number): string {
    return `chunk:${cx}:${cy}`;
  }
  private static siteKey(siteIdx: number): string {
    return `site:${siteIdx}`;
  }

  /** The name a place shows as — null until it is named AND
   * known by at least SHOWN_MIN_KNOWERS people. */
  nameOf(key: string): string | null {
    const g = this.given.get(key);
    if (!g || g.knownBy.size < SHOWN_MIN_KNOWERS) return null;
    return g.name;
  }

  /** The name a place was given, whether or not it shows yet. */
  givenNameOf(key: string): string | null {
    return this.given.get(key)?.name ?? null;
  }

  /** How many people know a given name (0 when unnamed). */
  knownCount(key: string): number {
    return this.given.get(key)?.knownBy.size ?? 0;
  }

  /** Does this person know this place's name? */
  knows(personId: number, key: string): boolean {
    return this.given.get(key)?.knownBy.has(personId) ?? false;
  }

  /** Mark a person as knowing a name. Returns true when they
   * learned it just now (it was given, and new to them). */
  learn(key: string, personId: number): boolean {
    const g = this.given.get(key);
    if (!g || g.knownBy.has(personId)) return false;
    g.knownBy.add(personId);
    return true;
  }

  /** Every given name this person knows, with its key. */
  knownPlaces(personId: number): Array<{ key: string; name: string }> {
    const out: Array<{ key: string; name: string }> = [];
    for (const g of this.given.values()) {
      if (g.knownBy.has(personId)) out.push({ key: g.key, name: g.name });
    }
    return out;
  }

  /** One person tells another a name they know and the other
   * doesn't — gossip, building on the teaching system. The
   * rng picks which name; returns the key shared, or null. */
  gossip(fromId: number, toId: number, rng: () => number): string | null {
    const mine = this.knownPlaces(fromId).filter((p) => !this.knows(toId, p.key));
    if (mine.length === 0) return null;
    const pick = mine[Math.floor(rng() * mine.length)];
    this.learn(pick.key, toId);
    return pick.key;
  }

  /** The full registry, sorted by key — determinism checks
   * compare snapshots, never live state. */
  snapshot(): Array<{ key: string; kind: PlaceKind; name: string; day: number; namers: number[]; known: number[] }> {
    return [...this.given.values()]
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((g) => ({ key: g.key, kind: g.kind, name: g.name, day: g.day, namers: [...g.namers], known: [...g.knownBy].sort((a, b) => a - b) }));
  }

  /** Fold a naming event's (day, namer, salt index) into the
   * rng salt, so the same event always builds the same name. */
  private eventSalt(day: number, namerId: number, saltIdx: number): number {
    return ((day << 12) ^ (namerId << 4) ^ saltIdx) | 0;
  }

  private buildContinentName(id: number, day: number, namerId: number): string {
    for (let s = 0; s < 9; s++) {
      const name = buildName(rngFor(this.seed, id, 0, this.eventSalt(day, namerId, s)), true);
      let clash = false;
      for (const g of this.given.values()) {
        if (g.kind === 'continent' && g.name === name) {
          clash = true;
          break;
        }
      }
      if (!clash) return name;
    }
    return `${buildName(rngFor(this.seed, id, 0, this.eventSalt(day, namerId, 9)), true)} ${DIRS[id % DIRS.length]}`;
  }

  private buildAreaName(compId: number, regionIdx: number, day: number, namerId: number): string {
    const contName = this.givenNameOf(Names.continentKey(compId));
    for (let s = 0; s < 9; s++) {
      const name = buildName(rngFor(this.seed, compId, regionIdx + 1, this.eventSalt(day, namerId, s)), false);
      if (name === contName) continue;
      let clash = false;
      for (const g of this.given.values()) {
        if (g.kind === 'area' && g.name === name) {
          clash = true;
          break;
        }
      }
      if (!clash) return name;
    }
    return `${buildName(rngFor(this.seed, compId, regionIdx + 1, this.eventSalt(day, namerId, 9)), false)} ${DIRS[regionIdx % DIRS.length]}`;
  }

  private buildChunkName(cx: number, cy: number, day: number, namerId: number): string {
    const centreX = cx * CHUNK_TILES + CHUNK_TILES / 2;
    const centreY = cy * CHUNK_TILES + CHUNK_TILES / 2;
    const a = this.areaAt(centreX, centreY);
    const areaGiven = a ? this.givenNameOf(Names.areaKey(a.comp, a.region)) : null;
    const neighbourNames = new Set<string>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const n = this.givenNameOf(Names.chunkKey(cx + dx, cy + dy));
        if (n) neighbourNames.add(n);
      }
    }
    for (let s = 0; s < 9; s++) {
      const name = buildName(rngFor(this.seed, cx, cy, this.eventSalt(day, namerId, s)), false);
      if (name === areaGiven) continue;
      if (neighbourNames.has(name)) continue;
      return name;
    }
    const base = buildName(rngFor(this.seed, cx, cy, this.eventSalt(day, namerId, 0)), false);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (this.givenNameOf(Names.chunkKey(cx + dx, cy + dy)) === base) {
          const dir = dx === 1 ? 2 : dx === -1 ? 3 : dy === 1 ? 1 : 0;
          return `${base} ${DIRS[dir]}`;
        }
      }
    }
    return base;
  }

  private buildSiteName(siteIdx: number, day: number, namerId: number): string {
    for (let s = 0; s < 9; s++) {
      const name = buildName(rngFor(this.seed, siteIdx, 0, this.eventSalt(day, namerId, s)), false);
      let clash = false;
      for (const g of this.given.values()) {
        if (g.kind === 'site' && g.name === name) {
          clash = true;
          break;
        }
      }
      if (!clash) return name;
    }
    return `${buildName(rngFor(this.seed, siteIdx, 0, this.eventSalt(day, namerId, 9)), false)} ${DIRS[siteIdx % DIRS.length]}`;
  }

  /** A naming event: these people name this place, today.
   * Idempotent — naming an already-named place returns its
   * name and adds the callers to its knowers. The name
   * string derives from (seed, place, day, first namer), so
   * the same event always makes the same name. */
  namePlace(kind: PlaceKind, key: string, day: number, namerIds: number[]): string {
    const existing = this.given.get(key);
    if (existing) {
      for (const id of namerIds) existing.knownBy.add(id);
      return existing.name;
    }
    const namer = namerIds[0] ?? 0;
    let name: string;
    if (kind === 'continent') {
      name = this.buildContinentName(Number(key.split(':')[1]), day, namer);
    } else if (kind === 'area') {
      const [, comp, region] = key.split(':').map(Number);
      name = this.buildAreaName(comp, region, day, namer);
    } else if (kind === 'chunk') {
      const [, cx, cy] = key.split(':').map(Number);
      name = this.buildChunkName(cx, cy, day, namer);
    } else {
      name = this.buildSiteName(Number(key.split(':')[1]), day, namer);
    }
    this.given.set(key, { key, kind, name, day, namers: [...namerIds], knownBy: new Set(namerIds) });
    return name;
  }

  /** Founders name their settlement — and the chunk, area
   * and continent it sits in, if those are still unnamed.
   * Returns the settlement's name. */
  nameSite(siteIdx: number, x: number, y: number, day: number, namerIds: number[]): string {
    const siteName = this.namePlace('site', Names.siteKey(siteIdx), day, namerIds);
    const cx = Math.floor(x / CHUNK_TILES);
    const cy = Math.floor(y / CHUNK_TILES);
    this.namePlace('chunk', Names.chunkKey(cx, cy), day, namerIds);
    const a = this.areaAt(x, y);
    if (a) this.namePlace('area', Names.areaKey(a.comp, a.region), day, namerIds);
    const cid = this.continentIdAt(x, y);
    if (cid >= 0) this.namePlace('continent', Names.continentKey(cid), day, namerIds);
    return siteName;
  }

  /** The area (continent component + region) under a tile, or
   * null where there is no land nearby. */
  areaAt(x: number, y: number): { comp: number; region: number } | null {
    this.ensureGrid();
    const i = this.sampleIndex(x, y);
    const near = this.nearest[i];
    if (near === -1) return null;
    return { comp: this.comp[near], region: this.area[near] };
  }

  /** A person steps onto a tile: they name the chunk, area
   * and continent there if those are still unnamed, and they
   * learn any names already given there. Returns the place
   * keys they learned or named just now. */
  visit(x: number, y: number, day: number, personId: number): string[] {
    const learned: string[] = [];
    const cx = Math.floor(x / CHUNK_TILES);
    const cy = Math.floor(y / CHUNK_TILES);
    const chunkK = Names.chunkKey(cx, cy);
    if (!this.given.has(chunkK)) {
      this.namePlace('chunk', chunkK, day, [personId]);
      learned.push(chunkK);
    } else if (this.learn(chunkK, personId)) {
      learned.push(chunkK);
    }
    const a = this.areaAt(x, y);
    if (a) {
      const areaK = Names.areaKey(a.comp, a.region);
      if (!this.given.has(areaK)) {
        this.namePlace('area', areaK, day, [personId]);
        learned.push(areaK);
      } else if (this.learn(areaK, personId)) {
        learned.push(areaK);
      }
    }
    const cid = this.continentIdAt(x, y);
    if (cid >= 0) {
      const contK = Names.continentKey(cid);
      if (!this.given.has(contK)) {
        this.namePlace('continent', contK, day, [personId]);
        learned.push(contK);
      } else if (this.learn(contK, personId)) {
        learned.push(contK);
      }
    }
    return learned;
  }

  /** Mark a person as knowing a settlement's name. Returns
   * true when they learned it just now. */
  learnSite(siteIdx: number, personId: number): boolean {
    return this.learn(Names.siteKey(siteIdx), personId);
  }

  /** The settlement's shown name, or null until it is named
   * and known. */
  siteName(siteIdx: number): string | null {
    return this.nameOf(Names.siteKey(siteIdx));
  }

  /** The settlement's given name, whether or not it shows. */
  siteGivenName(siteIdx: number): string | null {
    return this.givenNameOf(Names.siteKey(siteIdx));
  }

  /** The continent's shown name at a tile, or null. */
  continentNameAt(x: number, y: number): string | null {
    const id = this.continentIdAt(x, y);
    if (id < 0) return null;
    return this.nameOf(Names.continentKey(id));
  }

  /** The area's shown name at a tile, or null. */
  areaNameAt(x: number, y: number): string | null {
    this.ensureGrid();
    const i = this.sampleIndex(x, y);
    const near = this.nearest[i];
    if (near === -1) return null;
    return this.nameOf(Names.areaKey(this.comp[near], this.area[near]));
  }

  /** The chunk's shown name at a tile, or null. */
  chunkNameAt(x: number, y: number): string | null {
    return this.nameOf(Names.chunkKey(Math.floor(x / CHUNK_TILES), Math.floor(y / CHUNK_TILES)));
  }

  placeAt(x: number, y: number): { chunk: string | null; area: string | null; continent: string | null } {
    return {
      chunk: this.chunkNameAt(x, y),
      area: this.areaNameAt(x, y),
      continent: this.continentNameAt(x, y),
    };
  }

  /** Continents with a FIXED land anchor inside the tile
   * bounds, labelled at that anchor — never at the centroid
   * of the land currently in view. The in-view centroid
   * (continentsIn) moves as the view moves, so a label
   * anchored to it slides across the terrain when the globe
   * spins; a fixed anchor cannot. The anchor is the
   * component's first area seed — the land sample nearest
   * the full continent's centroid — so it is real land, not
   * ocean, snow or the polar cap. Only components big enough
   * to be continents (≥20 samples overall) get a label. */
  continentsFixed(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Array<{ id: number; name: string; cx: number; cy: number }> {
    this.ensureGrid();
    const out: Array<{ id: number; name: string; cx: number; cy: number }> = [];
    for (const c of this.components) {
      if (c.count < 20 || c.seeds.length === 0) continue;
      const a = c.seeds[0];
      if (a.x < x0 || a.x > x1 || a.y < y0 || a.y > y1) continue;
      const name = this.nameOf(Names.continentKey(c.id));
      if (!name) continue;
      out.push({ id: c.id, name, cx: a.x, cy: a.y });
    }
    return out;
  }

  /** Continents with land inside the tile bounds, labelled at
   * the centroid of their land *in view* — so the name shows
   * whenever any of the continent is on screen, not only when
   * its far-off true centroid happens to be. Only components
   * big enough to be continents (≥20 samples overall) with a
   * real patch in view (≥3 samples) get a label. */
  continentsIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Array<{ id: number; name: string; cx: number; cy: number }> {
    this.ensureGrid();
    const n = GRID;
    const sums = new Map<number, { count: number; sx: number; sy: number }>();
    const gx0 = Math.max(0, Math.floor((x0 - this.ox) / STRIDE));
    const gx1 = Math.min(n - 1, Math.floor((x1 - this.ox) / STRIDE));
    const gy0 = Math.max(0, Math.floor((y0 - this.oy) / STRIDE));
    const gy1 = Math.min(n - 1, Math.floor((y1 - this.oy) / STRIDE));
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const i = gy * n + gx;
        const id = this.comp[i];
        if (id < 0) continue; // only land samples count toward the visible patch
        let s = sums.get(id);
        if (!s) {
          s = { count: 0, sx: 0, sy: 0 };
          sums.set(id, s);
        }
        s.count++;
        s.sx += this.ox + gx * STRIDE;
        s.sy += this.oy + gy * STRIDE;
      }
    }
    const out: Array<{ id: number; name: string; cx: number; cy: number }> = [];
    for (const [id, s] of sums) {
      const comp = this.components[id];
      if (!comp || comp.count < 20 || s.count < 3) continue;
      const name = this.nameOf(Names.continentKey(id));
      if (!name) continue;
      out.push({ id, name, cx: s.sx / s.count, cy: s.sy / s.count });
    }
    return out;
  }

  /** Areas whose seed is inside the tile bounds. */
  areasIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Array<{ id: string; name: string; cx: number; cy: number }> {
    this.ensureGrid();
    const out: Array<{ id: string; name: string; cx: number; cy: number }> = [];
    for (const c of this.components) {
      for (let s = 0; s < c.seeds.length; s++) {
        const seed = c.seeds[s];
        if (seed.x < x0 || seed.x > x1 || seed.y < y0 || seed.y > y1) continue;
        const name = this.nameOf(Names.areaKey(c.id, s));
        if (!name) continue;
        out.push({ id: `${c.id}:${s}`, name, cx: seed.x, cy: seed.y });
      }
    }
    return out;
  }

  /** Areas with a real patch inside the tile bounds, labelled
   * at the centroid of their land *in view* — like
   * continentsIn, but for areas. The ground view's mid-zoom
   * band needs this: a 30-tile-wide view usually holds no
   * area seed at all (seeds are ~100 tiles apart), so the
   * seed-based areasIn would label nothing most of the time.
   * Only areas with a real patch in view (≥3 samples) get a
   * label. */
  areasInView(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Array<{ id: string; name: string; cx: number; cy: number }> {
    this.ensureGrid();
    const n = GRID;
    const sums = new Map<string, { count: number; sx: number; sy: number }>();
    const gx0 = Math.max(0, Math.floor((x0 - this.ox) / STRIDE));
    const gx1 = Math.min(n - 1, Math.floor((x1 - this.ox) / STRIDE));
    const gy0 = Math.max(0, Math.floor((y0 - this.oy) / STRIDE));
    const gy1 = Math.min(n - 1, Math.floor((y1 - this.oy) / STRIDE));
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const i = gy * n + gx;
        const id = this.comp[i];
        if (id < 0) continue;
        const key = `${id}:${this.area[i]}`;
        let s = sums.get(key);
        if (!s) {
          s = { count: 0, sx: 0, sy: 0 };
          sums.set(key, s);
        }
        s.count++;
        s.sx += this.ox + gx * STRIDE;
        s.sy += this.oy + gy * STRIDE;
      }
    }
    const out: Array<{ id: string; name: string; cx: number; cy: number }> = [];
    for (const [key, s] of sums) {
      if (s.count < 3) continue;
      const name = this.nameOf(`area:${key}`);
      if (!name) continue;
      out.push({ id: key, name, cx: s.sx / s.count, cy: s.sy / s.count });
    }
    return out;
  }
}
