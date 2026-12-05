// sprites.ts — procedural pixel-art for The Long Run.
//
// Every sprite is generated in code at load (and rebuilt when the
// season changes), from the same palette the world has always
// used — so the ground, the trees and the minimap all agree.
// No external image assets, nothing copied from the video: the
// look is rebuilt from scratch in the game's own art.
//
// Sprites are drawn on a coarse logical grid (1 logical pixel =
// 2 canvas pixels), so canopies, trunks and rocks read as chunky
// pixel art, not smooth vector blobs. Trees come in 3 seeded
// variants per species, so a forest is never a row of clones.

import { mulberry32 } from './world';
import type { TreeSpecies } from './world';

export type Season = 0 | 1 | 2 | 3;

/** One sprite: a canvas plus its anchor — the point (in canvas
 * pixels) that sits on the tile anchor (trunk base). */
export interface Sprite {
  c: HTMLCanvasElement;
  /** Canvas size in screen pixels (at zoom 1). */
  w: number;
  h: number;
  /** Anchor in canvas pixels: trunk base. */
  ax: number;
  ay: number;
}

export interface SpriteSet {
  trees: Record<TreeSpecies, { seed: Sprite; mature: Sprite[]; dead: Sprite }>;
  tuft: Sprite[];
  bush: Sprite[];
  flower: Sprite[];
  cactus: Sprite;
  crop: Sprite;
  cropGrowing: Sprite;
  /** Dry brown stalks — a dead ground plant. */
  deadStalk: Sprite;
  rock: Sprite[];
  branch: Sprite[];
  /** Red-capped mushroom with white spots (forest floor). */
  mushroom: Sprite;
  /** Arching fern fronds (forest floor). */
  fern: Sprite;
  /** A small wooden hut: log walls, thatch roof, door and a
   * lit window — what people build when they have 5 wood. */
  hut: Sprite;
  /** A granary storehouse: log walls, golden thatch, grain
   * sacks by the door — where a settlement keeps its grain,
   * flour and bread (Milestone 5). */
  granary: Sprite;
  /** A stone furnace: a squat stone kiln with an arched
   * mouth and a chimney — where ore is smelted into ingots
   * (Milestone 6). The mouth is dark when cold; main.ts
   * draws the flame in it when lit. */
  furnace: Sprite;
  /** A stone-and-timber house: grey stone walls under the
   * same thatch roof as a hut — what a bronze or iron tool
   * builds (Milestone 6). */
  stoneHouse: Sprite;
}

// — Palette (the one source of truth; main.ts imports these). —

export const GRASS_SHADES: string[][] = [
  ['#4e9438', '#5fae45', '#3f8a2c'], // spring — fresh green
  ['#3f7d2c', '#4e9a35', '#67b34a'], // summer — deep saturated green
  ['#9a7a30', '#b08a3a', '#c29a4a'], // autumn — dry gold
  ['#9aa88c', '#aab89a', '#8a9a7c'], // winter — pale frost
];

export const SNOW_SHADES = ['#eef2f5', '#e6ecf1', '#dde6ec'];

export const FLAT_COLORS: Record<string, string> = {
  grass: '#4e9a35',
  tree: '#2a6126',
  water: '#1f6f7d', // deep water — pale turquoise, not navy
  shallow: '#3fa8a0', // shallow water / rivers — pale turquoise
  sand: '#d9c27a',
  dirt: '#8a6a44',
  rock: '#8d8d94',
  snow: '#eef2f5',
  wetland: '#5d8a4a',
};

// Canopy colours per species per season (autumn oak/birch vary
// per tree by hash — picked at draw time in main.ts).
export const CANOPY: Record<TreeSpecies, [string, string, string, string]> = {
  oak: ['#33702c', '#2a6126', '#c2702e', '#6b7a5a'],
  birch: ['#84b452', '#74ad40', '#d8b13a', '#7a8a6a'],
  pine: ['#22572c', '#1a4a2c', '#1f4d26', '#26443a'],
  spruce: ['#26582f', '#1e4d2a', '#23512c', '#2c463c'],
  palm: ['#44852e', '#38702a', '#4a7a2a', '#4a6a3a'],
  willow: ['#92ae4e', '#8fae4a', '#c2a13a', '#7a8a5a'],
  // Fruit trees: round canopies like oak, a touch lighter so
  // an orchard reads differently from a wildwood at a glance.
  apple: ['#3f8a34', '#357a2c', '#b8642e', '#6b7a5a'],
  pear: ['#5a9a3a', '#4e8a30', '#c2902e', '#7a8a6a'],
  cherry: ['#b08aa8', '#7aaa58', '#c2702e', '#7a8a6a'],
  plum: ['#4e7a3a', '#42702e', '#a05a4a', '#6b7a5a'],
};
export const AUTUMN_OAK = ['#c2702e', '#b8542e', '#d8a03a'];

