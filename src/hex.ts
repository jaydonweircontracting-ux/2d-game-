// hex.ts — Hexagonal + isometric VIEW over the square-grid world.
//
// The sim stays square (coordinates are law): every tile (tx, ty) is
// one hex visually. This module is pure geometry + per-hex data
// colours — no DOM, no canvas, no sim state — so the seed test can
// prove the view changes nothing about the world, and the probe can
// check rotation invariants through it.
//
// Layout: pointy-top axial hexes, axial (q, r) = (tx, ty). One hex
// per tile, circumradius 20px at zoom 1, so a hex is about a tile
// wide. The camera rotates the plane (any angle; the HUD steps in
// 90°), then the y axis is squashed 0.58 for the oblique ¾
// isometric look. Extrusion is a pure function of elevation —
// mountains rise, ocean sinks — the diorama look from
// hexagonal.earth, over our own procedural world.

import { SEA_LEVEL, elevationAt, biomeAt, type Biome } from './world';
import { windAt } from './wind';

/** Isometric squash: the rotated plane's y is compressed this much. */
export const HEX_SQUASH = 0.58;
/** Hex circumradius in px at zoom 1 (a hex is ~a tile wide). */
export const HEX_SIZE_1 = 20;
/** Globe hex cell radius, in tiles. */
export const GLOBE_HEX_TILES = 16;
/** Tiles from the globe's centre to its limb (same as main.ts). */
export const GLOBE_HALF = 256;

export function hexSize(zoom: number): number {
  return HEX_SIZE_1 * zoom;
}

const SQRT3 = Math.sqrt(3);

/** Axial (q, r) -> plane coords at a given hex size. */
export function axialToPlane(q: number, r: number, size: number): { x: number; y: number } {
  return { x: size * SQRT3 * (q + r / 2), y: size * 1.5 * r };
}

/** Plane coords -> fractional axial (q, r). */
export function planeToAxial(x: number, y: number, size: number): { q: number; r: number } {
  const r = y / (1.5 * size);
  const q = x / (SQRT3 * size) - r / 2;
  return { q, r };
}

/** Round fractional axial coords to the nearest hex (cube rounding). */
export function hexRound(q: number, r: number): { q: number; r: number } {
  const x = q;
  const z = r;
  const y = -x - z;
  let rx = Math.round(x);
  let ry = Math.round(y);
  let rz = Math.round(z);
  const dx = Math.abs(rx - x);
  const dy = Math.abs(ry - y);
  const dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return { q: rx, r: rz };
}

/** The six axial neighbours of a tile, in a fixed order. */
export function hexNeighbors(tx: number, ty: number): Array<{ x: number; y: number }> {
  return [
    { x: tx + 1, y: ty },
    { x: tx + 1, y: ty - 1 },
    { x: tx, y: ty - 1 },
    { x: tx - 1, y: ty },
    { x: tx - 1, y: ty + 1 },
    { x: tx, y: ty + 1 },
  ];
}

export interface HexView {
  cam: { x: number; y: number };
  zoom: number;
  rotRad: number;
  viewW: number;
  viewH: number;
}

/** Screen centre of a tile's hex, plus the sort depth (rotated
 * plane y — larger is nearer the viewer, drawn later). */
