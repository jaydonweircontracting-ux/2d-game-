// mapMountains.ts — hand-drawn ridge-style mountains for the
// flat world map.
//
// The ground view already renders real ranges (crest lines,
// hillshade, strata). The map used to paint mountain tiles as
// flat rock/snow rectangles — blobs. This module replaces them
// with clustered triangular peaks in the style of hand-drawn
// fantasy maps: a lit face and a shaded face, an ink outline,
// ridge lines joining peaks along a range, snowy white-grey
// peaks where it is cold or very high, brown/tan peaks where
// it is temperate. Peaks sit only where the generated data says
// a mountain is (mountainStrength / elevation), clustered into
// ranges along the real ridges, never decorative mountains on
// flat land. Placement is a pure function of (seed, window), so
// the same seed always draws the same ranges and a different
// seed draws different ones.

import {
  elevationAt,
  mountainStrength,
  temperatureAt,
  hash2,
} from './world';

export interface MapPeak {
  /** Tile coordinates of the peak. */
  x: number;
  y: number;
  /** Peak width in tiles (glyph spans several map tiles). */
  wTiles: number;
  /** Peak height in tiles. */
  hTiles: number;
  /** White-grey snowy peak (cold or very high) vs brown/tan. */
  snowy: boolean;
  /** Warm/dry tone (tan) vs temperate brown. Only when !snowy. */
  warm: boolean;
  /** 0 tall, 1 wide, 2 squat — seeded per peak. */
  variant: number;
  /** Foothill satellite of a bigger peak (smaller, lower gate). */
  satellite: boolean;
}

// — Palette: the references' brown ranges and grey snowy ones. —
export const PEAK_BROWN = { lit: '#b08d5e', shade: '#6f5138', outline: '#4a3524' };
export const PEAK_TAN = { lit: '#c2a06b', shade: '#8a6b42', outline: '#54402a' };
export const PEAK_SNOW = { lit: '#dde3e8', shade: '#93a0a8', outline: '#4d565e', cap: '#f4f7f8' };

/** A tile counts as a mountain crest for peak placement. The
 * biome gate is e >= 0.82 && ms > 0.18; peaks use a slightly
 * wider gate so crest tiles just inside a range count too. */
const PEAK_MS = 0.2;
const PEAK_ELEV = 0.8;
/** Foothill satellites only need a weak mountain signal. */
const SATELLITE_MS = 0.06;
/** Ridge links join peaks this close (tiles) with mountain
 * signal at the midpoint. */
const RIDGE_LINK = 13;
const RIDGE_MID_MS = 0.08;

export interface PeakOpts {
  /** Local-maximum cell size (tiles). */
  cell: number;
  /** Minimum peak spacing (tiles). */
  minSep: number;
  /** Peak width in tiles: base + ms * per. */
  wBase: number;
  wPer: number;
  /** Satellite offset range (tiles): [min, min+span]. */
  satDist: [number, number];
  /** Foothill satellites need this elevation too (0 = no gate:
   * on the map, small peaks fading into green read as
   * foothills; on the ground, a triangle on a grassy hill
   * would spoil the hills, so the ground gates them to rock). */
  satElev: number;
}

/** Map defaults: few big glyphs, several tiles wide. */
const MAP_OPTS: PeakOpts = { cell: 6, minSep: 5, wBase: 3.5, wPer: 9, satDist: [4, 2.5], satElev: 0 };
/** Ground defaults: denser, smaller peaks — about 1.5–2 tiles
 * wide, so a range reads as a cluster of drawn peaks at
 * ground zoom instead of lone giants. */
const GROUND_OPTS: PeakOpts = { cell: 3, minSep: 3, wBase: 1.1, wPer: 2.2, satDist: [2, 1], satElev: 0.75 };

/**
 * All peaks (plus foothill satellites) for one map window.
 * Pure function of (seed, ox, oy, tiles): deterministic.
 * Local-maximum cells are anchored to absolute tile coords,
 * so the same crest is a peak in the map window and in the
 * ground chunk that contains it — both views agree.
 */