/** The brown of dead stalks / dry wood — kept exact: the probe
 * looks for it. */
export const DEAD_BROWN = '#8a6a3a';

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

export function shade(hex: string, f: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgb(${Math.min(255, Math.round(r * f))},${Math.min(255, Math.round(g * f))},${Math.min(255, Math.round(b * f))})`;
}

function rgbStr(r: number, g: number, b: number): string {
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

// — Pixel drawing helpers (U = canvas px per logical pixel). —

const U = 2;

function mkCanvas(lw: number, lh: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = lw * U;
  c.height = lh * U;
  return [c, c.getContext('2d')!];
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x * U, y * U, w * U, h * U);
}

/** Fill every logical pixel whose centre is within radius r of
 * (cx, cy) — a chunky pixel circle. */
function blob(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= cy + r; y++) {
    for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) px(ctx, x, y, 1, 1, color);
    }
  }
}

/** A line of logical pixels from (x0,y0) to (x1,y1), 1px wide. */
function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    px(ctx, x, y, 1, 1, color);
  }
}

function finish(c: HTMLCanvasElement, lw: number, lh: number, ax: number, ay: number): Sprite {
  return { c, w: lw * U, h: lh * U, ax: ax * U, ay: ay * U };
}

// — Trees —

function trunk(ctx: CanvasRenderingContext2D, cx: number, topY: number, botY: number, w: number, color: string, dark: string): void {
  px(ctx, cx - Math.floor(w / 2), topY, w, botY - topY, color);
  px(ctx, cx - Math.floor(w / 2), topY, 1, botY - topY, dark); // shaded side
}

/** Round-canopy tree (oak / birch / willow): trunk + clustered
 * blobs — dark outline, mid fill, light highlight top-left. */
function roundTree(
  season: Season,
  canopy: string,
  trunkColor: string,
  variant: number,
  rng: () => number,
  wide: boolean,
): Sprite {
  const lean = Math.round((rng() - 0.5) * 3);
  const r = (wide ? 13 : 11) + Math.floor(rng() * 3);
  const lw = 34;
  const lh = 38;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 17 + lean;
  const cy = 13;
  const baseY = 34;
  trunk(ctx, cx, cy + 5, baseY, 3, trunkColor, shade(trunkColor, 0.6));
  // Branches peeking out of the canopy.
  line(ctx, cx, cy + 6, cx - 6, cy - 1, shade(trunkColor, 0.7));
  line(ctx, cx, cy + 4, cx + 6, cy - 2, shade(trunkColor, 0.7));
  const dark = shade(canopy, 0.78);
  const light = shade(canopy, 1.22);
  const mid = shade(canopy, 0.92);
  // Multi-lobe canopy: overlapping blobs of different sizes
  // at seeded offsets — the canopy reads as clustered
  // foliage with a scalloped edge and a dark rim, not one
  // flat circle split into a light half and a dark half
  // (at zoom 2–5 that read as a lollipop, and at 5x as a
  // giant flat green blob with no interior at all).
  const lobes: Array<[number, number, number]> = [
    [0, -3, r - 2],
    [-5, 1, r - 3],
    [5, 1, r - 3],
    [-3, 4, r - 4],
    [3, 4, r - 4],
    [0, 1, r - 1],
  ];
  for (const [dx, dy, rr] of lobes) blob(ctx, cx + dx, cy + dy, Math.max(3, rr), dark);
  blob(ctx, cx, cy + 1, r - 1, canopy);
  blob(ctx, cx - 3, cy + 2, Math.max(3, r - 4), mid);
  blob(ctx, cx + 3, cy - 1, Math.max(3, r - 5), mid);
  // Shadow clusters low-right, highlight clusters top-left —
  // the light follows the lobes, not a diagonal half-split.
  blob(ctx, cx + 5, cy + 4, 3, dark);
  blob(ctx, cx + 2, cy + 5, 2, dark);
  blob(ctx, cx - 5, cy - 4, 4, light);
  blob(ctx, cx + 1, cy - 6, 3, light);
  blob(ctx, cx - 2, cy - 2, 2, light);
  if (wide) {
    // Willow: short dark hanging strands at the canopy's
    // lower edge. The old 1px light-yellow strands read as
    // scratches on the canopy — dark, short, with a 1px jog.
    const strandCol = shade(canopy, 0.82);
    for (let i = -2; i <= 2; i++) {
      const len = 3 + Math.floor(rng() * 2);
      const sx0 = cx + i * 5;
      const sy0 = cy + 7;
      px(ctx, sx0, sy0, 1, len, strandCol);
      px(ctx, sx0 + (i % 2 === 0 ? 1 : -1), sy0 + len, 1, 1, strandCol);
    }
  }
  if (season === 3) {
    // Snow cap.
    blob(ctx, cx - 2, cy - r + 2, 4, 'rgba(238, 242, 245, 0.92)');
    blob(ctx, cx + 4, cy - r + 4, 3, 'rgba(238, 242, 245, 0.92)');
  }
  return finish(c, lw, lh, cx, baseY);
}

/** Conifer (pine / spruce): tall conical pine, layered
 * feathery tiers, dark green, brown trunk showing below the
 * lowest tier. Pines are the tall ones (6 tiers); spruce a
 * little shorter (5). Tier edges get ragged 1px needle tips
 * so the layers read feathery, not solid triangles. */
function conifer(
  season: Season,
  canopy: string,
  variant: number,
  rng: () => number,
  tall: boolean,
): Sprite {
  const tiers = tall ? 6 : 5;
  const trunkH = tall ? 9 : 7;
  const lh = tall ? 54 : 46;
  const lw = 30;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 15;
  const topY = 2;
  const baseY = lh - 3;
  const dark = shade(canopy, 0.72);
  const light = shade(canopy, 1.32);
  const tierH = Math.floor((baseY - trunkH - topY) / tiers);
  // Brown trunk first: the tiers overlap its top.
  px(ctx, cx - 1, baseY - trunkH, 3, trunkH, '#5a3d24');
  px(ctx, cx - 1, baseY - trunkH, 1, trunkH, '#3d2a18');
  for (let t = 0; t < tiers; t++) {
    const y0 = topY + t * tierH;
    const half = 3 + t * 2 + Math.floor(rng() * 2);
    for (let row = 0; row < tierH; row++) {
      const w = Math.max(1, half - Math.floor(row * 0.35) + (rng() < 0.3 ? 1 : 0));
      px(ctx, cx - w, y0 + row, w * 2, 1, row < 2 ? dark : canopy);
      // Sunlit edge on the right.
      px(ctx, cx + w - 1, y0 + row, 1, 1, light);
      // Feathery needle tips on the tier edges.
      if (rng() < 0.4) px(ctx, cx - w - 1, y0 + row, 1, 1, row < 2 ? dark : canopy);
      if (rng() < 0.4) px(ctx, cx + w, y0 + row, 1, 1, light);
    }
  }
  if (season === 3) {
    // Snow on the tier tops.
    for (let t = 0; t < tiers; t++) {
      const y0 = topY + t * tierH;
      const half = 3 + t * 2;
      px(ctx, cx - half + 1, y0, half * 2 - 2, 1, 'rgba(238, 242, 245, 0.9)');
    }
  }
  return finish(c, lw, lh, cx, baseY);
}

/** Palm: curved trunk, radiating fronds. */
function palmTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 32;
  const lh = 32;
  const [c, ctx] = mkCanvas(lw, lh);
  const bx = 13;
  const by = 29;
  // Curved trunk: staircase pixels leaning right.
  let tx = bx;
  for (let y = by; y >= 12; y--) {
    px(ctx, tx, y, 2, 1, '#6b4a2b');
    if (y % 4 === 0) tx++;
  }
  const topX = tx + 1;
  const topY = 12;
  const dark = shade(canopy, 0.8);
  // Fronds: arcs drooping out from the crown.
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * (0.08 + i * 0.16);
    const len = 11 + Math.floor(rng() * 3);
    const ex = topX + Math.cos(a) * len;
    const ey = topY - Math.sin(a) * 7 + len * 0.18;
    line(ctx, topX, topY, Math.round(ex), Math.round(ey), i % 2 === 0 ? canopy : dark);
  }
  // Coconuts.
  px(ctx, topX - 1, topY + 1, 1, 1, '#6b4a2b');
  px(ctx, topX + 1, topY + 1, 1, 1, '#6b4a2b');
  return finish(c, lw, lh, bx, by);
}

/** A sprout: two tiny leaves — the seed stage of any plant. */
function sproutSprite(season: Season): Sprite {
  const [c, ctx] = mkCanvas(8, 8);
  const col = season === 3 ? '#7a8a7a' : '#4e9a3a';
  line(ctx, 4, 7, 4, 3, col);
  line(ctx, 4, 4, 2, 2, col);
  line(ctx, 4, 4, 6, 2, col);
  return finish(c, 8, 8, 4, 7);
}

/** A dead tree: bare trunk and dry branches, no canopy. */
function deadTreeSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(16, 24);
  line(ctx, 8, 23, 8, 6, '#5a4028');
  line(ctx, 8, 14, 3, 8, '#5a4028');
  line(ctx, 8, 11, 13, 5, '#5a4028');
  line(ctx, 8, 17, 12, 13, '#6b4a2b');
  return finish(c, 16, 24, 8, 23);
}

// — Ground vegetation, rocks, branches —

function tuftSprite(season: Season, rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(12, 10);
  const col = season === 2 ? '#8a7a3a' : season === 3 ? '#8a9a80' : '#356b26';
  const light = shade(col, 1.25);
  const blades = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < blades; i++) {
    const x = 2 + i * 2 + Math.floor(rng() * 2);
    const h = 4 + Math.floor(rng() * 4);
    const lean = rng() < 0.5 ? -1 : 1;
    line(ctx, x, 9, x + lean, 9 - h, i % 2 === 0 ? col : light);
  }
  return finish(c, 12, 10, 6, 9);
}

function bushSprite(season: Season, rng: () => number, flowering = false): Sprite {
  const [c, ctx] = mkCanvas(16, 12);
  const col = season === 2 ? '#7a5a2a' : '#2a5a26';
  const dark = shade(col, 0.75);
  const light = shade(col, 1.25);
  blob(ctx, 5, 8, 4, dark);
  blob(ctx, 11, 8, 4, dark);
  blob(ctx, 8, 6, 4, col);
  blob(ctx, 6, 5, 2, light);
  if (flowering) {
    // Red and pink blossoms on the round bush.
    blob(ctx, 5, 5, 1, '#e86a8a');
    blob(ctx, 10, 4, 1, '#e85a5a');
    blob(ctx, 12, 7, 1, '#e86a8a');
    blob(ctx, 7, 8, 1, '#e85a5a');
  }
  return finish(c, 16, 12, 8, 11);
}

/** Red-capped mushroom with white spots, cream stem. */
function mushroomSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(10, 10);
  px(ctx, 4, 6, 2, 3, '#e8dcc0'); // stem
  blob(ctx, 5, 5, 4, '#c23a2a'); // red cap
  blob(ctx, 5, 4, 3, '#d84a35');
  px(ctx, 3, 3, 1, 1, '#f2f2f2'); // white spots
  px(ctx, 6, 2, 1, 1, '#f2f2f2');
  px(ctx, 7, 4, 1, 1, '#f2f2f2');
  px(ctx, 4, 5, 1, 1, '#f2f2f2');
  return finish(c, 10, 10, 5, 9);
}

/** Fern: arching fronds drooping out from the base. */
function fernSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(16, 12);
  const col = '#3f7a35';
  const light = shade(col, 1.3);
  const dark = shade(col, 0.75);
  for (let i = -3; i <= 3; i++) {
    const len = 5 + Math.floor(rng() * 4);
    const x0 = 8 + i * 2;
    line(ctx, x0, 11, x0 + i * 2, 11 - len, i % 2 === 0 ? col : light);
    px(ctx, x0 + i * 2, 11 - len, 1, 1, dark);
  }
  return finish(c, 16, 12, 8, 11);
}

const FLOWER_COLS = ['#e86a8a', '#e8d44a', '#f2f2f2', '#a86ae8', '#6a8ae8'];

function flowerSprite(color: string, rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(10, 12);
  const x = 3 + Math.floor(rng() * 4);
  line(ctx, x, 11, x, 5, '#3f7a2e');
  blob(ctx, x, 4, 2, color);
  px(ctx, x, 4, 1, 1, '#e8c84a');
  const x2 = x + (rng() < 0.5 ? -3 : 3);
  line(ctx, x2, 11, x2, 7, '#3f7a2e');
  blob(ctx, x2, 6, 1, color);
  return finish(c, 10, 12, 5, 11);
}

function cactusSprite(): Sprite {
  const [c, ctx] = mkCanvas(12, 16);
  px(ctx, 5, 2, 3, 13, '#3f7a3a');
  px(ctx, 5, 2, 1, 13, '#5a9a4a');
  px(ctx, 2, 8, 3, 2, '#3f7a3a');
  px(ctx, 2, 6, 2, 3, '#3f7a3a');
  px(ctx, 8, 6, 3, 2, '#3f7a3a');
  px(ctx, 9, 4, 2, 3, '#3f7a3a');
  return finish(c, 12, 16, 6, 15);
}

function cropSprite(mature: boolean): Sprite {
  const [c, ctx] = mkCanvas(14, 14);
  const col = mature ? '#d8b13a' : '#5da33f';
  for (let i = -1; i <= 1; i++) {
    const x = 7 + i * 4;
    line(ctx, x, 13, x, mature ? 4 : 7, col);
    if (mature) blob(ctx, x, 3, 1, '#e8c84a');
  }
  return finish(c, 14, 14, 7, 13);
}

/** Dry stalks in the exact dead brown the probe looks for. */
function deadStalkSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(12, 12);
  for (let i = -1; i <= 1; i++) {
    const x = 6 + i * 4;
    line(ctx, x, 11, x + (i === 0 ? 0 : i * 2), 3 + Math.floor(rng() * 2), DEAD_BROWN);
  }
  return finish(c, 12, 12, 6, 11);
}

/** A boulder: irregular grey rock, dark base, light top-left.
 * (The old one was a round dome with a long dark line across
 * it — on snow it read as a face.) */
function rockSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(18, 14);
  const w = 12 + Math.floor(rng() * 4);
  const cx = 9;
  blob(ctx, cx, 9, Math.floor(w / 2), '#8d8d94');
  blob(ctx, cx + 4, 10, 3, '#7d7d84');
  blob(ctx, cx - 2, 7, Math.floor(w / 2) - 2, '#a5a5ac');
  blob(ctx, cx - 3, 5, 2, '#c2c2c8');
  px(ctx, cx - 3, 12, 6, 1, '#6a6a72');
  // Speckles, kept low on the rock: dots in the upper half
  // read as eyes on snow.
  for (let i = 0; i < 4; i++) {
    px(ctx, cx - 5 + Math.floor(rng() * 10), 9 + Math.floor(rng() * 2), 1, 1, '#7d7d84');
  }
  return finish(c, 18, 14, cx, 12);
}

/** A fallen branch: a brown log with twig stubs. */
function branchSprite(rng: () => number): Sprite {
  const [c, ctx] = mkCanvas(18, 6);
  const y = 2 + Math.floor(rng() * 2);
  px(ctx, 2, y, 14, 2, '#6b4a2b');
  px(ctx, 2, y, 14, 1, '#8a6a44');
  px(ctx, 4, y - 1, 1, 1, '#5a4028');
  px(ctx, 11, y - 1, 1, 1, '#5a4028');
  px(ctx, 14, y + 2, 2, 1, '#5a4028');
  return finish(c, 18, 6, 9, y + 2);
}

/** Build the whole sprite set for a season. Deterministic:
 * the same season always builds the same sprites. */
export function makeSprites(season: Season): SpriteSet {
  const trees = {} as SpriteSet['trees'];
  const species: TreeSpecies[] = ['oak', 'birch', 'pine', 'spruce', 'palm', 'willow', 'apple', 'pear', 'cherry', 'plum'];
  for (const sp of species) {
    // Autumn oaks vary per tree, like the old renderer did.
    const canopy =
      season === 2 && sp === 'oak' ? AUTUMN_OAK[0] : CANOPY[sp][season];
    const mature: Sprite[] = [];
    for (let v = 0; v < 3; v++) {
      const vrng = mulberry32(0x7ee5 ^ (season * 7919) ^ (sp.length * 131) ^ (v * 17));
      const vCanopy = season === 2 && sp === 'oak' ? AUTUMN_OAK[v] : canopy;
      if (sp === 'pine' || sp === 'spruce') mature.push(conifer(season, vCanopy, v, vrng, sp === 'pine'));
      else if (sp === 'palm') mature.push(palmTree(season, vCanopy, vrng));
      else if (sp === 'birch') mature.push(roundTree(season, vCanopy, '#e8e4da', v, vrng, false));
      else if (sp === 'willow') mature.push(roundTree(season, vCanopy, '#5a3d24', v, vrng, true));
      else mature.push(roundTree(season, vCanopy, '#6b4a2b', v, vrng, false));
    }
    trees[sp] = {
      seed: sproutSprite(season),
      mature,
      dead: deadTreeSprite(mulberry32(0xdeAd ^ sp.length * 31)),
    };
  }
  return {
    trees,
    tuft: [tuftSprite(season, mulberry32(0x7f7)), tuftSprite(season, mulberry32(0x7f8)), tuftSprite(season, mulberry32(0x7f9))],
    bush: [bushSprite(season, mulberry32(0xb051)), bushSprite(season, mulberry32(0xb052), true)],
    flower: FLOWER_COLS.map((col, i) => flowerSprite(col, mulberry32(0xf109 + i))),
    cactus: cactusSprite(),
    crop: cropSprite(true),
    cropGrowing: cropSprite(false),
    deadStalk: deadStalkSprite(mulberry32(0xdead ^ (season * 104729))),
    rock: [rockSprite(mulberry32(0x90c1)), rockSprite(mulberry32(0x90c2)), rockSprite(mulberry32(0x90c3))],
    branch: [branchSprite(mulberry32(0xb9a1)), branchSprite(mulberry32(0xb9a2))],
    mushroom: mushroomSprite(mulberry32(0x6a9a)),
    fern: fernSprite(mulberry32(0xfe9a)),
    hut: hutSprite(),
    granary: granarySprite(),
    furnace: furnaceSprite(),
    stoneHouse: stoneHouseSprite(),
  };
}

/** A small wooden hut: log walls, a thatch roof, a door and a
 * lit window. 16x15 logical px, anchored at the base centre. */
function hutSprite(): Sprite {
  const [c, ctx] = mkCanvas(16, 15);
  // Thatch roof: stacked rows widening to the eaves, with a
  // darker edge and a pale ridge.
  const rows: Array<[number, number]> = [[7, 2], [6, 4], [5, 6], [4, 8], [3, 10], [2, 12], [1, 14]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? '#d8b25e' : i === rows.length - 1 ? '#a8823a' : '#c29a4a');
  });
  // Chimney on the roof's right slope.
  px(ctx, 11, 2, 2, 3, '#8d8d94');
  px(ctx, 11, 2, 2, 1, '#6e6e75');
  // Log walls.
  px(ctx, 3, 7, 10, 7, '#8a6a44');
  px(ctx, 3, 7, 10, 1, '#a8823a');
  px(ctx, 3, 9, 10, 1, '#6b4a2b');
  px(ctx, 3, 11, 10, 1, '#6b4a2b');
  px(ctx, 3, 13, 10, 1, '#5a3d24');
  // Door, centred, with a lit window beside it.
  px(ctx, 7, 10, 2, 4, '#3a2a18');
  px(ctx, 4, 9, 2, 2, '#ffd97a');
  px(ctx, 4, 9, 2, 1, '#e8b84a');
  // Stone step at the door.
  px(ctx, 6, 14, 4, 1, '#8d8d94');
  return finish(c, 16, 15, 8, 15);
}

/** A granary storehouse: same log-and-thatch build as a hut,
 * but golden-roofed, windowless, with grain sacks stacked by
 * the door — the settlement's food store (Milestone 5). */
function granarySprite(): Sprite {
  const [c, ctx] = mkCanvas(16, 15);
  // Golden thatch roof, steeper gold than a hut's.
  const rows: Array<[number, number]> = [[7, 2], [6, 4], [5, 6], [4, 8], [3, 10], [2, 12], [1, 14]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? '#f2d06a' : i === rows.length - 1 ? '#c29a3a' : '#e8c84a');
  });
  // Log walls.
  px(ctx, 3, 7, 10, 7, '#8a6a44');
  px(ctx, 3, 7, 10, 1, '#a8823a');
  px(ctx, 3, 9, 10, 1, '#6b4a2b');
  px(ctx, 3, 11, 10, 1, '#6b4a2b');
  px(ctx, 3, 13, 10, 1, '#5a3d24');
  // Door, centred, shut — grain keeps behind a closed door.
  px(ctx, 7, 10, 2, 4, '#3a2a18');
  // Grain sacks by the door: gold sacks with tied tops.
  px(ctx, 3, 12, 2, 2, '#d8b13a');
  px(ctx, 3, 12, 2, 1, '#f2d06a');
  px(ctx, 11, 12, 2, 2, '#d8b13a');
  px(ctx, 11, 12, 2, 1, '#f2d06a');
  px(ctx, 4, 11, 1, 1, '#8a6a44');
  px(ctx, 12, 11, 1, 1, '#8a6a44');
  return finish(c, 16, 15, 8, 15);
}

/** A stone furnace: a squat stone kiln with an arched mouth
 * and a chimney. 16x15 logical px, anchored at the base
 * centre — the same footprint as a hut, so it sits the same
 * way on a tile. The mouth is dark when cold; the flame is
 * drawn over it by main.ts when the furnace is lit. */
function furnaceSprite(): Sprite {
  const [c, ctx] = mkCanvas(16, 15);
  // Stone body: grey blocks with darker mortar lines.
  px(ctx, 3, 5, 10, 9, '#8d8d94');
  px(ctx, 3, 5, 10, 1, '#a9a9b0');
  px(ctx, 3, 7, 10, 1, '#6e6e75');
  px(ctx, 3, 9, 10, 1, '#6e6e75');
  px(ctx, 3, 11, 10, 1, '#6e6e75');
  px(ctx, 3, 13, 10, 1, '#5a5a60');
  // Dark side blocks for a kiln's rounded mass.
  px(ctx, 3, 6, 1, 7, '#6e6e75');
  px(ctx, 12, 6, 1, 7, '#6e6e75');
  // Arched mouth: dark opening in the middle of the base.
  px(ctx, 7, 10, 2, 4, '#1a1512');
  px(ctx, 6, 11, 4, 3, '#1a1512');
  px(ctx, 7, 10, 2, 1, '#2a211a');
  // Chimney on top: stone stack with a dark cap.
  px(ctx, 10, 0, 3, 5, '#7a7a82');
  px(ctx, 10, 0, 3, 1, '#5a5a60');
  px(ctx, 9, 4, 5, 1, '#a9a9b0');
  // Stone step at the mouth.
  px(ctx, 5, 14, 6, 1, '#6e6e75');
  return finish(c, 16, 15, 8, 15);
}

/** A stone-and-timber house: the hut's thatch roof and door
 * over grey stone walls instead of logs — what a bronze or
 * iron tool builds (Milestone 6). 16x15 logical px, anchored
 * at the base centre, so it swaps in for a hut tile-for-tile. */
function stoneHouseSprite(): Sprite {
  const [c, ctx] = mkCanvas(16, 15);
  // Thatch roof: the hut's roof, unchanged.
  const rows: Array<[number, number]> = [[7, 2], [6, 4], [5, 6], [4, 8], [3, 10], [2, 12], [1, 14]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? '#d8b25e' : i === rows.length - 1 ? '#a8823a' : '#c29a4a');
  });
  // Chimney on the roof's right slope.
  px(ctx, 11, 2, 2, 3, '#8d8d94');
  px(ctx, 11, 2, 2, 1, '#6e6e75');
  // Stone walls with mortar lines.
  px(ctx, 3, 7, 10, 7, '#8d8d94');
  px(ctx, 3, 7, 10, 1, '#a9a9b0');
  px(ctx, 3, 9, 10, 1, '#6e6e75');
  px(ctx, 3, 11, 10, 1, '#6e6e75');
  px(ctx, 3, 13, 10, 1, '#5a5a60');
  // Door, centred, with a lit window beside it.
  px(ctx, 7, 10, 2, 4, '#3a2a18');
  px(ctx, 4, 9, 2, 2, '#ffd97a');
  px(ctx, 4, 9, 2, 1, '#e8b84a');
  // Stone step at the door.
  px(ctx, 6, 14, 4, 1, '#6e6e75');
  return finish(c, 16, 15, 8, 15);
}
