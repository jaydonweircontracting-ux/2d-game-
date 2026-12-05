// ground.ts — seamless terrain rendering for The Long Run.
//
// The old renderer painted one flat colour per tile, which is
// why the world read as a grid of green squares. This module
// replaces that with pre-rendered chunk ground: each 16x16-tile
// chunk is painted once into a 512x512 offscreen canvas at 4
// sub-cells per tile, sampling the CONTINUOUS elevation field
// (bilinear from exact corner values) so coastlines, river
// banks and dirt patches fall inside tiles instead of on tile
// edges. Grass is a two-tone fbm field with a fine dither, so
// it reads as mottled natural ground like the reference frames.
// Per-frame work is then just blitting the chunk canvases.
//
// The palette is unchanged (same base colours the probe pins),
// only the spatial distribution is new. The grid stays
// underneath for simulation — it is just never drawn.

import {
  World,
  TILE,
  CHUNK_TILES,
  SEA_LEVEL,
  elevationAt,
  biomeAt,
  rainfallAt,
  temperatureAt,
  fbm,
  hash2,
} from './world';
import type { Biome } from './world';
import { GRASS_SHADES, SNOW_SHADES, FLAT_COLORS, type Season } from './sprites';
import type { SpriteSet } from './sprites';

const SUB = 4; // sub-cells per tile (8px each at TILE 32)
const SUB_PX = TILE / SUB; // 8
const CHUNK_PX = CHUNK_TILES * TILE; // 512

type GroundClass = 'grass' | 'water' | 'shallow' | 'sand' | 'dirt' | 'rock' | 'snow' | 'wetland';

