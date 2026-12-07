// Pixel Village Pack (CC0, by lazydev) — tile + icon loading.
// The pack lives in public/assets/pixel-village/ and is served
// relative to the page, so the paths work both locally and on
// GitHub Pages (no leading slash — the site sits under a subpath).
// Images load async; the world falls back to its procedural fill
// until a tile is ready, so the game never waits on art.

const BASE = 'assets/pixel-village/';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('failed to load ' + src));
    img.src = src;
  });
}

/** The ground/water tile sets, once loaded (null until then). */
export interface TileSet {
  /** Meadow/forest grass, 6 variants. */
  grass: HTMLImageElement[];
  /** Worn dirt, 4 variants. */
  dirt: HTMLImageElement[];
  /** Water, 3 animation frames (cycle by tick). */
  water: HTMLImageElement[];
  /** Dry-wastes autumn grass, 4 variants. */
  autumn: HTMLImageElement[];
}

let tiles: TileSet | null = null;
let tilesPromise: Promise<TileSet> | null = null;

/** Start loading the ground/water tiles (idempotent). Resolves
 * with the set; a single failed file rejects the whole set and
 * the world keeps its procedural fill. */
export function loadTiles(): Promise<TileSet> {
  if (tilesPromise) return tilesPromise;
  tilesPromise = (async () => {
    const [grass, dirt, water, autumn] = await Promise.all([
      Promise.all([0, 1, 2, 3, 4, 5].map((i) => loadImage(`${BASE}tiles/grass_${i}.png`))),
      Promise.all([0, 1, 2, 3].map((i) => loadImage(`${BASE}tiles/dirt_${i}.png`))),
      Promise.all([0, 1, 2].map((i) => loadImage(`${BASE}tiles/water_${i}.png`))),
      Promise.all([0, 1, 2, 3].map((i) => loadImage(`${BASE}tiles/grass_autumn_${i}.png`))),
    ]);
    tiles = { grass, dirt, water, autumn };
    return tiles;
  })();
  // A failed load must not poison later calls — retry next time.
  tilesPromise.catch(() => {
    tilesPromise = null;
  });
  return tilesPromise;
}

/** The loaded tile set, or null while it is still loading (or if
 * loading failed). The world uses its procedural fill then. */
export function tileImages(): TileSet | null {
  return tiles;
}

/** Animal sprites, once loaded (null until then). One entry per
 * kind: the idle frames and the walk frames. The game falls back
 * to a small coloured circle until a kind's art is ready, so it
 * never waits on art. */
export interface AnimalSprites {
  idle: HTMLImageElement[];
  walk: HTMLImageElement[];
}

let animalSprites: Partial<Record<string, AnimalSprites>> = {};
let animalPromise: Promise<void> | null = null;

/** Start loading every animal's frames (idempotent). Resolves
 * when they are all ready; a single failed file is skipped for
 * that kind and the fallback drawing is used instead. */
export function loadAnimalSprites(defs: { kind: string; idle: string[]; walk: string[] }[]): Promise<void> {
  if (animalPromise) return animalPromise;
  animalPromise = (async () => {
    for (const def of defs) {
      const loadOne = async (src: string): Promise<HTMLImageElement | null> => {
        try {
          return await loadImage(`${BASE}${src}`);
        } catch {
          return null;
        }
      };
      const idle = (await Promise.all(def.idle.map(loadOne))).filter((i): i is HTMLImageElement => !!i);
      const walk = (await Promise.all(def.walk.map(loadOne))).filter((i): i is HTMLImageElement => !!i);
      if (idle.length > 0 || walk.length > 0) {
        animalSprites[def.kind] = { idle: idle.length > 0 ? idle : walk, walk: walk.length > 0 ? walk : idle };
      }
    }
  })();
  animalPromise.catch(() => {
    animalPromise = null;
  });
  return animalPromise;
}

/** The loaded frames for one animal kind, or null while they are
 * still loading (or if that kind's art failed). */
export function animalSprite(kind: string): AnimalSprites | null {
  return animalSprites[kind] ?? null;
}

/** The player's sprite — the user's own character art (front, side,
 * back), once loaded (null until then). The side pose faces right;
 * the game flips it for facing left. Each direction has 6 walk
 * frames (row 0 of the sprite sheet); frame 0 is the idle pose. */
export interface PlayerSprites {
  front: HTMLImageElement[];
  side: HTMLImageElement[];
  back: HTMLImageElement[];
}

const WALK_FRAMES = 6;

let player: PlayerSprites | null = null;
let playerPromise: Promise<PlayerSprites> | null = null;

/** Start loading the player sprite (idempotent). Resolves with the
 * walk frames per direction; a failure rejects and the game keeps
 * its procedural player drawing. */
export function loadPlayerSprites(): Promise<PlayerSprites> {
  if (playerPromise) return playerPromise;
  playerPromise = (async () => {
    // The player's own sprite lives in assets/player/ (not in the
    // Pixel Village Pack folder). Row 0 of the sheet is the walk
    // cycle: 6 frames per direction, frame 0 idle.
    const load = (dir: string) =>
      Promise.all(
        Array.from({ length: WALK_FRAMES }, (_, i) => loadImage(`assets/player/walk/${dir}_${i}.png`)),
      );
    const [front, side, back] = await Promise.all([load('front'), load('side'), load('back')]);
    player = { front, side, back };
    return player;
  })();
  playerPromise.catch(() => {
    playerPromise = null;
  });
  return playerPromise;
}