export function hexTileToScreen(
  tx: number,
  ty: number,
  v: HexView,
): { x: number; y: number; depth: number } {
  const size = hexSize(v.zoom);
  const c = axialToPlane(v.cam.x, v.cam.y, size);
  const p = axialToPlane(tx, ty, size);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  const cos = Math.cos(v.rotRad);
  const sin = Math.sin(v.rotRad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return { x: v.viewW / 2 + rx, y: v.viewH / 2 + ry * HEX_SQUASH, depth: ry };
}

/** The tile whose hex contains a screen point — the inverse of
 * hexTileToScreen. */
export function hexScreenToTile(sx: number, sy: number, v: HexView): { x: number; y: number } {
  const size = hexSize(v.zoom);
  const c = axialToPlane(v.cam.x, v.cam.y, size);
  const rx = sx - v.viewW / 2;
  const ry = (sy - v.viewH / 2) / HEX_SQUASH;
  const cos = Math.cos(v.rotRad);
  const sin = Math.sin(v.rotRad);
  const dx = rx * cos + ry * sin;
  const dy = -rx * sin + ry * cos;
  const a = planeToAxial(c.x + dx, c.y + dy, size);
  const h = hexRound(a.q, a.r);
  return { x: h.q, y: h.r };
}

/** A screen drag (dx, dy px) as a tile-space camera delta, so
 * panning follows the rotated hex plane instead of the square one. */
export function hexScreenDeltaToTile(dx: number, dy: number, v: HexView): { x: number; y: number } {
  const size = hexSize(v.zoom);
  const rx = dx;
  const ry = dy / HEX_SQUASH;
  const cos = Math.cos(v.rotRad);
  const sin = Math.sin(v.rotRad);
  // Screen delta -> plane delta (inverse rotation), then plane
  // delta -> axial delta.
  const px = rx * cos + ry * sin;
  const py = -rx * sin + ry * cos;
  const a = planeToAxial(px, py, size);
  return { x: a.q, y: a.r };
}

/** The six corners of a tile's hex in screen space, at a given
 * column lift (px up from the base plane — elevation extrusion). */
export function hexCorners(
  tx: number,
  ty: number,
  v: HexView,
  liftPx: number,
): Array<{ x: number; y: number }> {
  const size = hexSize(v.zoom);
  const centre = hexTileToScreen(tx, ty, v);
  const cos = Math.cos(v.rotRad);
  const sin = Math.sin(v.rotRad);
  const out: Array<{ x: number; y: number }> = [];
  for (let k = 0; k < 6; k++) {
    const a = ((30 + 60 * k) * Math.PI) / 180;
    const vx = size * Math.cos(a);
    const vy = size * Math.sin(a);
    const rvx = vx * cos - vy * sin;
    const rvy = vx * sin + vy * cos;
    out.push({ x: centre.x + rvx, y: centre.y + rvy * HEX_SQUASH - liftPx });
  }
  return out;
}

/** Column height in px at zoom 1 for a tile's elevation: land
 * rises above the base plane, water sits 2px below it (sunk).
 * Mountains cap at 18px so a peak never towers over the UI. */
export function hexColumnHeight(elev: number): number {
  if (elev < SEA_LEVEL) return -2;
  return Math.min(18, Math.max(0, (elev - SEA_LEVEL) * 30));
}

// — Per-hex data layers (the hexagonal.earth overlays, over data
// the sim already computes). Colours are pure functions of the
// world + a terrain-colour callback the renderer supplies, so the
// seed test can check them without a canvas. —

export type HexLayer = 'terrain' | 'elevation' | 'biome' | 'rivers' | 'wind';

export const HEX_LAYERS: HexLayer[] = ['terrain', 'elevation', 'biome', 'rivers', 'wind'];

export const HEX_LAYER_LABEL: Record<HexLayer, string> = {
  terrain: 'Terrain',
  elevation: 'Elevation',
  biome: 'Biome',
  rivers: 'Rivers',
  wind: 'Wind',
};

/** Biome palette for the biome layer (our own colours, matching
 * the ground view's greens/tans/whites at a glance). */
export const BIOME_COLOR: Record<Biome, string> = {
  ocean: '#1d6f8e',
  lake: '#3f8fd2',
  beach: '#e0cd9a',
  grassland: '#63a844',
  forest: '#2f7a33',
  denseForest: '#1e5c26',
  desert: '#d9b96a',
  tundra: '#9fb3a4',
  snow: '#eef2f5',
  mountain: '#8a7f72',
  wetland: '#4d8a6a',
};

function rgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix3(c1: [number, number, number], c2: [number, number, number], t: number): string {
  return rgb(lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t));
}

function dim(c: [number, number, number], f: number): string {
  return rgb(c[0] * f, c[1] * f, c[2] * f);
}

export interface HexColorDeps {
  seed: number;
  /** Seconds of wind time (deterministic per seed + moment). */
  tSec: number;
  /** The renderer's terrain colour for a tile (its own palette). */
  terrainRgb: (tx: number, ty: number) => [number, number, number];
  riverAt: (tx: number, ty: number) => boolean;
}

/** Fill colour (+ optional wind arrow angle, radians) for one hex
 * under a data layer. Deterministic per seed: same inputs, same
 * colour, every time. */
