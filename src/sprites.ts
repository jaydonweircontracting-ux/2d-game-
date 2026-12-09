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

import { hash2, mulberry32, TREE_INFO } from './world';
import type { TreeSpecies } from './world';

export type Season = 0 | 1 | 2 | 3;

/** Trees draw smaller than the old build: a mature oak used
 * to stand ~76 screen px tall at zoom 1 (2.4 tiles) — now
 * ~47px (1.5 tiles), so more of the world fits on screen
 * and a forest reads as many small detailed trees instead
 * of a few giant blobs. The sprite canvases keep their
 * full detail; they are drawn down, not redrawn small, so
 * the detail survives as fine texture. Per-species height
 * (TREE_INFO) multiplies this: a redwood still towers. */
export const TREE_DRAW_SCALE = 0.62;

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
   * lit window — what people build when they have 5 wood.
   * Three variants (thatch tone, chimney side, window side),
   * picked by hut hash so a camp reads as varied houses.
   * Riteborn art direction: a steep gable roof, stone
   * chimney, mullioned lit window. 16x17 logical px. */
  hut: Sprite[];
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
   * builds (Milestone 6). Two variants (thatch or slate
   * roof). 16x17 logical px. */
  stoneHouse: Sprite[];
  /** A sailing ship: dark hull, mast, a white sail with a
   * red band and a small flag — Valdrin V1, sails the rivers
   * and coasts on a fixed route. */
  ship: Sprite;
  /** A timber house: dark log walls under a shingle roof,
   * chimney and lit window — what a hut grows into when its
   * settlement is established (Valdrin V1, tier 1). Two
   * variants (shingle tone, window side). 18x20 logical px. */
  timberHouse: Sprite[];
  /** Half-timbered town houses, one per roof colour (red,
   * slate, brown, moss): white plaster, dark timber frame,
   * two storeys, chimney, lit windows — what a timber house
   * grows into when its settlement is a town (Valdrin V1,
   * tier 2). The roof colour is fixed per hut by hash, so a
   * town reads as varied roofs, not clones. */
  townHouse: Sprite[];
  /** Market stalls: striped awning over a counter of goods —
   * red stripes and blue stripes, one sprite each. */
  stall: Sprite[];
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
  maple: ['#4a8a30', '#3a7a2e', '#c23a1e', '#6b7a5a'],
  cedar: ['#2a5a34', '#224e2c', '#2a522c', '#2c4a3c'],
  cypress: ['#2f6b38', '#285e30', '#2f6030', '#2c4a3a'],
  acacia: ['#7a9a3a', '#6a8a34', '#b89a3a', '#7a8a5a'],
  ash: ['#3f7a30', '#35702a', '#c2902e', '#6b7a5a'],
  elm: ['#3a7a2c', '#2f6b28', '#a8642e', '#6b7a5a'],
  chestnut: ['#2f6b28', '#286024', '#a86a2e', '#6b7a5a'],
  redwood: ['#1e4d26', '#1a4222', '#1f4a26', '#26443a'],
  baobab: ['#8aa04e', '#7a8f42', '#b89a4a', '#7a8a5a'],
  mangrove: ['#357a38', '#2f6b30', '#3a6b30', '#2c4a3a'],
  bamboo: ['#5aa83e', '#4e9a36', '#8a9a3a', '#4e7a44'],
};
/** Spring blossom on fruit trees: cherry pink, the rest white. */
export const BLOSSOM: Partial<Record<TreeSpecies, string>> = {
  apple: '#f2e8e8',
  pear: '#f2f2e8',
  cherry: '#f2a8c8',
  plum: '#f2e8f2',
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
  // Bark: a dark shaded side and 1px vertical bark stripes,
  // so the trunk reads as bark, not a flat brown bar.
  px(ctx, cx - Math.floor(w / 2), topY, 1, botY - topY, dark);
  if (w >= 3) px(ctx, cx + Math.floor(w / 2), topY, 1, botY - topY, shade(color, 1.25));
  if (w >= 4) {
    const mid = Math.floor(w / 2) - 1;
    for (let y = topY + 2; y < botY - 2; y += 3) px(ctx, cx - mid, y, 1, 1, dark);
  }
  // Root flares where the trunk meets the ground.
  px(ctx, cx - Math.floor(w / 2) - 1, botY - 1, 1, 1, dark);
  px(ctx, cx + Math.floor(w / 2), botY - 1, 1, 1, dark);
  px(ctx, cx - Math.floor(w / 2) - 1, botY, 2, 1, dark);
  px(ctx, cx + Math.floor(w / 2) - 1, botY, 2, 1, dark);
}

/** A few blades of undergrowth at a tree's base — the forest
 * floor is thicker under big trees. */
