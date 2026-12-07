// World — an unbounded field of empty green chunks.
// There is no border: walking past the edge of generated terrain
// generates the next chunk (16x16 tiles of grass, nothing else).
// Every tile's look is a deterministic hash of its coordinates, so the
// same tile looks the same on every load, in any direction — including
// negative coordinates west and north of spawn.

export const TILE = 32;

/** Wind sway (pixels) for a tile at a moment: a shared gust that
 * rolls across the field plus a per-tile flutter, so the grass
 * ripples in waves instead of moving as one sheet. The caller
 * applies it at the tip (more movement at the tip, none at the
 * root) — the same wind the trees feel. */
export function windSwayAt(ms: number, tx: number, ty: number): number {
  const t = ms / 1000;
  const gust = Math.sin(t * 0.5) * 0.6 + Math.sin(t * 1.3 + 2) * 0.4;
  const phase = World.hash(tx, ty) * Math.PI * 2;
  const flutter = Math.sin(t * 2.2 + phase) * 0.5;
  return gust * 1.5 + flutter * 0.7;
}

/** How pressed-down the grass on a tile is (0 = standing, 1 =
 * flat), and which way it was pressed (the step direction). The
 * Game supplies it from its footstep trail; the World just draws
 * it. Null when the tile was not stepped on recently. */
export interface GrassPress {
  press: number;
  dx: number;
  dy: number;
}

import { tileImages } from './assets';

/** Tiles per chunk edge. */
export const CHUNK_TILES = 16;

/** Where the player starts. Trees never grow within 5 tiles of it. */
export const SPAWN = { x: 32, y: 32 };
/** No tree within this many tiles of spawn (Chebyshev distance). */
const TREE_CLEAR_RADIUS = 5;

/** Foot traffic: passes over one tile before it is fully dirt. */
export const DIRT_WEAR_FULL = 25;

export interface Chunk {
  cx: number;
  cy: number;
}

export class World {
  /** World seed: 0 is the original layout; any other seed re-rolls
   * the grass pattern, the coast's wobble, the rivers' winding and
   * all vegetation (trees, bushes, tufts) — the same seed always
   * makes the same world. */
  static seed = 0;

  /** Set the seed before the world is drawn. */
  static setSeed(s: number): void {
    World.seed = Math.floor(Math.abs(s)) % 2147483647;
    // A new world grows fresh trees: clear any chopped-tree state.
    World.treeHp.clear();
    World.lastChop = null;
    // ...and any saplings or trees grown from them.
    World.saplings.clear();
    World.plantedTrees.clear();
    // ...and any picked mushrooms.
    World.pickedMushrooms.clear();
    // ...and any grass tufts cut with a scythe.
    World.cutTufts.clear();
    // ...and the water cache (it is seed-derived).
    World.waterCache.clear();
  }

  /** Chopped trees: remaining HP per tree tile, keyed "tx,ty".
   * A tree starts at 3 HP; each chop takes 1 and gives 1 wood.
   * At 0 the tree has fallen (isTree is false) and stays down. */
  static treeHp = new Map<string, number>();
  /** Water per tile, keyed "tx,ty": ocean, river and tributary are
   * pure functions of the seed and the coords — the water never
   * moves — so the answer is cached the first time a tile is
   * asked about. isWater is the render loop's hottest call (it
   * runs isTributary's sines for every visible tile, every frame);
   * the cache takes it from ~15 sine calls to a Map lookup. */
  static waterCache = new Map<string, boolean>();
  /** Boulders mined away, by tile — mirrors treeHp. A boulder has
   * BOULDER_HP hits; at 0 it is gone and gives 1 stone. */
  static boulderHp = new Map<string, number>();
  static readonly BOULDER_HP = 3;
  static TREE_HP = 6;
  /** Mushrooms picked, by tile — a picked mushroom is gone (the
   * world is huge, so there are always more nearby). */
  static pickedMushrooms = new Set<string>();
  /** The last chop (tile + time), for the shake animation. */
  static lastChop: { key: string; at: number } | null = null;

  /** Saplings: young trees growing from a dropped sapling, keyed
   * "tx,ty" -> the tick they were planted on. A sapling is a small
   * sprout for SAPLING_GROW_TICKS, then a young tree for another
   * SAPLING_GROW_TICKS, then it becomes a full tree (it moves to
   * plantedTrees and behaves like any other tree: it blocks
   * movement and can be chopped). Saplings do NOT block movement
   * — you can walk through them. */
  static saplings = new Map<string, number>();
  static plantedTrees = new Set<string>();
  /** Ticks per growth stage (300 ticks = 180s = 3 real minutes).
   * Sapling 0–299, young tree 300–599, full tree at 600. */
  static SAPLING_GROW_TICKS = 300;

  /** Is there a growing sapling on this tile? */
  static isSapling(tx: number, ty: number): boolean {
    return World.saplings.has(tx + ',' + ty);
  }

  /** Growth stage of the sapling at (tx, ty): 0 = sprout, 1 = young
   * tree, or null if there is no sapling there (or it already grew
   * into a full tree). */
  static saplingStageAt(tx: number, ty: number, tick: number): 0 | 1 | null {
    const planted = World.saplings.get(tx + ',' + ty);
    if (planted === undefined) return null;
    const age = tick - planted;
    if (age < 0) return 0;
    if (age < World.SAPLING_GROW_TICKS) return 0;
    if (age < World.SAPLING_GROW_TICKS * 2) return 1;
    return null; // old enough to be a full tree (promoted by growSaplings)
  }