export function hexLayerColor(
  layer: HexLayer,
  tx: number,
  ty: number,
  deps: HexColorDeps,
): { fill: string; arrow?: number } {
  const base = deps.terrainRgb(tx, ty);
  if (layer === 'terrain') return { fill: rgb(base[0], base[1], base[2]) };
  if (layer === 'rivers') {
    return deps.riverAt(tx, ty) ? { fill: '#3f8fd2' } : { fill: dim(base, 0.45) };
  }
  if (layer === 'wind') {
    const w = windAt(deps.seed, deps.tSec);
    return { fill: dim(base, 0.75), arrow: w.dir };
  }
  const elev = elevationAt(tx, ty, deps.seed);
  if (layer === 'elevation') {
    if (elev < SEA_LEVEL) {
      const d = Math.max(0, Math.min(1, (SEA_LEVEL - elev) / 0.25));
      return { fill: mix3([38, 110, 145], [10, 40, 70], d) };
    }
    const t = Math.max(0, Math.min(1, (elev - SEA_LEVEL) / 0.6));
    if (t < 0.35) return { fill: mix3([46, 110, 52], [99, 140, 66], t / 0.35) };
    if (t < 0.65) return { fill: mix3([99, 140, 66], [176, 148, 106], (t - 0.35) / 0.3) };
    if (t < 0.9) return { fill: mix3([176, 148, 106], [128, 122, 112], (t - 0.65) / 0.25) };
    return { fill: mix3([128, 122, 112], [238, 242, 245], (t - 0.9) / 0.1) };
  }
  // biome
  return { fill: BIOME_COLOR[biomeAt(tx, ty, deps.seed)] };
}

// — Hex globe: the planet itself as hexagonal tiles. Cells are
// fixed in WORLD tile space (axial centres every GLOBE_HEX_TILES
// tiles), so they rotate with the globe as the camera moves —
// never a screen-space overlay. —

/** All hex-cell centres covering the hemisphere around a centre
 * tile (plus a margin), in world-tile axial coords. */
export function globeHexCells(
  cx: number,
  cy: number,
  cellTiles: number = GLOBE_HEX_TILES,
): Array<{ q: number; r: number; x: number; y: number }> {
  const out: Array<{ q: number; r: number; x: number; y: number }> = [];
  const span = Math.ceil((GLOBE_HALF + cellTiles) / cellTiles);
  const ci = Math.round(cx / cellTiles);
  const cj = Math.round(cy / cellTiles);
  for (let j = cj - span; j <= cj + span; j++) {
    for (let i = ci - span; i <= ci + span; i++) {
      const x = i * cellTiles;
      const y = j * cellTiles;
      if (Math.abs(x - cx) > GLOBE_HALF + cellTiles * 2) continue;
      if (Math.abs(y - cy) > GLOBE_HALF + cellTiles * 2) continue;
      out.push({ q: i, r: j, x, y });
    }
  }
  return out;
}

/** The six corner tiles of a globe hex cell (float tiles — the
 * corners are projected through the sphere, so they foreshorten
 * correctly near the limb). */
export function globeHexCorners(
  cx: number,
  cy: number,
  cellTiles: number = GLOBE_HEX_TILES,
): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let k = 0; k < 6; k++) {
    const a = ((30 + 60 * k) * Math.PI) / 180;
    const px = cellTiles * Math.cos(a);
    const py = cellTiles * Math.sin(a);
    const rOff = py / 1.5;
    const qOff = px / SQRT3 - rOff / 2;
    out.push({ x: cx + qOff, y: cy + rOff });
  }
  return out;
}

/** Longitude/latitude of a world tile relative to a globe centre
 * (the same mapping the pixel globe bake uses). */
export function globeLonLat(
  wx: number,
  wy: number,
  baked: { x: number; y: number },
): { lon: number; lat: number } {
  return {
    lon: ((wx - baked.x) / GLOBE_HALF) * (Math.PI / 2),
    lat: ((wy - baked.y) / GLOBE_HALF) * (Math.PI / 2),
  };
}

/** Forward orthographic projection of a world tile onto the
 * planet disc — the mirror of planetTileAt's inverse. Returns
 * null past the limb (labels and hexes never sit on the
 * starfield). `facing` is 1 at the disc centre, 0 at the limb. */
export function globeProject(
  wx: number,
  wy: number,
  baked: { x: number; y: number },
  R: number,
  viewW: number,
  viewH: number,
  residual: { x: number; y: number },
): { x: number; y: number; facing: number } | null {
  const { lon, lat } = globeLonLat(wx, wy, baked);
  if (Math.abs(lon) > 1.2 || Math.abs(lat) > 1.05) return null;
  const sx = viewW / 2 + R * Math.sin(lon) * Math.cos(lat) + residual.x;
  const sy = viewH / 2 - R * Math.sin(lat) + residual.y;
  if (Math.hypot(sx - viewW / 2, sy - viewH / 2) > R * 0.92) return null;
  return { x: sx, y: sy, facing: Math.cos(lat) * Math.cos(lon) };
}