function undergrowth(ctx: CanvasRenderingContext2D, cx: number, baseY: number, rng: () => number, col: string): void {
  const light = shade(col, 1.3);
  for (let i = -2; i <= 2; i++) {
    const h = 2 + Math.floor(rng() * 2);
    line(ctx, cx + i * 3, baseY + 2, cx + i * 3 + (i % 2 === 0 ? 1 : -1), baseY + 2 - h, i % 2 === 0 ? col : light);
  }
}

/** Round-canopy tree (oak / birch / maple / ash / elm /
 * chestnut / fruit): trunk + clustered blobs — dark outline,
 * mid fill, light highlight top-left. */
function roundTree(
  season: Season,
  canopy: string,
  trunkColor: string,
  variant: number,
  rng: () => number,
  opts: { wide?: boolean; blossom?: string | null } = {},
): Sprite {
  const lean = Math.round((rng() - 0.5) * 3);
  const r = (opts.wide ? 13 : 11) + Math.floor(rng() * 3);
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
  line(ctx, cx, cy + 8, cx - 3, cy + 3, shade(trunkColor, 0.7));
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
    [-7, -2, r - 5],
    [7, -2, r - 5],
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
  // Leaf speckle: 1px light and dark dots inside the canopy,
  // so the foliage has texture instead of flat colour.
  for (let i = 0; i < 14; i++) {
    const sx = cx + Math.floor((rng() - 0.5) * (r * 1.6));
    const sy = cy + Math.floor((rng() - 0.5) * (r * 1.4));
    const dx = sx - cx;
    const dy = sy - cy;
    if (dx * dx + dy * dy > (r - 1) * (r - 1)) continue;
    px(ctx, sx, sy, 1, 1, rng() < 0.5 ? light : dark);
  }
  if (opts.blossom) {
    // Spring blossom: pale pink/white dots over the canopy.
    for (let i = 0; i < 10; i++) {
      const sx = cx + Math.floor((rng() - 0.5) * (r * 1.5));
      const sy = cy + Math.floor((rng() - 0.5) * (r * 1.2));
      const dx = sx - cx;
      const dy = sy - cy;
      if (dx * dx + dy * dy > (r - 1) * (r - 1)) continue;
      px(ctx, sx, sy, 1, 1, opts.blossom);
    }
  }
  if (opts.wide) {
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
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** Conifer (pine / spruce / cedar / redwood): tall conical
 * pine, layered feathery tiers, dark green, brown trunk
 * showing below the lowest tier. Pines are the tall ones
 * (6 tiers); spruce a little shorter (5); cedar droops its
 * tier tips; redwood is the tallest of all (7 tiers). Tier
 * edges get ragged 1px needle tips so the layers read
 * feathery, not solid triangles. */
function conifer(
  season: Season,
  canopy: string,
  variant: number,
  rng: () => number,
  tall: boolean,
  tiersOverride?: number,
): Sprite {
  const tiers = tiersOverride ?? (tall ? 6 : 5);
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
  // Brown trunk first: the tiers overlap its top. Bark
  // stripes and root flares from the shared trunk builder.
  trunk(ctx, cx, baseY - trunkH, baseY, 3, '#5a3d24', '#3d2a18');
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
      // Needle speckle inside the tier, so it is not flat.
      if (rng() < 0.12) px(ctx, cx - w + 1 + Math.floor(rng() * (w * 2 - 1)), y0 + row, 1, 1, rng() < 0.5 ? dark : light);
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
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** Cypress: a tall narrow column, dark green, tapering to a
 * point — the exclamation mark of a dry hillside. */
function columnarTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 20;
  const lh = 52;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 10;
  const topY = 2;
  const baseY = lh - 3;
  const dark = shade(canopy, 0.72);
  const light = shade(canopy, 1.3);
  trunk(ctx, cx, baseY - 6, baseY, 3, '#5a3d24', '#3d2a18');
  // A column 6 wide at the base, tapering to 2 at the top,
  // with a ragged edge and a sunlit right side.
  for (let y = topY; y < baseY - 6; y++) {
    const t = (y - topY) / (baseY - 6 - topY);
    const half = Math.max(1, Math.round(3 - t * 2 + (rng() < 0.3 ? 1 : 0)));
    px(ctx, cx - half, y, half * 2, 1, canopy);
    px(ctx, cx - half, y, 1, 1, dark);
    px(ctx, cx + half - 1, y, 1, 1, light);
    if (rng() < 0.25) px(ctx, cx - half - 1, y, 1, 1, dark);
    if (rng() < 0.2) px(ctx, cx + half, y, 1, 1, light);
  }
  // Rounded tip.
  blob(ctx, cx, topY + 1, 2, canopy);
  if (season === 3) px(ctx, cx - 1, topY, 3, 1, 'rgba(238, 242, 245, 0.9)');
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** Acacia: a short trunk under a wide flat umbrella canopy
 * with a scalloped edge — the savanna's parasol. */
function umbrellaTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 40;
  const lh = 30;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 20;
  const cy = 10;
  const baseY = 27;
  const dark = shade(canopy, 0.75);
  const light = shade(canopy, 1.25);
  trunk(ctx, cx, cy + 2, baseY, 3, '#6b4a2b', '#4a3a22');
  line(ctx, cx, cy + 3, cx - 8, cy - 2, shade('#6b4a2b', 0.7));
  line(ctx, cx, cy + 3, cx + 8, cy - 2, shade('#6b4a2b', 0.7));
  // Flat disc: wide, only a few px tall, scalloped rim.
  for (let x = cx - 16; x <= cx + 16; x++) {
    const dx = (x - cx) / 16;
    const edge = 3 + Math.round((1 - dx * dx) * 3) + (rng() < 0.3 ? 1 : 0);
    px(ctx, x, cy - edge, 1, edge * 2, x < cx ? canopy : shade(canopy, 0.94));
    if (rng() < 0.3) px(ctx, x, cy + edge, 1, 1, dark);
  }
  blob(ctx, cx - 8, cy - 2, 3, light);
  blob(ctx, cx + 6, cy - 3, 2, light);
  blob(ctx, cx, cy + 2, 2, dark);
  if (season === 3) px(ctx, cx - 6, cy - 5, 12, 1, 'rgba(238, 242, 245, 0.9)');
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** Baobab: a massive bottle trunk, wider at the base than
 * the canopy is tall, with stubby branches and small tufts
 * of foliage at the branch tips. */
function baobabTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 30;
  const lh = 36;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 15;
  const baseY = 33;
  const dark = shade(canopy, 0.78);
  const light = shade(canopy, 1.2);
  // Bottle trunk: 8 wide at the base, 5 at the top.
  for (let y = 8; y < baseY; y++) {
    const t = (y - 8) / (baseY - 8);
    const half = Math.round(4 - t * 1.5);
    px(ctx, cx - half, y, half * 2, 1, '#8a6a44');
    px(ctx, cx - half, y, 1, 1, '#5a4028');
    px(ctx, cx + half - 1, y, 1, 1, '#a8823a');
    if (y % 5 === 0) px(ctx, cx, y, 1, 1, '#5a4028');
  }
  // Stubby branches reaching up and out.
  line(ctx, cx - 1, 9, cx - 7, 2, '#6b4a2b');
  line(ctx, cx + 1, 9, cx + 7, 2, '#6b4a2b');
  line(ctx, cx, 9, cx, 1, '#6b4a2b');
  line(ctx, cx - 2, 12, cx - 9, 8, '#6b4a2b');
  line(ctx, cx + 2, 12, cx + 9, 8, '#6b4a2b');
  // Small foliage tufts at the branch tips.
  for (const [bx, by] of [[-7, 2], [7, 2], [0, 1], [-9, 8], [9, 8]] as const) {
    blob(ctx, cx + bx, by, 3, canopy);
    blob(ctx, cx + bx - 1, by - 1, 2, light);
    blob(ctx, cx + bx + 1, by + 1, 1, dark);
  }
  if (season === 3) {
    blob(ctx, cx - 7, 1, 2, 'rgba(238, 242, 245, 0.9)');
    blob(ctx, cx + 7, 1, 2, 'rgba(238, 242, 245, 0.9)');
  }
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** Mangrove: a round canopy on a short trunk standing on
 * arched prop roots that reach into the shore. */
function mangroveTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 34;
  const lh = 34;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 17;
  const cy = 11;
  const baseY = 31;
  const dark = shade(canopy, 0.78);
  const light = shade(canopy, 1.22);
  // Prop roots: arches from the trunk to the ground.
  for (const dir of [-1, 1] as const) {
    line(ctx, cx + dir * 2, 22, cx + dir * 7, baseY, '#5a4028');
    line(ctx, cx + dir * 1, 24, cx + dir * 5, baseY, '#6b4a2b');
  }
  px(ctx, cx - 1, 20, 3, 11, '#6b4a2b');
  px(ctx, cx - 1, 20, 1, 11, '#4a3a22');
  const lobes: Array<[number, number, number]> = [
    [0, -2, 8],
    [-6, 1, 6],
    [6, 1, 6],
    [-3, 3, 5],
    [3, 3, 5],
    [0, 1, 7],
  ];
  for (const [dx, dy, rr] of lobes) blob(ctx, cx + dx, cy + dy, rr, dark);
  blob(ctx, cx, cy + 1, 7, canopy);
  blob(ctx, cx - 4, cy - 3, 3, light);
  blob(ctx, cx + 4, cy + 3, 2, dark);
  for (let i = 0; i < 8; i++) {
    const sx = cx + Math.floor((rng() - 0.5) * 14);
    const sy = cy + Math.floor((rng() - 0.5) * 12);
    px(ctx, sx, sy, 1, 1, rng() < 0.5 ? light : dark);
  }
  return finish(c, lw, lh, cx, baseY);
}

/** Bamboo: a clump of jointed green stalks with leaf tufts
 * at the tops — not one trunk but a thicket. */
function bambooClump(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 26;
  const lh = 34;
  const [c, ctx] = mkCanvas(lw, lh);
  const baseY = 31;
  const dark = shade(canopy, 0.75);
  const light = shade(canopy, 1.3);
  const stalks = 5 + Math.floor(rng() * 2);
  for (let i = 0; i < stalks; i++) {
    const x = 3 + i * 4 + Math.floor(rng() * 2);
    const top = 4 + Math.floor(rng() * 10);
    const lean = Math.floor((rng() - 0.5) * 3);
    line(ctx, x, baseY, x + lean, top, i % 2 === 0 ? canopy : dark);
    // Joints: pale rings every few px.
    for (let y = baseY - 4; y > top + 2; y -= 5) {
      px(ctx, x + Math.round(lean * (baseY - y) / (baseY - top)), y, 1, 1, '#d8d8a8');
    }
    // Leaf tuft at the top.
    const tx = x + lean;
    line(ctx, tx, top, tx - 3, top - 2, light);
    line(ctx, tx, top, tx + 3, top - 2, light);
    line(ctx, tx, top, tx, top - 4, canopy);
  }
  return finish(c, lw, lh, 13, baseY);
}

/** Weeping willow: a round canopy that hangs — long dark
 * strands droop from the crown to below the trunk's middle,
 * so the tree reads as a curtain, not a lollipop. */
function weepingTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 36;
  const lh = 40;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 18;
  const cy = 10;
  const baseY = 37;
  const dark = shade(canopy, 0.75);
  const light = shade(canopy, 1.2);
  trunk(ctx, cx, cy + 6, baseY, 3, '#5a3d24', '#3d2a18');
  // Crown: a flattened dome on top.
  blob(ctx, cx, cy, 9, dark);
  blob(ctx, cx - 5, cy + 1, 6, canopy);
  blob(ctx, cx + 5, cy + 1, 6, canopy);
  blob(ctx, cx, cy - 2, 7, canopy);
  blob(ctx, cx - 3, cy - 4, 3, light);
  // The curtain: strands hanging from the crown's rim,
  // lengths varying, each with a 1px jog — dark green,
  // never the old thin yellow scratches.
  for (let i = -5; i <= 5; i++) {
    const sx = cx + i * 3;
    const len = 10 + Math.floor(rng() * 7) - Math.abs(i);
    const col = rng() < 0.6 ? dark : canopy;
    px(ctx, sx, cy + 4, 1, Math.max(4, len), col);
    px(ctx, sx + (i % 2 === 0 ? 1 : -1), cy + 4 + Math.max(4, len), 1, 1, col);
  }
  if (season === 3) blob(ctx, cx - 2, cy - 8, 3, 'rgba(238, 242, 245, 0.92)');
  undergrowth(ctx, cx, baseY, rng, shade(canopy, 0.7));
  return finish(c, lw, lh, cx, baseY);
}

/** A deciduous tree in winter: no canopy — bare trunk and
 * branches with snow dusting. Distinct from a dead tree:
 * warm brown wood, snow on the branch tops, and it leafs
 * out again in spring. */
function bareTreeSprite(season: Season, trunkColor: string, rng: () => number, tall: boolean): Sprite {
  const lw = 30;
  const lh = tall ? 44 : 36;
  const [c, ctx] = mkCanvas(lw, lh);
  const cx = 15;
  const baseY = lh - 3;
  const topY = 4;
  trunk(ctx, cx, topY + 8, baseY, 3, trunkColor, shade(trunkColor, 0.6));
  // Branching crown: forked branches, no leaves.
  const branches: Array<[number, number, number, number]> = [
    [0, 10, -8, -6],
    [0, 10, 8, -6],
    [0, 14, -5, 2],
    [0, 14, 5, 2],
    [0, 8, -3, -12],
    [0, 8, 3, -12],
    [0, 6, 0, -14],
  ];
  for (const [dx0, dy0, dx1, dy1] of branches) {
    line(ctx, cx + dx0, baseY - dy0, cx + dx1, baseY + dy1 - 14, shade(trunkColor, 0.8));
  }
  // Snow dusting on the branch tops.
  for (let i = 0; i < 8; i++) {
    const sx = cx - 8 + Math.floor(rng() * 16);
    const sy = topY + Math.floor(rng() * 10);
    px(ctx, sx, sy, 2, 1, 'rgba(238, 242, 245, 0.9)');
  }
  undergrowth(ctx, cx, baseY, rng, '#7a8a7a');
  return finish(c, lw, lh, cx, baseY);
}

/** Palm: curved trunk, radiating fronds. */
function palmTree(season: Season, canopy: string, rng: () => number): Sprite {
  const lw = 32;
  const lh = 32;
  const [c, ctx] = mkCanvas(lw, lh);
  const bx = 13;
  const by = 29;
  // Curved trunk: staircase pixels leaning right, with
  // darker ring marks every few rows like a real palm.
  let tx = bx;
  for (let y = by; y >= 12; y--) {
    px(ctx, tx, y, 2, 1, '#6b4a2b');
    if (y % 4 === 0) {
      px(ctx, tx, y, 2, 1, '#4a3a22');
      tx++;
    }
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
  undergrowth(ctx, bx, by, rng, shade(canopy, 0.7));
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

/** Which house form a settlement tier builds (Valdrin V1
 * tiers are the architecture: 0 = camp of huts, 1 =
 * timber houses, 2+ = half-timbered town). A sturdy hut
 * (built with metal tools and stone) keeps its stone
 * form at tier 0–1; a town house is the grown form of
 * the whole settlement. Pure — no canvas, seed-testable. */
export type HouseKind = 'hut' | 'stoneHouse' | 'timberHouse' | 'townHouse';
export function houseKindFor(tier: number, sturdy: boolean): HouseKind {
  if (tier >= 2) return 'townHouse';
  if (tier === 1) return sturdy ? 'stoneHouse' : 'timberHouse';
  return sturdy ? 'stoneHouse' : 'hut';
}

/** Which variant of a house kind a hut at (x, y) gets:
 * the hut's own hash, so the same hut always draws the
 * same variant on every seed and every frame. Pure. */
export function houseVariantFor(x: number, y: number, seed: number, count: number): number {
  if (count <= 1) return 0;
  return Math.floor(hash2(x, y, seed ^ 0xA11CE) * count) % count;
}

/** Build the whole sprite set for a season. Deterministic:
 * the same season always builds the same sprites. */
export function makeSprites(season: Season): SpriteSet {
  const trees = {} as SpriteSet['trees'];
  const species = Object.keys(TREE_INFO) as TreeSpecies[];
  for (const sp of species) {
    // Autumn oaks vary per tree, like the old renderer did.
    const canopy =
      season === 2 && sp === 'oak' ? AUTUMN_OAK[0] : CANOPY[sp][season];
    const spHash = [...sp].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7);
    const info = TREE_INFO[sp];
    const mature: Sprite[] = [];
    for (let v = 0; v < 3; v++) {
      const vrng = mulberry32(0x7ee5 ^ (season * 7919) ^ spHash ^ (v * 17));
      const vCanopy = season === 2 && sp === 'oak' ? AUTUMN_OAK[v] : canopy;
      // Deciduous trees stand bare in winter — trunk and
      // branches with snow, no canopy. They leaf out again
      // in spring; the dead sprite stays separate (grey
      // wood, no snow, never leafs out).
      if (season === 3 && info.deciduous) {
        mature.push(bareTreeSprite(season, sp === 'birch' ? '#e8e4da' : '#6b4a2b', vrng, info.height >= 1.05));
        continue;
      }
      // Spring blossom on fruit trees.
      const blossom = season === 0 ? BLOSSOM[sp] ?? null : null;
      const trunkCol = sp === 'birch' ? '#e8e4da' : '#6b4a2b';
      switch (info.shape) {
        case 'conifer':
          mature.push(conifer(season, vCanopy, v, vrng, sp === 'pine', sp === 'redwood' ? 7 : undefined));
          break;
        case 'palm':
          mature.push(palmTree(season, vCanopy, vrng));
          break;
        case 'weeping':
          mature.push(weepingTree(season, vCanopy, vrng));
          break;
        case 'columnar':
          mature.push(columnarTree(season, vCanopy, vrng));
          break;
        case 'umbrella':
          mature.push(umbrellaTree(season, vCanopy, vrng));
          break;
        case 'baobab':
          mature.push(baobabTree(season, vCanopy, vrng));
          break;
        case 'mangrove':
          mature.push(mangroveTree(season, vCanopy, vrng));
          break;
        case 'bamboo':
          mature.push(bambooClump(season, vCanopy, vrng));
          break;
        default:
          mature.push(roundTree(season, vCanopy, trunkCol, v, vrng, { blossom }));
      }
    }
    trees[sp] = {
      seed: sproutSprite(season),
      mature,
      dead: deadTreeSprite(mulberry32(0xdeAd ^ spHash)),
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
    hut: [hutSprite(0), hutSprite(1), hutSprite(2)],
    granary: granarySprite(),
    furnace: furnaceSprite(),
    stoneHouse: [stoneHouseSprite(0), stoneHouseSprite(1)],
    ship: shipSprite(),
    timberHouse: [timberHouseSprite(0), timberHouseSprite(1)],
    townHouse: TOWN_ROOFS.map(([r, d]) => townHouseSprite(r, d)),
    stall: [stallSprite('red'), stallSprite('blue')],
  };
}

/** A small wooden hut: log walls, a steep gabled thatch
 * roof, a stone chimney and a mullioned lit window.
 * 16x17 logical px, anchored at the base centre. Three
 * variants: thatch tone, chimney side and window side
 * vary by hash, so a camp reads as varied houses, not
 * clones. The thatch and log base colours stay inside the
 * probe's hut pin (thatch 194,154,74 ±14; wall 138,106,68
 * ±14) in every variant. */
function hutSprite(variant: number): Sprite {
  const [c, ctx] = mkCanvas(16, 17);
  // Thatch tones per variant — all inside the probe pin.
  const thatch = variant === 1 ? '#b8903f' : variant === 2 ? '#cf9f52' : '#c29a4a';
  const ridge = variant === 1 ? '#cda452' : variant === 2 ? '#e0b96a' : '#d8b25e';
  const eave = variant === 1 ? '#9a7a36' : variant === 2 ? '#b0823f' : '#a8823a';
  const wall = variant === 1 ? '#7d5f3a' : variant === 2 ? '#966f47' : '#8a6a44';
  // Steep gable roof: nine rows, narrow peak to wide eaves.
  const rows: Array<[number, number]> = [[7, 2], [6, 4], [6, 4], [5, 6], [5, 6], [4, 8], [4, 8], [3, 10], [2, 12]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? ridge : i === rows.length - 1 ? eave : thatch);
  });
  // Stone chimney on the roof's slope — left on variant 1,
  // right on the others.
  const chX = variant === 1 ? 3 : 11;
  px(ctx, chX, 2, 2, 4, '#8d8d94');
  px(ctx, chX, 2, 2, 1, '#6e6e75');
  // Log walls with a pale top course and dark log lines.
  px(ctx, 3, 9, 10, 7, wall);
  px(ctx, 3, 9, 10, 1, '#a8823a');
  px(ctx, 3, 11, 10, 1, '#6b4a2b');
  px(ctx, 3, 13, 10, 1, '#6b4a2b');
  px(ctx, 3, 15, 10, 1, '#5a3d24');
  // Door, centred. Mullioned lit window beside it — left
  // on variants 0/1, right on variant 2.
  px(ctx, 7, 12, 2, 4, '#3a2a18');
  const winX = variant === 2 ? 9 : 4;
  px(ctx, winX, 11, 1, 2, '#ffd97a');
  px(ctx, winX + 1, 11, 1, 2, '#3a2a18');
  px(ctx, winX + 2, 11, 1, 2, '#ffd97a');
  px(ctx, winX, 11, 1, 1, '#e8b84a');
  px(ctx, winX + 2, 11, 1, 1, '#e8b84a');
  // Stone step at the door.
  px(ctx, 6, 16, 4, 1, '#8d8d94');
  return finish(c, 16, 17, 8, 17);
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

/** A stone-and-timber house: the hut's steep gable and
 * door over grey stone walls instead of logs — what a
 * bronze or iron tool builds (Milestone 6). Two variants:
 * thatch roof on grey stone, or dark slate roof on
 * darker stone. 16x17 logical px, anchored at the base
 * centre, so it swaps in for a hut tile-for-tile. */
function stoneHouseSprite(variant: number): Sprite {
  const [c, ctx] = mkCanvas(16, 17);
  // Variant 1: slate roof, darker stone. Variant 0: the
  // hut's thatch over grey stone.
  const slate = variant === 1;
  const roof = slate ? '#4a5a6a' : '#c29a4a';
  const ridge = slate ? '#38444f' : '#d8b25e';
  const eave = slate ? '#38444f' : '#a8823a';
  const stone = slate ? '#6b6b74' : '#8d8d94';
  const stoneTop = slate ? '#7d7d84' : '#a9a9b0';
  const mortar = slate ? '#55555c' : '#6e6e75';
  const base = slate ? '#4a4a51' : '#5a5a60';
  // Steep gable roof, like the hut's.
  const rows: Array<[number, number]> = [[7, 2], [6, 4], [6, 4], [5, 6], [5, 6], [4, 8], [4, 8], [3, 10], [2, 12]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? ridge : i === rows.length - 1 ? eave : roof);
  });
  // Chimney on the roof's right slope.
  px(ctx, 11, 2, 2, 4, '#8d8d94');
  px(ctx, 11, 2, 2, 1, '#6e6e75');
  // Stone walls with mortar lines.
  px(ctx, 3, 9, 10, 7, stone);
  px(ctx, 3, 9, 10, 1, stoneTop);
  px(ctx, 3, 11, 10, 1, mortar);
  px(ctx, 3, 13, 10, 1, mortar);
  px(ctx, 3, 15, 10, 1, base);
  // Door, centred, with a mullioned lit window beside it.
  px(ctx, 7, 12, 2, 4, '#3a2a18');
  px(ctx, 4, 11, 1, 2, '#ffd97a');
  px(ctx, 5, 11, 1, 2, '#3a2a18');
  px(ctx, 6, 11, 1, 2, '#ffd97a');
  px(ctx, 4, 11, 1, 1, '#e8b84a');
  px(ctx, 6, 11, 1, 1, '#e8b84a');
  // Stone step at the door.
  px(ctx, 6, 16, 4, 1, '#6e6e75');
  return finish(c, 16, 17, 8, 17);
}

