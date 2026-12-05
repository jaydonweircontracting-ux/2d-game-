// The land — procedural, chunk-based, seeded terrain.
// Flat world, no fake elevation: grass with variation, clustered
// forests, a river that runs west into the sea, sand where land
// meets water, and dirt patches. Every tile is a pure function of
// (seed, x, y), so a chunk is the same no matter when — or in
// what order — it is generated, and the same seed always builds
// the same world.

export const TILE = 32;
export const CHUNK_TILES = 16;

export type Terrain = 'grass' | 'tree' | 'water' | 'sand' | 'dirt';

const CODE: Record<Terrain, string> = {
  grass: 'G',
  tree: 'T',
  water: 'W',
  sand: 'S',
  dirt: 'D',
};

/** mulberry32 — the same small seeded RNG Hollowvale uses. */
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
function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 974634211) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Smooth value noise at (x, y), lattice seeded by `seed`. */
function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fy;
}

/** Fractal noise: a few octaves of value noise, still [0, 1). */
function fbm(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

// — Global landforms: each is a smooth function of one axis, so
// it is continuous across chunk borders by construction. —

/** The sea's eastern edge at row y: water west of this line. */
export function coastXAt(y: number, seed: number): number {
  return 6 + fbm(y * 0.02, 3.7, seed ^ 0xc0a57) * 14;
}

/** The river's centre row at column x: it runs west into the sea. */
export function riverYAt(x: number, seed: number): number {
  return 60 + (fbm(x * 0.015, 7.3, seed ^ 0x1e2) - 0.5) * 50;
}

function riverHalfWidth(x: number, seed: number): number {
  return 1.1 + fbm(x * 0.05, 11.1, seed ^ 0x6e9) * 0.9;
}

/** Water test without the sand rule: sea west of the coast, or
 * inside the river. Used by the shore check below. */
function isWater(x: number, y: number, seed: number): boolean {
  return x < coastXAt(y, seed) || Math.abs(y - riverYAt(x, seed)) <= riverHalfWidth(x, seed);
}

/** A land tile counts as shore if a cardinal neighbour is water. */
function terrainAtWaterNeighbour(x: number, y: number, seed: number): boolean {
  return isWater(x - 1, y, seed) || isWater(x + 1, y, seed) || isWater(x, y - 1, seed) || isWater(x, y + 1, seed);
}

/** The terrain of one tile — a pure function of (seed, x, y). */
export function terrainAt(x: number, y: number, seed: number): Terrain {
  // Sea, west of a wobbling coastline.
  if (x < coastXAt(y, seed)) return 'water';
  // River, running west into the sea.
  if (Math.abs(y - riverYAt(x, seed)) <= riverHalfWidth(x, seed)) return 'water';
  // Sand where land meets water.
  if (terrainAtWaterNeighbour(x, y, seed)) return 'sand';
  // Forest: two scales of one moisture field. The mid-frequency
  // layer draws the groves — patches about a dozen tiles across,
  // so every view holds some trees and no view is a bare stretch.
  // The slow layer only moves the threshold: where it runs high
  // the groves join into a real forest, where it runs low they
  // stay as scattered copses.
  const grove = fbm(x * 0.08 + 51, y * 0.08 + 23, seed ^ 0xc0e5);
  const forest = fbm(x * 0.02, y * 0.02, seed ^ 0xf0e57);
  if (grove > 0.6 - (forest - 0.5) * 0.25 && hash2(x, y, seed ^ 0x7a55) < 0.85) return 'tree';
  // Dirt patches.
  const dirt = fbm(x * 0.05 + 31, y * 0.05 + 17, seed ^ 0xd127);
  if (dirt > 0.62) return 'dirt';
  return 'grass';
}

/** Grass shade variation, per tile — cosmetic, from the same hash. */
export function grassShade(x: number, y: number, seed: number): number {
  return hash2(x, y, seed ^ 0x6a55);
}

export class World {
  readonly seed: number;
  private chunks = new Map<string, Terrain[][]>();

  constructor(seed: number) {
    this.seed = seed;
  }

  tileAt(x: number, y: number): Terrain {
    const cx = Math.floor(x / CHUNK_TILES);
    const cy = Math.floor(y / CHUNK_TILES);
    const chunk = this.chunk(cx, cy);
    return chunk[y - cy * CHUNK_TILES][x - cx * CHUNK_TILES];
  }

  /** One chunk, 16x16 rows of terrain. Generated once, cached. */
  chunk(cx: number, cy: number): Terrain[][] {
    const key = `${cx},${cy}`;
    const cached = this.chunks.get(key);
    if (cached) return cached;
    const rows: Terrain[][] = [];
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      const row: Terrain[] = [];
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        row.push(terrainAt(cx * CHUNK_TILES + tx, cy * CHUNK_TILES + ty, this.seed));
      }
      rows.push(row);
    }
    this.chunks.set(key, rows);
    return rows;
  }

  /** A chunk as one 256-character string (G/T/W/S/D), row-major. */
  chunkString(cx: number, cy: number): string {
    return this.chunk(cx, cy)
      .map((row) => row.map((t) => CODE[t]).join(''))
      .join('');
  }

  /** Where the view starts: on the river, east of the sea. */
  startCenter(): { x: number; y: number } {
    return { x: 48, y: Math.round(riverYAt(48, this.seed)) };
  }

  generatedChunks(): number {
    return this.chunks.size;
  }

  /** Terrain counts across every chunk generated so far. */
  counts(): Record<Terrain, number> {
    const out: Record<Terrain, number> = { grass: 0, tree: 0, water: 0, sand: 0, dirt: 0 };
    for (const rows of this.chunks.values()) {
      for (const row of rows) {
        for (const t of row) out[t]++;
      }
    }
    return out;
  }
}