/** The loaded player sprite, or null while it is still loading (or
 * if loading failed). The game draws its procedural player then. */
export function playerSprites(): PlayerSprites | null {
  return player;
}

/** Eve's sprite — her own character art (front, side, back), once
 * loaded (null until then). The side pose faces right; the game
 * flips it for facing left. Each direction has 6 walk frames (row 0
 * of her sprite sheet); frame 0 is the idle pose. */
export type EveSprites = PlayerSprites;

let eve: EveSprites | null = null;
let evePromise: Promise<EveSprites> | null = null;

/** Start loading Eve's sprite (idempotent). Resolves with the walk
 * frames per direction; a failure rejects and the game keeps its
 * procedural Eve drawing. */
export function loadEveSprites(): Promise<EveSprites> {
  if (evePromise) return evePromise;
  evePromise = (async () => {
    // Eve's own sprite lives in assets/eve/ (not in the Pixel
    // Village Pack folder). Row 0 of the sheet is the walk cycle:
    // 6 frames per direction, frame 0 idle.
    const load = (dir: string) =>
      Promise.all(
        Array.from({ length: WALK_FRAMES }, (_, i) => loadImage(`assets/eve/walk/${dir}_${i}.png`)),
      );
    const [front, side, back] = await Promise.all([load('front'), load('side'), load('back')]);
    eve = { front, side, back };
    return eve;
  })();
  evePromise.catch(() => {
    evePromise = null;
  });
  return evePromise;
}

/** The loaded Eve sprite, or null while it is still loading (or if
 * loading failed). The game draws its procedural Eve then. */
export function eveSprites(): EveSprites | null {
  return eve;
}

/** Item icon for a game item id, as a pack image path (relative).
 * Matches the pack's own art: the log pile is the wood, the blue
 * sapphire reads as a blueberry at icon size, the apple is the
 * golden apple, the leaf is the sapling, the bed and table are
 * the pack's own props, and the wooden wall is the plank texture. */
import { BUILDINGS, BUILDING_OBJECTS, blueprintId } from './buildings';

export const ITEM_ICON_SRC: Record<string, string> = {
  wood: `${BASE}decor/log_pile.png`,
  berry: `${BASE}icons-50/16px/gem-sapphire.png`,
  goldenApple: `${BASE}icons-50/16px/food-apple.png`,
  bed: `${BASE}props/bed.png`,
  sapling: `${BASE}icons-50/16px/herb-leaf.png`,
  craftingTable: `${BASE}props/table.png`,
  plank: `${BASE}tiles/wall_wood_0.png`,
  stone: `${BASE}icons-50/16px/ore-copper.png`,
  chest: `${BASE}storage/crate_big.png`,
  wall: `${BASE}tiles/wall_wood_1.png`,
  stick: 'assets/tools/stick.png',
  woodAxe: `${BASE}icons-50/16px/axe-wood.png`,
  woodSword: `${BASE}icons-50/16px/sword-forest.png`,
  woodPickaxe: `${BASE}icons/copper_pickaxe.png`,
  woodHammer: 'assets/tools/hammer.png',
  mushroom: `${BASE}icons-50/16px/herb-mushroom.png`,
  grassSeed: 'assets/tools/grass-seed.png',
  wheatSeed: 'assets/tools/wheat-seed.png',
  wheat: 'assets/tools/wheat.png',
  bread: `${BASE}icons-50/16px/food-bread.png`,
  woodBowl: 'assets/tools/wood-bowl.png',
  mushroomSoup: 'assets/tools/mushroom-soup.png',
  scythe: 'assets/tools/scythe.png',
  stoneHoe: 'assets/tools/stone-hoe.png',
  waterBottle: `${BASE}icons-50/16px/potion-empty.png`,
  waterBottleFull: `${BASE}icons-50/16px/potion-blue.png`,
  waterWell: `${BASE}decor/well.png`,
  // Animal drops.
  rawChicken: `${BASE}icons-50/16px/food-meat.png`,
  rawMeat: `${BASE}icons-50/16px/food-meat.png`,
  frogLeg: `${BASE}icons-50/16px/food-meat.png`,
  feather: `${BASE}icons-50/16px/herb-leaf.png`,
  string: `${BASE}mine/rope_coil.png`,
  leather: `${BASE}icons-50/16px/armor-leather.png`,
  backpack: `${BASE}icons-50/16px/armor-leather.png`,
  wolfPelt: `${BASE}icons/wolf_pelt.png`,
  slimeGel: `${BASE}icons/slime_gel.png`,
  batWing: `${BASE}icons/bat_wing.png`,
};

// Building blueprints and craftable objects use their own art as
// their icon (the building sprite, the object sprite).
for (const b of BUILDINGS) ITEM_ICON_SRC[blueprintId(b.id)] = b.sprite;
for (const o of BUILDING_OBJECTS) ITEM_ICON_SRC[o.id] = o.sprite;