/** A sailing ship: dark hull, mast, white sail with a red
 * band, small flag. 20x16 logical px, anchored at the
 * waterline centre. */
function shipSprite(): Sprite {
  const [c, ctx] = mkCanvas(20, 16);
  // Sail: white, billowing — wider at the bottom, with a red
  // band across the middle like the Valdrin reference ship.
  px(ctx, 9, 2, 3, 1, '#f2ead8');
  px(ctx, 8, 3, 5, 1, '#f2ead8');
  px(ctx, 7, 4, 7, 1, '#f2ead8');
  px(ctx, 6, 5, 9, 1, '#a83c2a');
  px(ctx, 6, 6, 9, 1, '#a83c2a');
  px(ctx, 5, 7, 11, 1, '#f2ead8');
  px(ctx, 5, 8, 11, 1, '#f2ead8');
  px(ctx, 5, 9, 11, 1, '#e8dcc0');
  // Mast behind the sail.
  px(ctx, 10, 1, 1, 11, '#3a2a18');
  // Flag at the mast top.
  px(ctx, 11, 1, 3, 1, '#a83c2a');
  // Hull: dark wood, stepped bow and stern, pale deck line.
  px(ctx, 3, 11, 14, 1, '#5a4028');
  px(ctx, 2, 12, 16, 2, '#4a3423');
  px(ctx, 3, 14, 14, 1, '#3a2a18');
  px(ctx, 2, 12, 1, 2, '#6b4a2e');
  px(ctx, 17, 12, 1, 2, '#6b4a2e');
  return finish(c, 20, 16, 10, 15);
}