  /** Plant a sapling on a free tile. Returns false if the tile
   * cannot take one (water, a tree, a boulder, or already a
   * sapling). */
  static plantSapling(tx: number, ty: number, tick: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBoulder(tx, ty)) return false;
    const key = tx + ',' + ty;
    if (World.saplings.has(key)) return false;
    World.saplings.set(key, tick);
    return true;
  }

  /** Promote saplings old enough to be full trees (age >= 600
   * ticks): they leave the sapling map and join plantedTrees, so
   * isTree sees them and they block movement and can be chopped. */
  static growSaplings(tick: number): void {
    for (const [key, planted] of World.saplings) {
      if (tick - planted >= World.SAPLING_GROW_TICKS * 2) {
        World.saplings.delete(key);
        World.plantedTrees.add(key);
      }
    }
  }

  /** Is this tile a full tree that grew from a sapling? */
  static isPlantedTree(tx: number, ty: number): boolean {
    return World.plantedTrees.has(tx + ',' + ty);
  }

  /** Sapling entries (for saving). */
  static saplingEntries(): [string, number][] {
    return [...World.saplings.entries()];
  }

  /** Restore saplings from a save. */
  static setSaplings(entries: [string, number][]): void {
    World.saplings.clear();
    for (const [k, v] of entries) {
      if (typeof k === 'string' && typeof v === 'number' && v >= 0) World.saplings.set(k, v);
    }
  }

  /** Planted-tree entries (for saving). */
  static plantedTreeEntries(): string[] {
    return [...World.plantedTrees];
  }

  /** Restore planted trees from a save. */
  static setPlantedTrees(entries: string[]): void {
    World.plantedTrees.clear();
    for (const k of entries) {
      if (typeof k === 'string') World.plantedTrees.add(k);
    }
  }

  /** Remaining HP of the tree at (tx, ty) — 3 if never chopped. */
  static treeHpAt(tx: number, ty: number): number {
    return World.treeHp.get(tx + ',' + ty) ?? World.TREE_HP;
  }

  /** Chop the tree at (tx, ty): lose 1 HP. Returns true if a tree
   * was there to chop. The caller hands out the wood. */
  static chopTree(tx: number, ty: number, dmg = 1): boolean {
    if (!World.isTree(tx, ty)) return false;
    const key = tx + ',' + ty;
    const hp = World.treeHpAt(tx, ty) - dmg;
    World.treeHp.set(key, hp);
    World.lastChop = { key, at: performance.now() };
    return true;
  }

  /** Chopped-tree entries (for saving). */
  static treeHpEntries(): [string, number][] {
    return [...World.treeHp.entries()];
  }

  /** Restore chopped-tree state from a save. */
  static setTreeHp(entries: [string, number][]): void {
    World.treeHp.clear();
    for (const [k, v] of entries) {
      if (typeof k === 'string' && typeof v === 'number' && v >= 0 && v < World.TREE_HP) World.treeHp.set(k, v);
    }
  }

  static boulderHpAt(tx: number, ty: number): number {
    return World.boulderHp.get(tx + ',' + ty) ?? World.BOULDER_HP;
  }

  /** Mine the boulder at (tx, ty): lose `dmg` HP (1 by default, 2
   * with a pickaxe). Returns true if a boulder was there to mine.
   * The caller hands out the stone. */
  static mineBoulder(tx: number, ty: number, dmg = 1): boolean {
    if (!World.isBoulder(tx, ty)) return false;
    const key = tx + ',' + ty;
    const hp = World.boulderHpAt(tx, ty) - dmg;
    World.boulderHp.set(key, hp);
    return true;
  }

  /** Mined-boulder entries (for saving). */
  static boulderHpEntries(): [string, number][] {
    return [...World.boulderHp.entries()];
  }

  /** Restore mined-boulder state from a save. */
  static setBoulderHp(entries: [string, number][]): void {
    World.boulderHp.clear();
    for (const [k, v] of entries) {
      if (typeof k === 'string' && typeof v === 'number' && v >= 0 && v < World.BOULDER_HP) World.boulderHp.set(k, v);
    }
  }

  /** Picked-mushroom entries (for saving). */
  static pickedMushroomEntries(): string[] {
    return [...World.pickedMushrooms];
  }

  /** Restore picked-mushroom state from a save. */
  static setPickedMushrooms(entries: string[]): void {
    World.pickedMushrooms.clear();
    for (const k of entries) if (typeof k === 'string') World.pickedMushrooms.add(k);
  }

  /** Cut-tuft entries (for saving). */
  static cutTuftEntries(): string[] {
    return [...World.cutTufts];
  }

  /** Restore cut-tuft state from a save. */
  static setCutTufts(entries: string[]): void {
    World.cutTufts.clear();
    for (const k of entries) if (typeof k === 'string') World.cutTufts.add(k);
  }

  /** 0..2π phase derived from the seed (0 when the seed is 0, so the
   * original world is reproduced exactly). */
  private static seedPhase(): number {
    return ((World.seed % 1000) / 1000) * Math.PI * 2;
  }

  /** How far the river bands sit from their base latitude (64k), in
   * tiles. 0 at seed 0 (the original world), -16..+16 otherwise, so
   * every seed puts its rivers at a different latitude — always at
   * least ~6 tiles from spawn, so you never start in water. */
  static riverOffset(): number {
    if (World.seed === 0) return 0;
    return Math.floor(World.hash(9001, 8001) * 33) - 16;
  }

  /** The river centreline (y) for band k at column tx: the base
   * latitude 64k, shifted by the seed's river offset, winding toward
   * the ocean. */
  static riverCentreline(tx: number, k: number): number {
    const ph = World.seedPhase();
    return 64 * k + World.riverOffset()
      + 6 * Math.sin(tx * 0.045 + k * 2.1 + ph)
      + 3 * Math.sin(tx * 0.11 + k * 1.3 + ph);
  }

  /** Generated chunks, keyed "cx,cy". */
  private chunks = new Map<string, Chunk>();
  /** Foot traffic: passes over each tile, keyed "tx,ty". Walking the
   * same tiles wears the grass into a dirt path (see landColor). */
  private wear = new Map<string, number>();
  /** Built roads: tiles laid between settlements, keyed "tx,ty".
   * Unlike wear, a road is permanent — it never fades, and it
   * draws as packed dirt in the field, on the minimap and on the
   * world map. */
  private roads = new Set<string>();

  /** Chunk keys (for saving the explored area / fog of discovery). */
  chunkKeys(): string[] {
    return [...this.chunks.keys()];
  }

  /** Re-generate the given chunks (restoring the explored area). */
  restoreChunks(keys: string[]): void {
    for (const k of keys) {
      const [cx, cy] = k.split(',').map(Number);
      if (Number.isFinite(cx) && Number.isFinite(cy)) this.ensureChunk(cx, cy);
    }
  }

  /** Foot-traffic entries (for saving dirt paths). */
  wearEntries(): [string, number][] {
    return [...this.wear.entries()];
  }

  /** Restore foot traffic (dirt paths) from a save. */
  setWear(entries: [string, number][]): void {
    this.wear.clear();
    for (const [k, v] of entries) {
      if (typeof k === 'string' && typeof v === 'number' && v > 0) this.wear.set(k, Math.min(v, 50));
    }
  }

  /** Set one tile's wear directly (test hook — does not clear the
   * other entries the way setWear does). */
  setWearAt(tx: number, ty: number, n: number): void {
    if (n <= 0) this.wear.delete(tx + ',' + ty);
    else this.wear.set(tx + ',' + ty, Math.min(n, 50));
  }

  /** Lay one road tile (permanent — it never fades like wear). */
  addRoad(tx: number, ty: number): void {
    this.roads.add(tx + ',' + ty);
  }

  /** Is tile (tx, ty) part of a built road? */
  isRoad(tx: number, ty: number): boolean {
    return this.roads.has(tx + ',' + ty);
  }

  /** All road tiles, for saving. */
  roadKeys(): string[] {
    return [...this.roads];
  }

  /** Restore built roads from a save. */
  setRoads(keys: string[]): void {
    this.roads.clear();
    for (const k of keys) {
      if (typeof k === 'string' && /^-?\d+,-?\d+$/.test(k)) this.roads.add(k);
    }
  }

  /** Passes the player has made over tile (tx, ty). */
  wearAt(tx: number, ty: number): number {
    return this.wear.get(tx + ',' + ty) ?? 0;
  }

  /** Record one pass over tile (tx, ty). Capped so values stay small. */
  addWear(tx: number, ty: number): void {
    const k = tx + ',' + ty;
    this.wear.set(k, Math.min((this.wear.get(k) ?? 0) + 1, 50));
  }

  /** Regrowth: every worn tile loses one pass of wear — but a
   * real path holds. A faint trail (a couple of walks, wear 5 or
   * less) fades at the old speed, so grass grows back over it in
   * a minute or two. A worn path fades much slower the more it
   * has been walked: at wear 25 a pass only fades about one time
   * in eighteen, and a max-worn road (wear 50) about one time in
   * sixty — so a much-walked road stays dark for hours, while a
   * trail you only crossed twice is green again almost at once.
   * Entries that reach 0 are dropped. */
  decayWear(): void {
    for (const [k, v] of this.wear) {
      const p = v <= 5 ? 1 / (1 + v / 10) : (1 / (1 + v / 10)) * (5 / v);
      if (Math.random() >= p) continue;
      if (v <= 1) this.wear.delete(k);
      else this.wear.set(k, v - 1);
    }
  }

  /** 0..1: how far tile (tx, ty) has worn from grass toward dirt. */
  wearFraction(tx: number, ty: number): number {
    return Math.min(this.wearAt(tx, ty) / DIRT_WEAR_FULL, 1);
  }

  /** Land colour for a tile: grass green blended toward dirt brown
   * as foot traffic wears it (hue 108 -> 30, sat 46 -> 40), keeping
   * the per-tile lightness whisper so a path is not flat. The ground
   * also takes its region's biome colour — a forest is a darker
   * green, dry wastes are sandy tan, a marsh is a damp blue-green —
   * so a biome reads on the main view, the minimap and the world map. */
  static landColor(tx: number, ty: number, wearF: number): string {
    const v = World.hash(tx, ty);
    const biome = World.regionBiomeAt(tx, ty);
    // Base hue / lightness shift per biome (meadow is the default).
    const baseHue = biome === 'forest' ? 115 : biome === 'dry' ? 40 : biome === 'marsh' ? 140 : 108;
    const baseSat = biome === 'dry' ? 42 : 46;
    const lightShift = biome === 'forest' ? -8 : biome === 'dry' ? 6 : biome === 'marsh' ? -6 : 0;
    const light = 42 + Math.floor(v * 8) - 4 - Math.round(8 * wearF) + lightShift; // 38..46, -8 dark dirt, biome shift
    if (wearF <= 0) return `hsl(${baseHue}, ${baseSat}%, ${light}%)`;
    const hue = Math.round(baseHue - 78 * wearF);
    const sat = Math.round(baseSat - 6 * wearF);
    return `hsl(${hue}, ${sat}%, ${light}%)`;
  }

  /** Chunk coords containing tile (tx, ty). Floor division, so negative tiles work. */
  static chunkFor(tx: number, ty: number): { cx: number; cy: number } {
    return { cx: Math.floor(tx / CHUNK_TILES), cy: Math.floor(ty / CHUNK_TILES) };
  }

  /** Generate the chunk at (cx, cy) if it does not exist yet. */
  ensureChunk(cx: number, cy: number): Chunk {
    const key = cx + ',' + cy;
    let c = this.chunks.get(key);
    if (!c) {
      c = { cx, cy };
      this.chunks.set(key, c);
    }
    return c;
  }

  /** Generate the chunk containing tile (tx, ty). */
  ensureTile(tx: number, ty: number): Chunk {
    const { cx, cy } = World.chunkFor(tx, ty);
    return this.ensureChunk(cx, cy);
  }

  hasChunk(cx: number, cy: number): boolean {
    return this.chunks.has(cx + ',' + cy);
  }

  get chunkCount(): number {
    return this.chunks.size;
  }

  /** Min/max generated chunk coords, or null before anything generates.
   * The world map fits its view to this extent. */
  get chunkBounds(): { minCx: number; maxCx: number; minCy: number; maxCy: number } | null {
    if (this.chunks.size === 0) return null;
    let minCx = Infinity;
    let maxCx = -Infinity;
    let minCy = Infinity;
    let maxCy = -Infinity;
    for (const c of this.chunks.values()) {
      if (c.cx < minCx) minCx = c.cx;
      if (c.cx > maxCx) maxCx = c.cx;
      if (c.cy < minCy) minCy = c.cy;
      if (c.cy > maxCy) maxCy = c.cy;
    }
    return { minCx, maxCx, minCy, maxCy };
  }

  /** Deterministic 0..1 hash for a tile — same tile, same variation, every load. */
  static hash(tx: number, ty: number): number {
    // The seed mixes in, so a new seed re-rolls every hash-based
    // pattern (grass, trees, bushes, tufts). Seed 0 adds nothing,
    // so the original world is reproduced exactly.
    let h = (tx * 374761393 + ty * 668265263 + World.seed * 1013904223) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (((h ^ (h >>> 16)) >>> 0) % 1000) / 1000;
  }

  /**
   * The ocean's western coastline: tiles west of this x (at latitude
   * ty) are ocean. A wavy coast around x = -12, so from spawn (32,32)
   * the sea is ~38 tiles west.
   */
  static coastX(ty: number): number {
    const ph = World.seedPhase();
    return -12 + 8 * Math.sin(ty * 0.05 + ph) + 4 * Math.sin(ty * 0.13 + 1.7 + ph);
  }

  /** Deep water: the ocean west of the coast. Blocks movement (no swimming yet). */
  static isOcean(tx: number, ty: number): boolean {
    return tx < World.coastX(ty);
  }

  /**
   * Rivers run east-west, one every 64 tiles of latitude, winding
   * toward the ocean. Deep enough to block: you cannot walk across
   * (no bridges or fords yet) — they are real barriers, and the wide
   * 64-tile bands between them are open land. The band's latitude
   * shifts with the seed (riverOffset), so every seed's rivers sit
   * somewhere different.
   */
  static isRiver(tx: number, ty: number): boolean {
    const k0 = Math.round((ty - World.riverOffset()) / 64);
    for (let k = k0 - 1; k <= k0 + 1; k++) {
      if (Math.abs(ty - World.riverCentreline(tx, k)) < 1.2) return true;
    }
    return false;
  }

  /** A tributary's base x for river band k: 18-37 tiles from spawn,
   * west on even bands, east on odd ones, so it never traps the
   * player at spawn. Seed-derived, so each seed's tributaries sit
   * somewhere different. */
  static tribX(k: number): number {
    const d = 18 + Math.floor(World.hash(7001 + k * 131, 6001) * 20);
    return SPAWN.x + ((k & 1) === 0 ? -d : d);
  }

  /** A tributary: a narrow winding stream that flows into its river
   * from the land side (the side toward spawn), about 18 tiles long.
   * It is water, so it blocks movement and renders blue, like a
   * river — one per river band. */
  static isTributary(tx: number, ty: number): boolean {
    const k0 = Math.round((ty - World.riverOffset()) / 64);
    for (let k = k0 - 1; k <= k0 + 1; k++) {
      const x0 = World.tribX(k);
      // The river's centreline where the tributary meets it.
      const bandY = World.riverCentreline(x0, k);
      // The tributary runs from the river toward spawn (the land
      // side): south of a north river, north of a south river.
      const dir = bandY < SPAWN.y ? 1 : -1;
      const lo = dir === 1 ? bandY : bandY - 18;
      const hi = dir === 1 ? bandY + 18 : bandY;
      if (ty < lo || ty > hi) continue;
      const ph = World.hash(8001 + k * 173, 7001) * Math.PI * 2;
      const centre = x0 + 5 * Math.sin(ty * 0.09 + ph);
      if (Math.abs(tx - centre) < 0.8) return true;
    }
    return false;
  }

  /** Any water: ocean, river or tributary. */
  static isWater(tx: number, ty: number): boolean {
    const key = tx + ',' + ty;
    const cached = World.waterCache.get(key);
    if (cached !== undefined) return cached;
    const w = World.isOcean(tx, ty) || World.isRiver(tx, ty) || World.isTributary(tx, ty);
    World.waterCache.set(key, w);
    return w;
  }

  /**
   * Named regions: the world is divided into 64x64-tile areas (4x4
   * chunks), each with a random name and a biome. The name and biome
   * come from hashing the region coords, so a new seed names and
   * biomes every region differently — and the same seed always
   * recreates the same regions. The region you start in (0,0) is
   * always Hollowvale, a meadow.
   */
  static REGION_TILES = 64;

  /** Region coords containing tile (tx, ty). Floor division, so negative tiles work. */
  static regionFor(tx: number, ty: number): { rx: number; ry: number } {
    return { rx: Math.floor(tx / World.REGION_TILES), ry: Math.floor(ty / World.REGION_TILES) };
  }

  /** A region's biome: meadow (half the land), forest, dry wastes,
   * or marsh. The starting region is always a meadow. */
  static regionBiome(rx: number, ry: number): 'meadow' | 'forest' | 'dry' | 'marsh' {
    if (rx === 0 && ry === 0) return 'meadow';
    const v = World.hash(rx + 2001, ry + 3001);
    if (v < 0.5) return 'meadow';
    if (v < 0.7) return 'forest';
    if (v < 0.85) return 'dry';
    return 'marsh';
  }

  /** A region's name: the starting region is Hollowvale; every other
   * region is a random two-part name (Oakwood, Duskmere, Stonehollow
   * ...) plus its biome word (Forest, Marsh, Wastes, Meadow). The
   * parts are hash-picked, so a new seed renames every region. */
  static regionName(rx: number, ry: number): string {
    if (rx === 0 && ry === 0) return 'Hollowvale';
    const FIRST = ['Oak', 'Dusk', 'Stone', 'Ember', 'Thorn', 'Silver', 'Moss', 'Raven', 'Gold', 'Iron', 'Ash', 'Birch', 'Willow', 'Hawk', 'Wolf', 'Star', 'Moon', 'Mist', 'Fog', 'Rowan'];
    const SECOND = ['wood', 'mere', 'hollow', 'field', 'wick', 'pine', 'light', 'leaf', 'hold', 'ford', 'shire', 'vale', 'brook', 'fall', 'moor', 'heath', 'dale', 'gate', 'crest', 'run'];
    const WORD: Record<string, string> = { meadow: 'Meadow', forest: 'Forest', dry: 'Wastes', marsh: 'Marsh' };
    const biome = World.regionBiome(rx, ry);
    const f = FIRST[Math.floor(World.hash(rx + 4001, ry + 5001) * FIRST.length)];
    const s = SECOND[Math.floor(World.hash(rx + 6001, ry + 7001) * SECOND.length)];
    return `${f}${s} ${WORD[biome]}`;
  }

  /** The name of the region tile (tx, ty) is in. */
  static regionNameAt(tx: number, ty: number): string {
    const { rx, ry } = World.regionFor(tx, ty);
    return World.regionName(rx, ry);
  }

  /** The biome of the region tile (tx, ty) is in. */
  static regionBiomeAt(tx: number, ty: number): 'meadow' | 'forest' | 'dry' | 'marsh' {
    const { rx, ry } = World.regionFor(tx, ty);
    return World.regionBiome(rx, ry);
  }

  /** A tile is in a forest region (dense trees, dark ground). */
  static isForest(tx: number, ty: number): boolean {
    return World.regionBiomeAt(tx, ty) === 'forest';
  }

  /** A tile is in a dry wastes region (sandy ground, more rocks). */
  static isDry(tx: number, ty: number): boolean {
    return World.regionBiomeAt(tx, ty) === 'dry';
  }

  /** A tile is in a marsh region (damp ground, more tufts and flowers). */
  static isMarsh(tx: number, ty: number): boolean {
    return World.regionBiomeAt(tx, ty) === 'marsh';
  }

  /**
   * Vegetation, placed deterministically by hashing offset coords so
   * each kind rolls independently of the grass lightness hash. Trees
   * block movement; bushes and grass tufts are walkable scenery.
   * Nothing grows on water, and no tree grows within 5 tiles of
   * spawn. Density follows the region's biome: a forest is thick
   * with trees (~8%), a dry wastes is nearly treeless (~0.5%) with
   * more rocks, a marsh is thick with tufts and flowers; a meadow
   * is the middle ground (~2% trees, ~4% bushes, ~15% tufts).
   */
  static isTree(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty)) return false;
    if (World.treeHpAt(tx, ty) <= 0) return false; // chopped down
    // A tree grown from a sapling counts as a tree even near the
    // spawn (the clear radius only applies to generated trees).
    if (World.plantedTrees.has(tx + ',' + ty)) return true;
    if (Math.abs(tx - SPAWN.x) <= TREE_CLEAR_RADIUS && Math.abs(ty - SPAWN.y) <= TREE_CLEAR_RADIUS) return false;
    const biome = World.regionBiomeAt(tx, ty);
    const density = biome === 'forest' ? 0.08 : biome === 'dry' ? 0.005 : biome === 'marsh' ? 0.01 : 0.02;
    return World.hash(tx + 733, ty + 911) < density;
  }

  static isBush(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty)) return false;
    const biome = World.regionBiomeAt(tx, ty);
    return World.hash(tx + 1499, ty + 733) < (biome === 'forest' ? 0.02 : 0.04);
  }

  static isTuft(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBush(tx, ty)) return false;
    if (World.cutTufts.has(tx + ',' + ty)) return false;
    const biome = World.regionBiomeAt(tx, ty);
    return World.hash(tx + 2111, ty + 1709) < (biome === 'marsh' ? 0.25 : biome === 'dry' ? 0.05 : 0.15);
  }

  /** Boulders (~1% of land, ~4% in dry wastes) block movement, like
   * trees. Small rocks (~2%) are walkable scenery. Wild flowers
   * (~5%, ~8% in a marsh, ~2% in dry wastes) are walkable too.
   * Nothing sits on water or on a tree, and no boulder grows within
   * 5 tiles of spawn (so you never start stuck). */
  static isBoulder(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty)) return false;
    if (World.boulderHpAt(tx, ty) <= 0) return false; // mined away
    if (Math.abs(tx - SPAWN.x) <= TREE_CLEAR_RADIUS && Math.abs(ty - SPAWN.y) <= TREE_CLEAR_RADIUS) return false;
    const biome = World.regionBiomeAt(tx, ty);
    return World.hash(tx + 2909, ty + 1709) < (biome === 'dry' ? 0.04 : 0.01);
  }

  static isRock(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBoulder(tx, ty)) return false;
    return World.hash(tx + 3301, ty + 2801) < 0.02;
  }

  static isFlower(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBush(tx, ty) || World.isTuft(tx, ty) || World.isBoulder(tx, ty) || World.isRock(tx, ty)) return false;
    const biome = World.regionBiomeAt(tx, ty);
    return World.hash(tx + 4201, ty + 3901) < (biome === 'marsh' ? 0.08 : biome === 'dry' ? 0.02 : 0.05);
  }

  /** Wild mushrooms: an easy food to find when starting — they grow
   * in damp shade (forest and marsh most, a few in a meadow, almost
   * none in a dry wastes). Walkable, like a flower; tap one to pick
   * it. A picked mushroom is gone. */
  static isMushroom(tx: number, ty: number): boolean {
    if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBush(tx, ty) || World.isTuft(tx, ty) || World.isBoulder(tx, ty) || World.isRock(tx, ty) || World.isFlower(tx, ty)) return false;
    if (World.pickedMushrooms.has(tx + ',' + ty)) return false;
    const biome = World.regionBiomeAt(tx, ty);
    return World.hash(tx + 5101, ty + 4701) < (biome === 'forest' ? 0.05 : biome === 'marsh' ? 0.04 : biome === 'dry' ? 0.01 : 0.03);
  }

  /** Pick the mushroom on this tile. Returns false if there is
   * none there. */
  static pickMushroom(tx: number, ty: number): boolean {
    if (!World.isMushroom(tx, ty)) return false;
    World.pickedMushrooms.add(tx + ',' + ty);
    return true;
  }

  /** Cut a grass tuft away (the scythe clears it). Returns false
   * if there is no tuft there. */
  static cutTuft(tx: number, ty: number): boolean {
    if (!World.isTuft(tx, ty)) return false;
    World.cutTufts.add(tx + ',' + ty);
    return true;
  }

  /** Grass tufts cut away with a scythe, by tile. */
  static cutTufts = new Set<string>();

  /** A flower's colour, picked by hash: red, yellow, white or purple. */
  static flowerColor(tx: number, ty: number): string {
    const v = World.hash(tx + 5101, ty + 4701);
    if (v < 0.25) return 'hsl(0, 70%, 55%)';
    if (v < 0.5) return 'hsl(50, 90%, 55%)';
    if (v < 0.75) return 'hsl(0, 0%, 92%)';
    return 'hsl(280, 60%, 62%)';
  }

  /** ~40% of trees are pines (a triangular evergreen); the rest are
   * round leafy trees. */
  static isPine(tx: number, ty: number): boolean {
    return World.hash(tx + 4001, ty + 3001) < 0.4;
  }

  /** Draw every visible grass tile. Speckles are individual fillRect dots. */
  /** Ground only: water, grass, dirt, biome tints, grass blades.
   * No vegetation — the render draws sun shadows after this and
   * before drawVegetation, so shadows lie on the ground and under
   * the trees. */
  drawGround(ctx: CanvasRenderingContext2D, camX: number, camY: number, viewW: number, viewH: number, tick: number): void {
    const x0 = Math.floor(camX / TILE);
    const y0 = Math.floor(camY / TILE);
    const x1 = Math.floor((camX + viewW) / TILE);
    const y1 = Math.floor((camY + viewH) / TILE);

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        // Generate the chunk this tile belongs to as it comes into view.
        this.ensureTile(tx, ty);
        // World coordinates: the render transform already applies the
        // camera + zoom, so do NOT subtract camX/camY here. Subtracting
        // them too (the v4 zoom bug) applied the camera twice and
        // shifted the terrain off-screen, leaving flat background fill
        // across most of the view. camX/camY are only for culling above.
        let px = tx * TILE;
        const py = ty * TILE;
        const v = World.hash(tx, ty);
        const tiles = tileImages();
        if (World.isWater(tx, ty)) {
          // Water: the pack's animated water tile (3 frames, one per
          // tick) — crisp pixel art, 16px scaled to the 32px tile.
          // Falls back to the flat blue until the art loads.
          if (tiles) {
            const frame = tiles.water[((tick % 3) + 3) % 3];
            ctx.drawImage(frame, px, py, TILE, TILE);
          } else {
            const light = 46 + Math.floor(v * 6) - 3; // 43..49
            ctx.fillStyle = `hsl(212, 62%, ${light}%)`;
            ctx.fillRect(px, py, TILE, TILE);
          }
          continue;
        }
        // Base grass with a ±4% lightness whisper, blended toward
        // dirt brown where foot traffic has worn the tile. The pack's
        // grass tile (6 variants, one per tile by hash) replaces the
        // flat colour; the dirt tile fades in over it as the wear
        // grows, so a path wears in under your feet in real art.
        // Dry wastes use the autumn grass; forest and marsh keep the
        // grass tile with a translucent biome tint. Falls back to
        // the procedural colour until the art loads. A built road
        // is packed dirt at full strength — it never fades.
        const wearF = this.isRoad(tx, ty) ? 1 : this.wearFraction(tx, ty);
        const biome = World.regionBiomeAt(tx, ty);
        if (tiles) {
          const grassSet = biome === 'dry' ? tiles.autumn : tiles.grass;
          const grass = grassSet[Math.floor(World.hash(tx + 7000, ty + 7000) * grassSet.length) % grassSet.length];
          ctx.drawImage(grass, px, py, TILE, TILE);
          if (wearF > 0) {
            const dirt = tiles.dirt[Math.floor(World.hash(tx + 8000, ty + 8000) * tiles.dirt.length) % tiles.dirt.length];
            ctx.globalAlpha = wearF;
            ctx.drawImage(dirt, px, py, TILE, TILE);
            ctx.globalAlpha = 1;
          }
          if (biome === 'forest') {
            ctx.fillStyle = 'rgba(0, 40, 0, 0.20)';
            ctx.fillRect(px, py, TILE, TILE);
          } else if (biome === 'marsh') {
            ctx.fillStyle = 'rgba(0, 60, 60, 0.15)';
            ctx.fillRect(px, py, TILE, TILE);
          }
        } else {
          ctx.fillStyle = World.landColor(tx, ty, wearF);
          ctx.fillRect(px, py, TILE, TILE);
        }
        // One or two darker blades of grass on some tiles — they
        // thin out as the dirt takes over (gone past half-worn).
        if (v > 0.72 && wearF < 0.5) {
          ctx.fillStyle = 'rgba(0, 60, 0, 0.18)';
          const ox = Math.floor(World.hash(tx + 1000, ty) * 26) + 2;
          const oy = Math.floor(World.hash(tx, ty + 1000) * 26) + 2;
          ctx.fillRect(px + ox, py + oy, 2, 3);
          ctx.fillRect(px + ((ox + 9) % 28), py + ((oy + 13) % 28), 2, 3);
        }
      }
    }
  }

  /** Vegetation only: trees, saplings, boulders, rocks, bushes,
   * flowers, tufts. Drawn after the sun shadows, so the trees stand
   * on top of their own shadows. */
  drawVegetation(ctx: CanvasRenderingContext2D, camX: number, camY: number, viewW: number, viewH: number, tick: number, pressAt?: (tx: number, ty: number) => GrassPress | null): void {
    const now = performance.now();
    const x0 = Math.floor(camX / TILE);
    const y0 = Math.floor(camY / TILE);
    const x1 = Math.floor((camX + viewW) / TILE);
    const y1 = Math.floor((camY + viewH) / TILE);

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        this.ensureTile(tx, ty);
        let px = tx * TILE;
        const py = ty * TILE;
        // Vegetation on top of the ground. A tree is a trunk with a
        // canopy — a round leafy crown, or a pine's stacked triangles
        // — not a shrub: the trunk reads at the bottom of the tile
        // and the canopy sits above it. The canopy sways gently
        // in the same wind as the grass (the trunk does not move).
        if (World.isTree(tx, ty)) {
          // A chopped tree is smaller (its canopy shrinks with each
          // hit) and shakes briefly right after a chop.
          const hp = World.treeHpAt(tx, ty);
          const dmg = 1 - (World.TREE_HP - hp) * (0.36 / World.TREE_HP); // 1.0 down to 0.64 at the fall
          const shake = World.lastChop && World.lastChop.key === tx + ',' + ty && performance.now() - World.lastChop.at < 200
            ? Math.round(Math.sin(performance.now() / 25) * 2) : 0;
          const sway = windSwayAt(now, tx, ty) * 1.2;
          px += shake + sway;
          // Trunk (brown, at the bottom centre of the tile).
          ctx.fillStyle = 'hsl(25, 55%, 28%)';
          ctx.fillRect(px + 14 - sway, py + 20, 4, 10);
          if (World.isPine(tx, ty)) {
            // Pine: three stacked triangles, dark green, widest at the bottom.
            ctx.fillStyle = 'hsl(130, 45%, 24%)';
            ctx.beginPath();
            ctx.moveTo(px + 16, py + 1);
            ctx.lineTo(px + 24, py + 14);
            ctx.lineTo(px + 8, py + 14);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = 'hsl(130, 48%, 28%)';
            ctx.beginPath();
            ctx.moveTo(px + 16, py + 7);
            ctx.lineTo(px + 26, py + 21);
            ctx.lineTo(px + 6, py + 21);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = 'hsl(130, 50%, 32%)';
            ctx.beginPath();
            ctx.moveTo(px + 16, py + 13);
            ctx.lineTo(px + 25, py + 25);
            ctx.lineTo(px + 7, py + 25);
            ctx.closePath();
            ctx.fill();
          } else {
            // Leafy tree: a cluster of round canopy circles above the trunk.
            ctx.fillStyle = 'hsl(122, 45%, 24%)';
            ctx.beginPath();
            ctx.arc(px + 16, py + 11, 12 * dmg, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'hsl(122, 48%, 30%)';
            ctx.beginPath();
            ctx.arc(px + 9, py + 16, 7 * dmg, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(px + 23, py + 16, 7 * dmg, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'hsl(122, 55%, 38%)';
            ctx.beginPath();
            ctx.arc(px + 13, py + 8, 6 * dmg, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (World.isSapling(tx, ty)) {
          // A growing sapling: a small sprout (stage 0) or a young
          // tree (stage 1). It does not block movement — you can
          // walk through it — until it grows into a full tree.
          const stage = World.saplingStageAt(tx, ty, tick);
          if (stage === 0) {
            // Sprout: a short green stem with two little leaves.
            ctx.strokeStyle = 'hsl(130, 55%, 32%)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(px + 16, py + 26);
            ctx.lineTo(px + 16, py + 18);
            ctx.stroke();
            ctx.fillStyle = 'hsl(130, 60%, 38%)';
            ctx.beginPath();
            ctx.arc(px + 12, py + 18, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(px + 20, py + 18, 4, 0, Math.PI * 2);
            ctx.fill();
          } else if (stage === 1) {
            // Young tree: a thin trunk and a small round canopy.
            ctx.fillStyle = 'hsl(25, 55%, 28%)';
            ctx.fillRect(px + 15, py + 20, 3, 8);
            ctx.fillStyle = 'hsl(122, 48%, 30%)';
            ctx.beginPath();
            ctx.arc(px + 16, py + 15, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'hsl(122, 55%, 38%)';
            ctx.beginPath();
            ctx.arc(px + 13, py + 12, 4, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (World.isBoulder(tx, ty)) {
          // Boulder: a big grey rounded rock with a lighter top.
          ctx.fillStyle = 'hsl(0, 0%, 42%)';
          ctx.beginPath();
          ctx.arc(px + 16, py + 17, 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'hsl(0, 0%, 58%)';
          ctx.beginPath();
          ctx.arc(px + 12, py + 13, 7, 0, Math.PI * 2);
          ctx.fill();
        } else if (World.isRock(tx, ty)) {
          // Small rocks: a few grey pebbles.
          ctx.fillStyle = 'hsl(0, 0%, 55%)';
          ctx.beginPath();
          ctx.arc(px + 12, py + 20, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(px + 20, py + 22, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'hsl(0, 0%, 65%)';
          ctx.beginPath();
          ctx.arc(px + 17, py + 16, 3, 0, Math.PI * 2);
          ctx.fill();
        } else if (World.isBush(tx, ty)) {
          // A bush sways a little in the wind (stiffer than grass).
          const sway = windSwayAt(now, tx, ty) * 0.5;
          ctx.fillStyle = 'hsl(115, 42%, 30%)';
          ctx.beginPath();
          ctx.arc(px + 16 + sway, py + 18, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'hsl(115, 48%, 38%)';
          ctx.beginPath();
          ctx.arc(px + 14 + sway, py + 16, 5, 0, Math.PI * 2);
          ctx.fill();
        } else if (World.isFlower(tx, ty)) {
          // Wild flower: a short stem and a coloured head. The
          // stem leans with the wind; the head moves with it.
          const sway = windSwayAt(now, tx, ty) * 0.6;
          const bx = px + 10 + Math.floor(World.hash(tx + 600, ty) * 12);
          const by = py + 14 + Math.floor(World.hash(tx, ty + 600) * 8);
          ctx.strokeStyle = 'hsl(120, 45%, 30%)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(bx, by + 7);
          ctx.lineTo(bx + sway, by);
          ctx.stroke();
          ctx.fillStyle = World.flowerColor(tx, ty);
          ctx.beginPath();
          ctx.arc(bx + sway, by - 2, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'hsl(50, 90%, 60%)';
          ctx.beginPath();
          ctx.arc(bx + sway, by - 2, 1, 0, Math.PI * 2);
          ctx.fill();
        } else if (World.isMushroom(tx, ty)) {
          // Wild mushroom: a short cream stem and a brown cap with
          // a lighter spot — an easy food to spot and pick.
          const bx = px + 10 + Math.floor(World.hash(tx + 600, ty) * 12);
          const by = py + 16 + Math.floor(World.hash(tx, ty + 600) * 8);
          ctx.fillStyle = 'hsl(40, 30%, 85%)';
          ctx.fillRect(bx - 1, by, 3, 7);
          ctx.fillStyle = 'hsl(25, 55%, 38%)';
          ctx.beginPath();
          ctx.arc(bx, by, 6, Math.PI, 0);
          ctx.fill();
          ctx.fillStyle = 'hsl(40, 60%, 80%)';
          ctx.beginPath();
          ctx.arc(bx - 2, by - 2, 1.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (World.isTuft(tx, ty)) {
          // A grass tuft: three blades. The wind bends each blade
          // (more at the tip, none at the root), and a footstep
          // presses it down to a little under half its height and
          // leans it the way the walker went — then it springs
          // back, swinging past straight before it settles.
          const sway = windSwayAt(now, tx, ty);
          const press = pressAt ? pressAt(tx, ty) : null;
          const pressAmt = press ? press.press : 0;
          const hScale = 1 - 0.55 * Math.max(0, pressAmt);
          const lean = press ? pressAmt * 3 * press.dx : 0;
          ctx.strokeStyle = 'hsl(95, 55%, 48%)';
          ctx.lineWidth = 1.5;
          const bx = px + 8 + Math.floor(World.hash(tx + 300, ty) * 14);
          const by = py + 12 + Math.floor(World.hash(tx, ty + 300) * 10);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx - 2 + sway + lean, by - 7 * hScale);
          ctx.moveTo(bx + 3, by);
          ctx.lineTo(bx + 3 + sway + lean, by - 8 * hScale);
          ctx.moveTo(bx + 6, by);
          ctx.lineTo(bx + 8 + sway + lean, by - 6 * hScale);
          ctx.stroke();
        }
      }
    }
  }

  /** Draw the whole world: ground, then vegetation. The main
   * render calls drawGround and drawVegetation separately with the
   * sun shadows in between. */
  draw(ctx: CanvasRenderingContext2D, camX: number, camY: number, viewW: number, viewH: number, tick: number): void {
    this.drawGround(ctx, camX, camY, viewW, viewH, tick);
    this.drawVegetation(ctx, camX, camY, viewW, viewH, tick);
  }
}
