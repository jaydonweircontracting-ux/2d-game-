// names.ts — procedural place-names for The Long Run.
//
// Every continent, area and chunk has a seeded, deterministic
// fantasy name: the same seed always gives the same name at
// the same place, and different seeds give different names.
// Names are syllable-built (first + middle + ending), never
// copied from anywhere — the video's named places (The Old
// Land, Hope Strand, The Red Mountains) are its own story;
// these are this world's own names.
//
// How a place is found:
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

export class Names {
  private seed: number;
  private ox: number; // region origin, tiles
  private oy: number;
  private built = false;
  private comp = new Int16Array(0);
  private area = new Int16Array(0);
  private nearest = new Int32Array(0);
  private components: Component[] = [];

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

  continentName(id: number): string {
    if (id < 0) return 'the Wilds';
    return buildName(rngFor(this.seed, id, 0), true);
  }

  continentNameAt(x: number, y: number): string {
    return this.continentName(this.continentIdAt(x, y));
  }

  areaName(compId: number, regionIdx: number): string {
    return buildName(rngFor(this.seed, compId, regionIdx + 1), false);
  }

  areaNameAt(x: number, y: number): string {
    this.ensureGrid();
    const i = this.sampleIndex(x, y);
    const near = this.nearest[i];
    if (near === -1) return 'the Wilds';
    return this.areaName(this.comp[near], this.area[near]);
  }

  /** One chunk's candidate name at a salt. Pure: no grid. */
  private chunkCandidate(cx: number, cy: number, salt: number): string {
    return buildName(rngFor(this.seed, cx, cy, salt), false);
  }

  /** A chunk's name. Never equal to a neighbour's name (any
   * salt of theirs), and never equal to its own area's name.
   * The check is against the neighbours' whole candidate
   * lists, so whatever salt a neighbour ends up on, the two
   * names cannot be the same string. */
  chunkName(cx: number, cy: number): string {
    const area = this.areaNameAt(cx * CHUNK_TILES + CHUNK_TILES / 2, cy * CHUNK_TILES + CHUNK_TILES / 2);
    const neighbourCandidates = new Set<string>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        for (let s = 0; s < 9; s++) neighbourCandidates.add(this.chunkCandidate(cx + dx, cy + dy, s));
      }
    }
    for (let s = 0; s < 9; s++) {
      const name = this.chunkCandidate(cx, cy, s);
      if (name === area) continue;
      if (neighbourCandidates.has(name)) continue;
      return name;
    }
    // Last resort: the base name with the direction toward
    // the first colliding neighbour — the two chunks point
    // at each other from opposite sides, so the suffixes
    // differ and the names cannot collide.
    const base = this.chunkCandidate(cx, cy, 0);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (this.chunkCandidate(cx + dx, cy + dy, 0) === base) {
          const dir = dx === 1 ? 2 : dx === -1 ? 3 : dy === 1 ? 1 : 0;
          return `${base} ${DIRS[dir]}`;
        }
      }
    }
    return base;
  }

  chunkNameAt(x: number, y: number): string {
    return this.chunkName(Math.floor(x / CHUNK_TILES), Math.floor(y / CHUNK_TILES));
  }

  placeAt(x: number, y: number): { chunk: string; area: string; continent: string } {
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
      out.push({ id: c.id, name: this.continentName(c.id), cx: a.x, cy: a.y });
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
      out.push({ id, name: this.continentName(id), cx: s.sx / s.count, cy: s.sy / s.count });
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
        out.push({ id: `${c.id}:${s}`, name: this.areaName(c.id, s), cx: seed.x, cy: seed.y });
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
      const [compId, regionIdx] = key.split(':').map(Number);
      out.push({ id: key, name: this.areaName(compId, regionIdx), cx: s.sx / s.count, cy: s.sy / s.count });
    }
    return out;
  }
}