/** A timber house: dark log walls under a steep shingle
 * roof, with a stone chimney and mullioned lit windows —
 * the hut's grown-up form. Two variants: shingle tone and
 * window sides vary. 18x20 logical px, anchored at the
 * base centre. */
function timberHouseSprite(variant: number): Sprite {
  const [c, ctx] = mkCanvas(18, 20);
  // Shingle roof: ten steep rows. Variant 1 is darker.
  const shingle = variant === 1 ? '#4a3a2e' : '#5a4a3a';
  const shingleAlt = variant === 1 ? '#5a4836' : '#6b5844';
  const rows: Array<[number, number]> = [[8, 2], [7, 4], [7, 4], [6, 6], [6, 6], [5, 8], [5, 8], [4, 10], [3, 12], [2, 14]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? '#7a6a54' : i % 2 === 0 ? shingle : shingleAlt);
  });
  // Chimney on the roof's right slope.
  px(ctx, 13, 2, 2, 4, '#8d8d94');
  px(ctx, 13, 2, 2, 1, '#6e6e75');
  // Dark log walls with horizontal lines.
  px(ctx, 3, 10, 12, 10, '#6b4a2b');
  px(ctx, 3, 10, 12, 1, '#8a6a44');
  px(ctx, 3, 12, 12, 1, '#54371f');
  px(ctx, 3, 14, 12, 1, '#54371f');
  px(ctx, 3, 16, 12, 1, '#54371f');
  px(ctx, 3, 19, 12, 1, '#4a2e1a');
  // Door, centred. Mullioned lit windows — one low on the
  // left, one high on the right (mirrored on variant 1).
  px(ctx, 8, 14, 2, 5, '#2e2012');
  const loX = variant === 1 ? 11 : 5;
  const hiX = variant === 1 ? 5 : 11;
  px(ctx, loX, 13, 1, 2, '#ffd97a');
  px(ctx, loX + 1, 13, 1, 2, '#3a2a18');
  px(ctx, loX + 2, 13, 1, 2, '#ffd97a');
  px(ctx, hiX, 11, 1, 2, '#ffd97a');
  px(ctx, hiX + 1, 11, 1, 2, '#3a2a18');
  px(ctx, hiX + 2, 11, 1, 2, '#ffd97a');
  // Stone step at the door.
  px(ctx, 7, 19, 4, 1, '#8d8d94');
  return finish(c, 18, 20, 9, 20);
}

