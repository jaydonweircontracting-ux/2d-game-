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
  rockLayerAt,
  fbm,
  hash2,
} from './world';
import type { Biome, RockLayer } from './world';
import { GRASS_SHADES, SNOW_SHADES, FLAT_COLORS, type Season } from './sprites';
import type { SpriteSet } from './sprites';
import { groundPeaksForChunk, drawPeakGlyph } from './mapMountains';

/** Rock base colours by surface rock layer — strata read as
 * different stone, not one flat grey. */
const ROCK_TONES: Record<RockLayer, string> = {
  topsoil: '#8d8d94',
  clay: '#8a6f5c',
  sandstone: '#a88f6a',
  basalt: '#6b6b74',
  granite: '#9a9aa2',
};

const SUB = 4; // sub-cells per tile (8px each at TILE 32)
const SUB_PX = TILE / SUB; // 8
const CHUNK_PX = CHUNK_TILES * TILE; // 512

type GroundClass = 'grass' | 'water' | 'shallow' | 'sand' | 'dirt' | 'rock' | 'snow' | 'wetland';

interface TileInfo {
  biome: Biome;
  temp: number;
  rain: number;
  rockLayer: RockLayer;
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
          rockLayer: rockLayerAt(x, y, seed),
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
        // — Slope + hillshade. The gradient of the elevation
        // field, sampled one sub-cell either side; the hillshade
        // lights slopes facing north-west and darkens the
        // opposite faces, so mountains get form instead of a
        // flat fill. Fixed NW light, kept subtle so it never
        // fights the day/night overlay (which darkens the whole
        // canvas at night on top of it). —
        const h = 1 / SUB;
        const gx = (bilerp(elev, fx - x0 + h, fy - y0) - bilerp(elev, fx - x0 - h, fy - y0)) / (2 * h);
        const gy = (bilerp(elev, fx - x0, fy - y0 + h) - bilerp(elev, fx - x0, fy - y0 - h)) / (2 * h);
        const slope = Math.hypot(gx, gy);
        const k = 16; // vertical exaggeration for the shading
        const nx = (-gx * k) / Math.hypot(gx * k, gy * k, 1);
        const ny = (-gy * k) / Math.hypot(gx * k, gy * k, 1);
        const nz = 1 / Math.hypot(gx * k, gy * k, 1);
        const diffuse = Math.max(0, nx * -0.55 + ny * -0.55 + nz * 0.62);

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
            cls = this.landClass(tile, e, slope, fx, fy, seed, nearWater);
          }
        } else if (e < SEA_LEVEL) {
          cls = e < SEA_LEVEL - 0.07 ? 'water' : 'shallow';
        } else {
          cls = this.landClass(tile, e, slope, fx, fy, seed, nearWater);
        }

        // Hillshade, blended in only where the ground actually
        // slopes: flat grass keeps its exact palette colours
        // (the probe pins them), steep ground gets lit/shadow
        // faces. Slope here is elevation change per tile.
        const shadeAmt = clamp01((slope - 0.02) / 0.04);
        const shade = 1 + (0.62 + 0.55 * diffuse - 1) * shadeAmt;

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
          r *= elevShade * shade;
          g *= elevShade * shade;
          b *= elevShade * shade;
          detail = 1;
        } else if (cls === 'sand') {
          [r, g, b] = hexRgb(FLAT_COLORS.sand);
          r *= elevShade * shade;
          g *= elevShade * shade;
          b *= elevShade * shade;
          detail = 2;
        } else if (cls === 'dirt') {
          [r, g, b] = hexRgb(FLAT_COLORS.dirt);
          r *= elevShade * shade;
          g *= elevShade * shade;
          b *= elevShade * shade;
          detail = 6;
        } else if (cls === 'snow') {
          // Patchy snow: rock breaks through in broad drifts,
          // never a flat white sheet. The patch field is
          // low-frequency so the rock shows in patches several
          // tiles across, and a slow drift field shades the snow
          // in broad swaths instead of per-pixel static.
          const patch = fbm(fx * 0.035 + 13, fy * 0.035 + 5, seed ^ 0x5a09, 2);
          const drift = 0.9 + 0.2 * fbm(fx * 0.02 + 31, fy * 0.02 + 17, seed ^ 0xd917, 2);
          const snowShade = 1 + (0.62 + 0.55 * diffuse - 1) * clamp01((slope - 0.008) / 0.03);
          if (patch < 0.42) {
            [r, g, b] = hexRgb(ROCK_TONES[tile.rockLayer]);
            r *= elevShade * snowShade;
            g *= elevShade * snowShade;
            b *= elevShade * snowShade;
            detail = 6;
          } else {
            const base = SNOW_SHADES[Math.floor(hash2(sx, sy, seed ^ 0x5a0) * 3) % 3];
            [r, g, b] = hexRgb(base);
            r *= elevShade * snowShade * drift;
            g *= elevShade * snowShade * drift;
            b *= elevShade * snowShade * drift;
            detail = 3;
          }
        } else if (cls === 'rock') {
          // Strata: rock tone by layer, with bands following the
          // elevation contours, and dark scree on steep faces.
          [r, g, b] = hexRgb(ROCK_TONES[tile.rockLayer]);
          const band = Math.sin(e * 55 + fbm(fx * 0.1 + 4, fy * 0.1 + 9, seed ^ 0x57a7, 2) * 5);
          const bandF = band > 0.6 ? 1.13 : band < -0.6 ? 0.88 : 1;
          const screeF = slope > 0.08 ? 0.82 : 1;
          r *= elevShade * shade * bandF * screeF;
          g *= elevShade * shade * bandF * screeF;
          b *= elevShade * shade * bandF * screeF;
          detail = 6;
        } else if (cls === 'wetland') {
          const base = season === 2 ? '#8a7a3a' : season === 3 ? '#7a8a72' : '#5d8a4a';
          [r, g, b] = hexRgb(base);
          r *= elevShade * shade;
          g *= elevShade * shade;
          b *= elevShade * shade;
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
            // Snow dithers gently: full-contrast speckle on
            // near-white reads as TV static at zoom 2.
            if (detail === 3) {
              if (f < 1) f = 0.95;
              else if (f > 1) f = 1.04;
            }
            let cr = rr * f;
            let cg = gg * f;
            let cb = bb * f;
            // Detail pixels, placed by cheap per-pixel hashes.
            if (detail === 1) {
              // Grass blades: darker or lighter strokes; plus
              // fallen leaves, tiny wildflowers and small stones
              // scattered through the grass — the ground reads
              // as a living floor, not a flat fill.
              if (h < 0.05) {
                cr *= 0.72;
                cg *= 0.72;
                cb *= 0.72;
              } else if (h > 0.96) {
                cr *= 1.18;
                cg *= 1.18;
                cb *= 1.18;
              } else if (h >= 0.10 && h < 0.115) {
                // Fallen leaf: warm tan dot.
                cr = 178; cg = 144; cb = 78;
              } else if (h >= 0.115 && h < 0.125) {
                // Wildflower: tiny blue or white dot.
                if (hash2(px0 + px + 7, py0 + py, seed ^ 0xde72) < 0.5) { cr = 122; cg = 152; cb = 232; }
                else { cr = 240; cg = 240; cb = 235; }
              } else if (h >= 0.125 && h < 0.135) {
                // Small stone: grey dot.
                cr = 140; cg = 140; cb = 145;
              }
            } else if (detail === 2) {
              // Sand ripples: faint horizontal bands.
              if ((py0 + py) % 6 === 0 && h < 0.6) {
                cr *= 1.07;
                cg *= 1.07;
                cb *= 1.07;
              }
            } else if (detail === 3) {
              // Snow flecks: rare, pale, close to snow white —
              // the old bright blue dots read as TV static.
              if (h < 0.03) {
                cr = 214;
                cg = 224;
                cb = 234;
              }
            } else if (detail === 4) {
              // Water sparkle: bright white shimmer.
              if (h < 0.015) {
                cr = 235;
                cg = 245;
                cb = 250;
              }
            } else if (detail === 5) {
              // Wetland water flecks, teal now.
              if (h < 0.08) {
                cr = 62;
                cg = 148;
                cb = 140;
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

    // Static props baked into the ground: boulders, sparse and
    // varied — one per rock tile stamped a boulder on EVERY rock
    // tile in a perfect grid, which is what made mountains read
    // as a cobbled pavement. Now only ~1 in 6 rock tiles gets
    // one, at 0.7–1.7× scale and randomly flipped, plus a few
    // scree boulders at the mountain foot.
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        const t = world.tileAt(x, y);
        const drawBoulder = (jx: number, jy: number, scale: number, flip: boolean): void => {
          const sp = sprites.rock[Math.floor(hash2(x, y, seed ^ 0x90c) * 3) % 3];
          const w = sp.w * scale;
          const h = sp.h * scale;
          if (flip) {
            ctx.save();
            ctx.translate(tx * TILE + TILE / 2 + jx, ty * TILE + TILE - h / 2 + jy);
            ctx.scale(-1, 1);
            ctx.drawImage(sp.c, -w / 2, -h / 2, w, h);
            ctx.restore();
          } else {
            ctx.drawImage(sp.c, tx * TILE + TILE / 2 - w / 2 + jx, ty * TILE + TILE - h + jy, w, h);
          }
        };
        if (t === 'rock') {
          if (hash2(x, y, seed ^ 0x90c9) >= 0.16) continue;
          const scale = 0.7 + hash2(x, y, seed ^ 0x90d) * 1.0;
          const jx = (hash2(x, y, seed ^ 0x90e) - 0.5) * 14;
          const jy = (hash2(x, y, seed ^ 0x90f) - 0.5) * 10;
          drawBoulder(jx, jy, scale, hash2(x, y, seed ^ 0x90ca) < 0.5);
        } else if ((t === 'grass' || t === 'dirt') && world.elevation(x, y) > 0.68) {
          // Scree boulder at the mountain foot.
          if (hash2(x, y, seed ^ 0x90cb) >= 0.05) continue;
          const scale = 0.6 + hash2(x, y, seed ^ 0x90d) * 0.7;
          const jx = (hash2(x, y, seed ^ 0x90e) - 0.5) * 12;
          const jy = (hash2(x, y, seed ^ 0x90f) - 0.5) * 8;
          drawBoulder(jx, jy, scale, hash2(x, y, seed ^ 0x90ca) < 0.5);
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

    // Bank life and forest floor: reeds and small grey rocks
    // along the water's edge, mushrooms and ferns on forest
    // grass. Baked once per chunk like the boulders — no
    // per-frame cost.
    for (let ty = 0; ty < CHUNK_TILES; ty++) {
      for (let tx = 0; tx < CHUNK_TILES; tx++) {
        const x = x0 + tx;
        const y = y0 + ty;
        const t = world.tileAt(x, y);
        const jx = (hash2(x, y, seed ^ 0xb1) - 0.5) * 16;
        const jy = (hash2(x, y, seed ^ 0xb2) - 0.5) * 12;
        if (t === 'grass' || t === 'sand') {
          // Bank? Any neighbour water or shallow.
          let bank = false;
          for (let dy = -1; dy <= 1 && !bank; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nt = world.tileAt(x + dx, y + dy);
              if (nt === 'water' || nt === 'shallow') { bank = true; break; }
            }
          }
          if (bank) {
            const rh = hash2(x, y, seed ^ 0x9eed);
            if (rh < 0.3) {
              // Reeds: thin vertical strokes at the water's edge.
              const n = 2 + Math.floor(hash2(x, y, seed ^ 0x9ee) * 3);
              for (let i = 0; i < n; i++) {
                const rx = tx * TILE + 6 + hash2(x * 3 + i, y, seed ^ 0x9ef) * 20;
                const hgt = 8 + hash2(x + i, y + i, seed ^ 0x9f1) * 8;
                ctx.fillStyle = i % 2 === 0 ? '#4a7a3a' : '#5d9148';
                ctx.fillRect(rx, ty * TILE + 26 - hgt, 2, hgt);
              }
            } else if (rh < 0.45) {
              // Small grey rock on the bank.
              const sp = sprites.rock[Math.floor(hash2(x, y, seed ^ 0x90c) * 3) % 3];
              const w = sp.w * 0.45;
              const h = sp.h * 0.45;
              ctx.drawImage(sp.c, tx * TILE + TILE / 2 - w / 2 + jx, ty * TILE + TILE - h + jy, w, h);
            }
          }
        }
        if (t === 'grass') {
          const biome = tiles[ty * CHUNK_TILES + tx].biome;
          if (biome === 'forest' || biome === 'denseForest') {
            const mh = hash2(x, y, seed ^ 0x6a9a);
            if (mh < 0.015) {
              const sp = sprites.mushroom;
              ctx.drawImage(sp.c, tx * TILE + TILE / 2 - sp.w / 2 + jx, ty * TILE + TILE - sp.h + jy, sp.w, sp.h);
            } else if (mh < 0.045) {
              const sp = sprites.fern;
              ctx.drawImage(sp.c, tx * TILE + TILE / 2 - sp.w / 2 + jx, ty * TILE + TILE - sp.h + jy, sp.w, sp.h);
            }
          }
        }
      }
    }

    // Drawn ridge peaks, baked into the ground like the
    // boulders: the same crests the map draws, clustered along
    // the real ridgelines (same placement data, denser and
    // smaller here), lit face west / shaded face east, snowy
    // where cold or very high. The hillshade + strata ground
    // underneath stays as the rocky slope, so a range reads as
    // drawn peaks on real terrain instead of a textured blob.
    // Drawn last so peaks sit on top of boulders, and trees
    // (drawn live, on top of the ground) still overlap peaks
    // that stand behind them.
    for (const p of groundPeaksForChunk(seed, cx, cy)) {
      drawPeakGlyph(
        ctx,
        (p.x - x0) * TILE + TILE / 2,
        (p.y - y0) * TILE + TILE * 0.95,
        p.wTiles * TILE,
        p.hTiles * TILE,
        p.snowy,
        p.warm,
      );
    }
    return canvas;
  }

  /** Land class for a sub-cell above sea level.
   * Snow sticks only to high, GENTLE ground (steep faces show
   * bare rock), and the mountain foot blends into a ragged
   * scree apron of dirt and grass instead of a hard edge —
   * the class follows the sub-cell elevation, not the tile
   * biome, so the boundary wanders naturally. */
  private landClass(
    tile: TileInfo,
    e: number,
    slope: number,
    fx: number,
    fy: number,
    seed: number,
    nearWater: (fx: number, fy: number) => boolean,
  ): GroundClass {
    if (tile.biome === 'beach' || tile.biome === 'desert') return 'sand';
    if (e < SEA_LEVEL + 0.03 && nearWater(fx, fy)) return 'sand';
    // Snowline falls as the air gets colder, with a wobble.
    const snowline = 0.88 - Math.max(0, 0.3 - tile.temp) * 0.25 + (fbm(fx * 0.05 + 21, fy * 0.05 + 8, seed ^ 0x5a11, 2) - 0.5) * 0.04;
    if (tile.biome === 'snow') {
      // Snowfield: gentle high ground is snow, steep faces rock.
      return slope < 0.09 ? 'snow' : 'rock';
    }
    if (tile.biome === 'mountain') {
      if (e >= snowline && slope < 0.09) return 'snow';
      if (e < 0.78) {
        // Scree apron at the mountain foot.
        const patch = fbm(fx * 0.12 + 31, fy * 0.12 + 17, seed ^ 0xd127, 2);
        return patch > 0.45 ? 'dirt' : 'grass';
      }
      return 'rock';
    }
    if (tile.biome === 'wetland') return 'wetland';
    // Scree wash on steep high ground below the mountain line.
    if (e > 0.68 && slope > 0.06) {
      const patch = fbm(fx * 0.12 + 31, fy * 0.12 + 17, seed ^ 0xd127, 2);
      if (patch > 0.6) return 'dirt';
    }
    if (tile.biome === 'grassland' && tile.rain < 0.36) {
      const dirt = fbm(fx * 0.06 + 31, fy * 0.06 + 17, seed ^ 0xd127, 2);
      if (dirt > 0.56) return 'dirt';
    }
    return 'grass';
  }
}