export function peaksForWindow(
  seed: number,
  ox: number,
  oy: number,
  tiles: number,
  opts: PeakOpts = MAP_OPTS,
): MapPeak[] {
  // 1. Local maxima of mountainStrength, one per cell.
  const best = new Map<string, { x: number; y: number; ms: number }>();
  for (let y = oy; y < oy + tiles; y++) {
    for (let x = ox; x < ox + tiles; x++) {
      const ms = mountainStrength(x, y, seed);
      if (ms <= PEAK_MS || elevationAt(x, y, seed) < PEAK_ELEV) continue;
      const key = `${Math.floor(x / opts.cell)},${Math.floor(y / opts.cell)}`;
      const cur = best.get(key);
      if (!cur || ms > cur.ms) best.set(key, { x, y, ms });
    }
  }
  // 2. Greedy thinning: strongest first, keep ≥ minSep apart,
  // so peaks cluster along crests instead of a uniform sprinkle.
  const cands = [...best.values()].sort((a, b) => b.ms - a.ms);
  const peaks: MapPeak[] = [];
  for (const c of cands) {
    let tooClose = false;
    for (const p of peaks) {
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      if (dx * dx + dy * dy < opts.minSep * opts.minSep) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    peaks.push(peakAt(c.x, c.y, c.ms, seed, false, opts));
  }
  // 3. Foothill satellites: 1–2 smaller peaks beside each big
  // one, where the mountain signal still reaches. They make a
  // range read as a range instead of lone triangles.
  const sats: MapPeak[] = [];
  for (const p of peaks) {
    const n = 1 + Math.floor(hash2(p.x, p.y, seed ^ 0x5a7) * 2);
    for (let i = 0; i < n; i++) {
      const h = hash2(p.x * 3 + i, p.y * 3 + i, seed ^ 0x5a8);
      const ang = h * Math.PI * 2;
      const dist = opts.satDist[0] + hash2(p.x + i, p.y - i, seed ^ 0x5a9) * opts.satDist[1];
      const sx = Math.round(p.x + Math.cos(ang) * dist);
      const sy = Math.round(p.y + Math.sin(ang) * dist * 0.7);
      if (sx < ox || sx >= ox + tiles || sy < oy || sy >= oy + tiles) continue;
      if (mountainStrength(sx, sy, seed) <= SATELLITE_MS) continue;
      if (elevationAt(sx, sy, seed) < opts.satElev) continue;
      let clash = false;
      for (const q of [...peaks, ...sats]) {
        const dx = q.x - sx;
        const dy = q.y - sy;
        if (dx * dx + dy * dy < 9) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      const sat = peakAt(sx, sy, mountainStrength(sx, sy, seed), seed, true, opts);
      sat.wTiles *= 0.45;
      sat.hTiles *= 0.45;
      sats.push(sat);
    }
  }
  return [...peaks, ...sats];
}

/** Peaks for one ground chunk — same ridges as the map, denser
 * and smaller, baked into the chunk canvas. */
export function groundPeaksForChunk(seed: number, cx: number, cy: number): MapPeak[] {
  return peaksForWindow(seed, cx * 16, cy * 16, 16, GROUND_OPTS);
}

function peakAt(x: number, y: number, ms: number, seed: number, satellite: boolean, opts: PeakOpts): MapPeak {
  const e = elevationAt(x, y, seed);
  const temp = temperatureAt(x, y, seed);
  const variant = Math.floor(hash2(x, y, seed ^ 0x6a7) * 3) % 3;
  const wTiles = opts.wBase + ms * opts.wPer;
  const hTiles = wTiles * (variant === 0 ? 0.95 : variant === 1 ? 0.75 : 0.62);
  return {
    x,
    y,
    wTiles,
    hTiles,
    snowy: temp < 0.3 || e >= 0.93,
    warm: temp > 0.62,
    variant,
    satellite,
  };
}

/** Ridge links between peaks: pairs close enough that the
 * mountain signal continues between them. Drawn as lines
 * under the peaks so a range reads as one connected ridge. */
export function ridgeLinks(seed: number, peaks: MapPeak[]): Array<[MapPeak, MapPeak]> {
  const links: Array<[MapPeak, MapPeak]> = [];
  for (let i = 0; i < peaks.length; i++) {
    let bestJ = -1;
    let bestD = Infinity;
    for (let j = 0; j < peaks.length; j++) {
      if (i === j) continue;
      const dx = peaks[j].x - peaks[i].x;
      const dy = peaks[j].y - peaks[i].y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < RIDGE_LINK && d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    if (bestJ < 0) continue;
    const a = peaks[i];
    const b = peaks[bestJ];
    const mx = Math.floor((a.x + b.x) / 2);
    const my = Math.floor((a.y + b.y) / 2);
    if (mountainStrength(mx, my, seed) <= RIDGE_MID_MS) continue;
    // One link per pair, whichever direction we meet it first.
    if (links.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) continue;
    links.push([a, b]);
  }
  return links;
}

/** Draw all peaks for a map window onto the map canvas. */
export function drawMapPeaks(
  ctx: CanvasRenderingContext2D,
  seed: number,
  peaks: MapPeak[],
  ox: number,
  oy: number,
  scale: number,
): void {
  // Ridge lines first, under the peaks.
  ctx.lineWidth = 1;
  for (const [a, b] of ridgeLinks(seed, peaks)) {
    const ax = (a.x - ox) * scale + scale / 2;
    const ay = (a.y - oy) * scale + scale * 0.95;
    const bx = (b.x - ox) * scale + scale / 2;
    const by = (b.y - oy) * scale + scale * 0.95;
    const mx = (ax + bx) / 2;
    const my = Math.min(ay, by) - Math.abs(bx - ax) * 0.12 - 1;
    ctx.strokeStyle = '#5d4630';
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(mx, my);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  // Peaks, small ones first so big massifs overlap them.
  const sorted = [...peaks].sort((a, b) => a.wTiles - b.wTiles);
  for (const p of sorted) drawPeak(ctx, p, ox, oy, scale);
}

/** One hand-drawn triangular peak at pixel coordinates: lit
 * face left, shaded face right, ink outline, snow cap when
 * snowy. Shared by the map glyphs and the ground-view peaks,
 * so both views draw the same mountain in the same style. */
export function drawPeakGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  baseY: number,
  w: number,
  h: number,
  snowy: boolean,
  warm: boolean,
): void {
  const pal = snowy ? PEAK_SNOW : warm ? PEAK_TAN : PEAK_BROWN;
  // Soft ground shadow so the peak sits on the land.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.beginPath();
  ctx.ellipse(cx, baseY + 1, w * 0.42, Math.max(1.5, w * 0.04), 0, 0, Math.PI * 2);
  ctx.fill();
  // Lit face (west) and shaded face (east).
  ctx.fillStyle = pal.lit;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, baseY);
  ctx.lineTo(cx, baseY - h);
  ctx.lineTo(cx, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = pal.shade;
  ctx.beginPath();
  ctx.moveTo(cx, baseY - h);
  ctx.lineTo(cx + w / 2, baseY);
  ctx.lineTo(cx, baseY);
  ctx.closePath();
  ctx.fill();
  // Snow cap on the apex, slightly asymmetric like the refs.
  if (snowy) {
    ctx.fillStyle = PEAK_SNOW.cap;
    ctx.beginPath();
    ctx.moveTo(cx, baseY - h);
    ctx.lineTo(cx - w * 0.17, baseY - h * 0.64);
    ctx.lineTo(cx - w * 0.05, baseY - h * 0.72);
    ctx.lineTo(cx + w * 0.06, baseY - h * 0.6);
    ctx.lineTo(cx + w * 0.15, baseY - h * 0.68);
    ctx.closePath();
    ctx.fill();
  }
  // Ink outline around the whole triangle.
  ctx.strokeStyle = pal.outline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, baseY);
  ctx.lineTo(cx, baseY - h);
  ctx.lineTo(cx + w / 2, baseY);
  ctx.closePath();
  ctx.stroke();
}

/** One peak glyph on the map, from tile coords + map scale. */
function drawPeak(
  ctx: CanvasRenderingContext2D,
  p: MapPeak,
  ox: number,
  oy: number,
  scale: number,
): void {
  drawPeakGlyph(
    ctx,
    (p.x - ox) * scale + scale / 2,
    (p.y - oy) * scale + scale * 0.95,
    p.wTiles * scale,
    p.hTiles * scale,
    p.snowy,
    p.warm,
  );
}