/** Half-timbered town house roofs: muted medieval colours,
 * never bright — the Riteborn gothic palette. */
const TOWN_ROOFS: Array<[string, string]> = [
  ['#8a3b2e', '#6e2d22'],
  ['#4a5a6a', '#38444f'],
  ['#6b4a2e', '#54371f'],
  ['#5a6a3a', '#46522c'],
];

/** A half-timbered town house: white plaster, dark timber
 * frame, two storeys, a stone foundation course, chimney,
 * two mullioned lit windows. 18x24 logical px, anchored
 * at the base centre — taller than a timber house, so a
 * town reads as grown, not just bigger huts. The plaster,
 * timber and roof colours are the probe's V1 pin — kept
 * exact; the gothic restyle is in the geometry (steeper
 * gable, foundation, mullions), not the palette. */
function townHouseSprite(roof: string, roofDark: string): Sprite {
  const [c, ctx] = mkCanvas(18, 24);
  // Steep gabled roof: ten rows in the house's roof colour.
  const rows: Array<[number, number]> = [[8, 2], [7, 4], [7, 4], [6, 6], [6, 6], [5, 8], [5, 8], [4, 10], [3, 12], [2, 14]];
  rows.forEach(([x, w], i) => {
    px(ctx, x, i, w, 1, i === 0 ? roof : i % 2 === 0 ? roofDark : roof);
  });
  // Chimney on the roof's right slope.
  px(ctx, 13, 2, 2, 4, '#8d8d94');
  px(ctx, 13, 2, 2, 1, '#6e6e75');
  // Plaster walls.
  px(ctx, 3, 10, 12, 14, '#e8ddc4');
  px(ctx, 3, 10, 12, 1, '#f2ead8');
  // Stone foundation course along the base.
  px(ctx, 3, 22, 12, 2, '#8d8d94');
  px(ctx, 3, 22, 12, 1, '#a9a9b0');
  px(ctx, 3, 23, 12, 1, '#6e6e75');
  // Dark timber frame: verticals, horizontals, diagonals.
  px(ctx, 3, 10, 1, 14, '#3a2a1c');
  px(ctx, 14, 10, 1, 14, '#3a2a1c');
  px(ctx, 8, 10, 1, 14, '#3a2a1c');
  px(ctx, 3, 10, 12, 1, '#3a2a1c');
  px(ctx, 3, 16, 12, 1, '#3a2a1c');
  px(ctx, 3, 21, 12, 1, '#3a2a1c');
  px(ctx, 4, 11, 1, 1, '#3a2a1c');
  px(ctx, 5, 12, 1, 1, '#3a2a1c');
  px(ctx, 12, 11, 1, 1, '#3a2a1c');
  px(ctx, 11, 12, 1, 1, '#3a2a1c');
  px(ctx, 4, 17, 1, 1, '#3a2a1c');
  px(ctx, 5, 18, 1, 1, '#3a2a1c');
  px(ctx, 12, 17, 1, 1, '#3a2a1c');
  px(ctx, 11, 18, 1, 1, '#3a2a1c');
  // Two mullioned lit windows (one per storey) and a door
  // with a step.
  px(ctx, 5, 11, 1, 2, '#ffd97a');
  px(ctx, 6, 11, 1, 2, '#3a2a1c');
  px(ctx, 7, 11, 1, 2, '#ffd97a');
  px(ctx, 5, 11, 1, 1, '#e8b84a');
  px(ctx, 7, 11, 1, 1, '#e8b84a');
  px(ctx, 11, 17, 1, 2, '#ffd97a');
  px(ctx, 12, 17, 1, 2, '#3a2a1c');
  px(ctx, 13, 17, 1, 2, '#ffd97a');
  px(ctx, 11, 17, 1, 1, '#e8b84a');
  px(ctx, 13, 17, 1, 1, '#e8b84a');
  px(ctx, 7, 17, 2, 5, '#2e2012');
  px(ctx, 6, 22, 4, 1, '#8d8d94');
  return finish(c, 18, 24, 9, 24);
}