interface TileInfo {
  biome: Biome;
  temp: number;
  rain: number;
  riverFlow: number;
  dirX: number;
  dirY: number;
}

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Bilinear sample of a 17x17 corner grid at chunk coords. */
function bilerp(grid: Float32Array, gx: number, gy: number): number {
  const x0 = Math.max(0, Math.min(15, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(15, Math.floor(gy)));
  const fx = clamp01(gx - x0);
  const fy = clamp01(gy - y0);
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const a = grid[y0 * 17 + x0];
  const b = grid[y0 * 17 + x1];
  const c = grid[y1 * 17 + x0];
  const d = grid[y1 * 17 + x1];
  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fy;
}

export class GroundCache {
  private cache = new Map<string, HTMLCanvasElement>();

  clear(): void {
    this.cache.clear();
  }

  get(world: World, cx: number, cy: number, season: Season, sprites: SpriteSet): HTMLCanvasElement {
    const key = `${cx},${cy},${season}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const canvas = this.renderChunk(world, cx, cy, season, sprites);
    if (this.cache.size > 48) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) this.cache.delete(first);
    }
    this.cache.set(key, canvas);
    return canvas;
  }

  private renderChunk(world: World, cx: number, cy: number, season: Season, sprites: SpriteSet): HTMLCanvasElement {
    const seed = world.seed;
    const x0 = cx * CHUNK_TILES;
    const y0 = cy * CHUNK_TILES;
    const canvas = document.createElement('canvas');
    canvas.width = CHUNK_PX;
    canvas.height = CHUNK_PX;
    const ctx = canvas.getContext('2d')!;

    // Exact elevation at the 17x17 tile corners; sub-cells
    // interpolate it, so coastlines are smooth contours.
    const elev = new Float32Array(17 * 17);
    for (let gy = 0; gy <= 16; gy++) {
      for (let gx = 0; gx <= 16; gx++) {
        elev[gy * 17 + gx] = elevationAt(x0 + gx, y0 + gy, seed);
      }
    }
    // River flow for the chunk plus a 1-tile ring (directions
    // need neighbours outside the chunk).
    const rivers = world.riverTilesIn(x0 - 1, y0 - 1, x0 + CHUNK_TILES, y0 + CHUNK_TILES);

    // Per-tile facts, computed once.
    const tiles: TileInfo[] = [];
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        const flow = rivers.get(`${x},${y}`) ?? 0;
        let dirX = 0;
        let dirY = 1;
        if (flow > 0) {
          // Direction: the downhill river neighbour, else any
          // river neighbour — the channel runs along it.
          let bestE = Infinity;
          let bx = 0;
          let by = 1;
          let anyX = 0;
          let anyY = 1;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              if (!rivers.has(`${x + dx},${y + dy}`)) continue;
              anyX = dx;
              anyY = dy;
              const e = elevationAt(x + dx, y + dy, seed);
              if (e < bestE) {
                bestE = e;
                bx = dx;
                by = dy;
              }
            }
          }
          if (bestE < Infinity) {
            dirX = bx;
            dirY = by;
          } else {
            dirX = anyX;
            dirY = anyY;
          }
        }
        tiles.push({
          biome: biomeAt(x, y, seed),
          temp: temperatureAt(x, y, seed),
          rain: rainfallAt(x, y, seed),
          riverFlow: flow,
          dirX,
          dirY,
        });
      }
    }

    const img = ctx.createImageData(CHUNK_PX, CHUNK_PX);
    const data = img.data;
    const shades = GRASS_SHADES[season];

    const nearWater = (fx: number, fy: number): boolean => {
      // Any of the four diagonal offsets below sea level?
      for (const [dx, dy] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]] as const) {
        if (bilerp(elev, fx - x0 + dx, fy - y0 + dy) < SEA_LEVEL) return true;
      }
      return false;
    };

    // Sub-cell loop: 64x64 cells of 8x8 pixels.
    for (let sy = 0; sy < CHUNK_TILES * SUB; sy++) {
      for (let sx = 0; sx < CHUNK_TILES * SUB; sx++) {
        const tx = sx >> 2;
        const ty = sy >> 2;
        const tile = tiles[ty * CHUNK_TILES + tx];
        const fx = x0 + tx + (sx % SUB) / SUB + 1 / (2 * SUB);
        const fy = y0 + ty + (sy % SUB) / SUB + 1 / (2 * SUB);
        const e = bilerp(elev, fx - x0, fy - y0);

        // — Class, at sub-tile resolution. —
        let cls: GroundClass;
        if (tile.riverFlow > 0) {
          // A winding band across the tile, perpendicular to the
          // flow direction — a stream, not a square channel.
          const p = (fx - (x0 + tx + 0.5)) * -tile.dirY + (fy - (y0 + ty + 0.5)) * tile.dirX;
          const c = (hash2(x0 + tx, y0 + ty, seed ^ 0x77) - 0.5) * 0.3;
          const w = tile.riverFlow >= 2 ? 0.62 : 0.38;
          if (Math.abs(p - c) < w) {
            cls = e < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
          } else if (e < SEA_LEVEL) {
            cls = e < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
          } else {
            cls = this.landClass(tile, e, fx, fy, seed, nearWater);
          }
        } else if (e < SEA_LEVEL) {
          cls = e < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
        } else {
          cls = this.landClass(tile, e, fx, fy, seed, nearWater);
        }

        // — Base colour for the class. —
        let r = 0;
        let g = 0;
        let b = 0;
        let detail = 0; // 0 none, 1 grass, 2 sand, 3 snow, 4 water, 5 wetland, 6 rock
        const elevShade = 0.86 + e * 0.28;
        if (cls === 'grass') {
          const gf = fbm(fx * 0.08 + 7, fy * 0.08 + 3, seed ^ 0x6a55, 2);
          const base = gf < 0.33 ? shades[0] : gf < 0.66 ? shades[1] : shades[2];
          [r, g, b] = hexRgb(base);
          // Cold ground pales toward frost.
          if (tile.temp < 0.3) {
            const t = (0.3 - tile.temp) / 0.3;
            r += (168 - r) * 0.35 * t;
            g += (184 - g) * 0.35 * t;
            b += (154 - b) * 0.35 * t;
          }
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 1;
        } else if (cls === 'sand') {
          [r, g, b] = hexRgb(FLAT_COLORS.sand);
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 2;
        } else if (cls === 'dirt') {
          [r, g, b] = hexRgb(FLAT_COLORS.dirt);
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 6;
        } else if (cls === 'snow') {
          const base = SNOW_SHADES[Math.floor(hash2(sx, sy, seed ^ 0x5a0) * 3) % 3];
          [r, g, b] = hexRgb(base);
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 3;
        } else if (cls === 'rock') {
          [r, g, b] = hexRgb(FLAT_COLORS.rock);
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 6;
        } else if (cls === 'wetland') {
          const base = season === 2 ? '#8a7a3a' : season === 3 ? '#7a8a72' : '#5d8a4a';
          [r, g, b] = hexRgb(base);
          r *= elevShade;
          g *= elevShade;
          b *= elevShade;
          detail = 5;
        } else {
          // Water: depth tints it darker the deeper it is.
          const base = cls === 'water' ? FLAT_COLORS.water : FLAT_COLORS.shallow;
          [r, g, b] = hexRgb(base);
          const depthF = cls === 'water' ? 0.82 + Math.min(0.18, (SEA_LEVEL - e) * 1.2) : 1;
          r *= depthF;
          g *= depthF;
          b *= depthF;
          detail = 4;
        }
        const rr = Math.min(255, Math.round(r));
        const gg = Math.min(255, Math.round(g));
        const bb = Math.min(255, Math.round(b));

        // — Write the 8x8 block, with a fine dither and detail. —
        // The dither comes from a per-pixel hash, never from a
        // linear (x*a + y*b) pattern — that reads as diagonal
        // striping on the ground at zoom 2.
        const px0 = sx * SUB_PX;
        const py0 = sy * SUB_PX;
        for (let py = 0; py < SUB_PX; py++) {
          for (let px = 0; px < SUB_PX; px++) {
            const i = ((py0 + py) * CHUNK_PX + px0 + px) * 4;
            const h = hash2(px0 + px, py0 + py, seed ^ 0xde71);
            let f = 1;
            if (h < 0.1) f = 0.88;
            else if (h > 0.92) f = 1.1;
            let cr = rr * f;
            let cg = gg * f;
            let cb = bb * f;
            // Detail pixels, placed by cheap per-pixel hashes.
            if (detail === 1) {
              // Grass blades: darker or lighter strokes.
              if (h < 0.05) {
                cr *= 0.72;
                cg *= 0.72;
                cb *= 0.72;
              } else if (h > 0.96) {
                cr *= 1.18;
                cg *= 1.18;
                cb *= 1.18;
              }
            } else if (detail === 2) {
              // Sand ripples: faint horizontal bands.
              if ((py0 + py) % 6 === 0 && h < 0.6) {
                cr *= 1.07;
                cg *= 1.07;
                cb *= 1.07;
              }
            } else if (detail === 3) {
              // Snow flecks: pale blue-white dots.
              if (h < 0.06) {
                cr = 190;
                cg = 205;
                cb = 220;
              }
            } else if (detail === 4) {
              // Water sparkle.
              if (h < 0.015) {
                cr = 200;
                cg = 220;
                cb = 240;
              }
            } else if (detail === 5) {
              // Wetland water flecks.
              if (h < 0.08) {
                cr = 58;
                cg = 122;
                cb = 181;
              }
            } else if (detail === 6) {
              // Stones on dirt/rock: small grey dots.
              if (h < 0.05) {
                cr = 141;
                cg = 141;
                cb = 148;
              }
            }
            data[i] = Math.min(255, cr);
            data[i + 1] = Math.min(255, cg);
            data[i + 2] = Math.min(255, cb);
            data[i + 3] = 255;
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    // Static props baked into the ground: boulders on rock
    // tiles, fallen branches on a few grass tiles.
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        const t = world.tileAt(x, y);
        if (t === 'rock') {
          const sp = sprites.rock[Math.floor(hash2(x, y, seed ^ 0x90c) * 3) % 3];
          const scale = 0.9 + hash2(x, y, seed ^ 0x90d) * 0.4;
          const w = sp.w * scale;
          const h = sp.h * scale;
          const jx = (hash2(x, y, seed ^ 0x90e) - 0.5) * 8;
          const jy = (hash2(x, y, seed ^ 0x90f) - 0.5) * 6;
          ctx.drawImage(sp.c, tx * TILE + TILE / 2 - w / 2 + jx, ty * TILE + TILE - h + jy, w, h);
        } else if (t === 'grass' && hash2(x, y, seed ^ 0xb9a) < 0.025) {
          const sp = sprites.branch[Math.floor(hash2(x, y, seed ^ 0xb9b) * 2) % 2];
          const flip = hash2(x, y, seed ^ 0xb9c) < 0.5;
          const w = sp.w;
          const h = sp.h;
          const jx = (hash2(x, y, seed ^ 0xb9d) - 0.5) * 10;
          const jy = (hash2(x, y, seed ^ 0xb9e) - 0.5) * 10;
          if (flip) {
            ctx.save();
            ctx.translate(tx * TILE + TILE / 2 + jx, ty * TILE + TILE / 2 + jy);
            ctx.scale(-1, 1);
            ctx.drawImage(sp.c, -w / 2, -h / 2, w, h);
            ctx.restore();
          } else {
            ctx.drawImage(sp.c, tx * TILE + TILE / 2 - w / 2 + jx, ty * TILE + TILE / 2 - h / 2 + jy, w, h);
          }
        }
      }
    }
    return canvas;
  }

  /** Land class for a sub-cell above sea level. */
  private landClass(
    tile: TileInfo,
    e: number,
    fx: number,
    fy: number,
    seed: number,
    nearWater: (fx: number, fy: number) => boolean,
  ): GroundClass {
    if (tile.biome === 'beach' || tile.biome === 'desert') return 'sand';
    if (e < SEA_LEVEL + 0.03 && nearWater(fx, fy)) return 'sand';
    if (tile.biome === 'snow') return 'snow';
    if (tile.biome === 'mountain') return tile.temp < 0.3 && e < 0.93 ? 'snow' : 'rock';
    if (tile.biome === 'wetland') return 'wetland';
    if (tile.biome === 'grassland' && tile.rain < 0.36) {
      const dirt = fbm(fx * 0.06 + 31, fy * 0.06 + 17, seed ^ 0xd127, 2);
      if (dirt > 0.56) return 'dirt';
    }
    return 'grass';
  }
}