/** A market stall: striped awning over a counter of goods.
 * 14x11 logical px, anchored at the base centre. */
function stallSprite(awning: 'red' | 'blue'): Sprite {
  const [c, ctx] = mkCanvas(14, 11);
  const stripe = awning === 'red' ? '#a83c2a' : '#3a5a7a';
  const cream = '#f2ead8';
  // Awning: alternating stripes, sloping, scalloped edge.
  for (let i = 0; i < 7; i++) {
    px(ctx, 1 + i * 2, 0, 2, 3, i % 2 === 0 ? stripe : cream);
    px(ctx, 1 + i * 2, 3, 2, 1, i % 2 === 0 ? stripe : cream);
  }
  px(ctx, 2, 4, 1, 1, stripe);
  px(ctx, 5, 4, 1, 1, cream);
  px(ctx, 8, 4, 1, 1, stripe);
  px(ctx, 11, 4, 1, 1, cream);
  // Posts.
  px(ctx, 1, 4, 1, 6, '#3a2a18');
  px(ctx, 12, 4, 1, 6, '#3a2a18');
  // Counter with goods: apple, bread, greens.
  px(ctx, 2, 7, 10, 2, '#6b4a2b');
  px(ctx, 2, 7, 10, 1, '#8a6a44');
  px(ctx, 3, 6, 2, 1, '#c23b2a');
  px(ctx, 6, 6, 2, 1, '#d8b25e');
  px(ctx, 9, 6, 2, 1, '#5d8a4a');
  return finish(c, 14, 11, 7, 11);
}
