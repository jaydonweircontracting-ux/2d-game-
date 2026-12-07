// Hollowvale v1 — blank world: green grass + player sprite + tick clock.
// Game loop: requestAnimationFrame ONLY draws. All logic advances on the
// 600ms tick clock (see tick.ts). While a direction is held the player
// steps exactly 1 tile per tick; the sprite glides between tiles.

import { TickClock } from './tick';
import { World, TILE, CHUNK_TILES, SPAWN } from './world';
import { generateDungeon, isDungeonWalkable, type DungeonLayout } from './dungeon';
import { Input, type Dir } from './input';
import { loadTiles, loadPlayerSprites, playerSprites, loadEveSprites, eveSprites, loadAnimalSprites, animalSprite, tileImages, ITEM_ICON_SRC } from './assets';
import { ANIMAL_DEFS, ANIMAL_START, ANIMAL_CAP, ANIMAL_RESPAWN_EVERY, ANIMAL_MIN_SEPARATION, cheb, type AnimalKind } from './animals';
import { windSwayAt } from './world';
import { BUILDINGS, BUILDING_OBJECTS, blueprintId, isBlueprintId, buildingForBlueprint, buildingById } from './buildings';
import { setupSimView } from './simView';

interface Vec {
  x: number;
  y: number;
}

/** RuneScape run speed: tiles stepped per 600ms tick. */
const RUN_TILES_PER_TICK = 2;

/** Dungeon loot, drawn on the floor: one emoji per item kind. */
const DUNGEON_LOOT_EMOJI: Record<string, string> = {
  gold: '🪙',
  bread: '🍞',
  mushroom: '🍄',
  slimeGel: '🟢',
  batWing: '🦇',
  rawMeat: '🍖',
  leather: '🟤',
  feather: '🪶',
  wood: '🪵',
  stone: '🪨',
  rawChicken: '🍗',
  frogLeg: '🍗',
  string: '🧵',
};
/** Zoom limits and per-tap step (x1.25). */
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 5;
const ZOOM_STEP = 1.25;
/** Minimap: a 32x32-tile window around the player at 4px per tile. */
const MINIMAP_TILES = 32;
const MINIMAP_SCALE = 4;
const MINIMAP_PX = 128;
/** World map: px per tile (default 5 = 64 tiles across the 320px
 * canvas), per-tap zoom step (x1.5), and the clamp range. */
const MAP_SCALE_DEFAULT = 5;
const MAP_SCALE_MIN = 1;
const MAP_SCALE_MAX = 16;
const MAP_ZOOM_STEP = 1.5;

/** Character stats — assigned in the creator from 15 points, all
 * starting at 0. No system reads them yet; shown as-is. */
type Stats = { str: number; dex: number; con: number; int: number; wis: number; luck: number };

/** Stat points a new character gets to assign in the creator. */
const CREATOR_POINTS = 15;

/** Ticks between regrowth passes (60 ticks = 36 real seconds). A
 * lightly worn tile fades in a couple of minutes; full dirt takes
 * ~6 minutes, a max-worn tile ~30. */
const WEAR_DECAY_TICKS = 60;

/** Save format (localStorage `hollowvale-save-v1`). Versioned so an
 * old save can be recognised and ignored rather than misread. */
/** An item stack in the bag or a hand: one kind of thing, counted. */
interface ItemStack {
  id: string;
  name: string;
  count: number;
}

/** What an item is: its weight (per unit) and, for food, how much
 * hunger one unit restores when eaten. */
const ITEM_DEFS: Record<string, { name: string; weight: number; hunger?: number }> = {
  wood: { name: 'Wood', weight: 2 },
  berry: { name: 'Berry', weight: 0.1, hunger: 15 },
  mushroom: { name: 'Mushroom', weight: 0.1, hunger: 10 },
  grassSeed: { name: 'Grass Seed', weight: 0.1 },
  wheatSeed: { name: 'Wheat Seed', weight: 0.1 },
  wheat: { name: 'Wheat', weight: 0.5 },
  bread: { name: 'Bread', weight: 0.5, hunger: 25 },
  woodBowl: { name: 'Wooden Bowl', weight: 0.3 },
  mushroomSoup: { name: 'Mushroom Soup', weight: 0.5, hunger: 30 },
  goldenApple: { name: 'Golden Apple', weight: 0.5 },
  bed: { name: 'Bed', weight: 5 },
  sapling: { name: 'Sapling', weight: 0.5 },
  craftingTable: { name: 'Crafting Table', weight: 4 },
  plank: { name: 'Wood Plank', weight: 0.5 },
  stone: { name: 'Stone', weight: 2 },
  chest: { name: 'Chest', weight: 6 },
  wall: { name: 'Wood Wall', weight: 2 },
  stick: { name: 'Stick', weight: 0.2 },
  woodAxe: { name: 'Wood Axe', weight: 2 },
  woodSword: { name: 'Wood Sword', weight: 2 },
  woodPickaxe: { name: 'Wood Pickaxe', weight: 2 },
  woodHammer: { name: 'Wood Hammer', weight: 2 },
  scythe: { name: 'Scythe', weight: 2 },
  stoneHoe: { name: 'Stone Hoe', weight: 2 },
  waterBottle: { name: 'Wooden Water Bottle', weight: 0.5 },
  waterBottleFull: { name: 'Wooden Water Bottle (Full)', weight: 1 },
  waterWell: { name: 'Well', weight: 8 },
  // Animal drops (food and materials — see animals.ts).
  rawChicken: { name: 'Raw Chicken', weight: 0.5, hunger: 12 },
  rawMeat: { name: 'Raw Meat', weight: 0.5, hunger: 15 },
  frogLeg: { name: 'Frog Leg', weight: 0.3, hunger: 8 },
  feather: { name: 'Feather', weight: 0.1 },
  string: { name: 'String', weight: 0.1 },
  leather: { name: 'Leather', weight: 0.5 },
  backpack: { name: 'Backpack', weight: 1 },
  wolfPelt: { name: 'Wolf Pelt', weight: 1 },
  slimeGel: { name: 'Slime Gel', weight: 0.3 },
  batWing: { name: 'Bat Wing', weight: 0.2 },
};

// Buildings and objects (Pixel Village Pack, see buildings.ts):
// a building crafts into a blueprint item, and an object crafts
// into the object itself. Both join the item list so the bag,
// hands and crafting tab can hold and show them.
for (const b of BUILDINGS) {
  ITEM_DEFS[blueprintId(b.id)] = { name: `${b.name} Blueprint`, weight: 3 };
}
for (const o of BUILDING_OBJECTS) {
  ITEM_DEFS[o.id] = { name: o.name, weight: 1 };
}

/** Crafting recipes: what you need and what you get. A bed takes
 * 5 wood and goes into your bag; a crafting table takes 4 wood.
 * The table is furniture you place — future recipes will only be
 * craftable while you stand near one. */
const RECIPES: { id: string; name: string; needs: { id: string; count: number }[]; makes: { id: string; count: number } }[] = [
  { id: 'bed', name: 'Bed', needs: [{ id: 'wood', count: 3 }], makes: { id: 'bed', count: 1 } },
  { id: 'craftingTable', name: 'Crafting Table', needs: [{ id: 'wood', count: 4 }], makes: { id: 'craftingTable', count: 1 } },
  // Wood planks need no crafting table — 1 wood makes 4 planks.
  { id: 'plank', name: 'Wood Plank', needs: [{ id: 'wood', count: 1 }], makes: { id: 'plank', count: 4 } },
  // A chest stores what you and your workers gather — 8 wood.
  { id: 'chest', name: 'Chest', needs: [{ id: 'wood', count: 8 }], makes: { id: 'chest', count: 1 } },
  // A wood wall is a placeable barrier — 4 wood makes 2 walls. It
  // blocks movement (unlike the plank floor) so you can build rooms.
  { id: 'wall', name: 'Wood Wall', needs: [{ id: 'wood', count: 4 }], makes: { id: 'wall', count: 2 } },
  // Sticks come from logs — 1 wood makes 2 sticks. Tools need wood
  // and sticks: axe 4 wood + 2 sticks, sword 3 wood + 1 stick,
  // pickaxe 3 wood + 2 sticks, hammer 2 wood + 3 sticks.
  { id: 'stick', name: 'Stick', needs: [{ id: 'wood', count: 1 }], makes: { id: 'stick', count: 2 } },
  { id: 'woodAxe', name: 'Wood Axe', needs: [{ id: 'wood', count: 4 }, { id: 'stick', count: 2 }], makes: { id: 'woodAxe', count: 1 } },
  { id: 'woodSword', name: 'Wood Sword', needs: [{ id: 'wood', count: 3 }, { id: 'stick', count: 1 }], makes: { id: 'woodSword', count: 1 } },
  { id: 'woodPickaxe', name: 'Wood Pickaxe', needs: [{ id: 'wood', count: 3 }, { id: 'stick', count: 2 }], makes: { id: 'woodPickaxe', count: 1 } },
  { id: 'woodHammer', name: 'Wood Hammer', needs: [{ id: 'wood', count: 2 }, { id: 'stick', count: 3 }], makes: { id: 'woodHammer', count: 1 } },
  // A scythe cuts grass (for seeds) and harvests ripe wheat — 3
  // sticks and 3 stone. A stone hoe tills grass into a dirt patch
  // for planting — 2 stone and 3 sticks. A wooden water bottle
  // holds river water to drink — 2 wood. Bread is baked at a
  // crafting table — 3 wheat makes 1 loaf. A wooden bowl is 1
  // wood (basic — no table needed). Mushroom soup is cooked at a
  // table — 1 mushroom in 1 wooden bowl — and restores 30 hunger,
  // more than a raw mushroom's 10; the bowl comes back when you
  // finish it. A well is a stone-lined
  // water source you place near home — 10 stone and 5 wood.
  { id: 'scythe', name: 'Scythe', needs: [{ id: 'stick', count: 3 }, { id: 'stone', count: 3 }], makes: { id: 'scythe', count: 1 } },
  { id: 'stoneHoe', name: 'Stone Hoe', needs: [{ id: 'stone', count: 2 }, { id: 'stick', count: 3 }], makes: { id: 'stoneHoe', count: 1 } },
  { id: 'waterBottle', name: 'Wooden Water Bottle', needs: [{ id: 'wood', count: 2 }], makes: { id: 'waterBottle', count: 1 } },
  { id: 'bread', name: 'Bread', needs: [{ id: 'wheat', count: 3 }], makes: { id: 'bread', count: 1 } },
  { id: 'woodBowl', name: 'Wooden Bowl', needs: [{ id: 'wood', count: 1 }], makes: { id: 'woodBowl', count: 1 } },
  { id: 'mushroomSoup', name: 'Mushroom Soup', needs: [{ id: 'mushroom', count: 1 }, { id: 'woodBowl', count: 1 }], makes: { id: 'mushroomSoup', count: 1 } },
  { id: 'waterWell', name: 'Well', needs: [{ id: 'stone', count: 10 }, { id: 'wood', count: 5 }], makes: { id: 'waterWell', count: 1 } },
  // A backpack lightens your load: everything else you carry
  // weighs half while you have one. 2 leather (from dogs) + 4
  // string (from cats), made at a crafting table.
  { id: 'backpack', name: 'Backpack', needs: [{ id: 'leather', count: 2 }, { id: 'string', count: 4 }], makes: { id: 'backpack', count: 1 } },
];

/** A shop good: what the traveling trader buys and sells. Buy
 * costs more than sell pays, so there is no free gold. */
interface ShopGood {
  id: string;
  buy: number;
  sell: number;
}
const SHOP_CATALOG: ShopGood[] = [
  { id: 'wheatSeed', buy: 2, sell: 1 },
  { id: 'grassSeed', buy: 2, sell: 1 },
  { id: 'bread', buy: 6, sell: 3 },
  { id: 'woodBowl', buy: 3, sell: 1 },
  { id: 'waterBottle', buy: 4, sell: 2 },
  { id: 'wood', buy: 3, sell: 1 },
  { id: 'stone', buy: 3, sell: 1 },
  { id: 'wheat', buy: 4, sell: 2 },
  { id: 'berry', buy: 2, sell: 1 },
  { id: 'feather', buy: 0, sell: 2 },
  { id: 'string', buy: 0, sell: 2 },
  { id: 'leather', buy: 0, sell: 5 },
  { id: 'wolfPelt', buy: 0, sell: 8 },
  { id: 'slimeGel', buy: 0, sell: 4 },
  { id: 'batWing', buy: 0, sell: 4 },
  { id: 'rawChicken', buy: 0, sell: 3 },
  { id: 'rawMeat', buy: 0, sell: 4 },
  { id: 'frogLeg', buy: 0, sell: 2 },
];
/** A quest: something Eve asks you to do. Gather quests want you
 * to hold the items (she takes them when you turn it in); hunt
 * quests count your kills of that animal; build quests count the
 * buildings of that kind you have placed. */
type QuestKind = 'gather' | 'hunt' | 'build';
interface QuestDef {
  id: string;
  title: string;
  desc: string;
  kind: QuestKind;
  target: string;
  need: number;
  rewardXp: number;
  rewardItem?: { id: string; count: number };
}
const QUEST_DEFS: QuestDef[] = [
  { id: 'first-wood', title: 'First Wood', desc: 'Bring Eve 10 wood so she can build a fire.', kind: 'gather', target: 'wood', need: 10, rewardXp: 20 },
  { id: 'stone-hearth', title: 'Stone for the Hearth', desc: 'Bring Eve 5 stone for a hearth.', kind: 'gather', target: 'stone', need: 5, rewardXp: 20, rewardItem: { id: 'bread', count: 1 } },
  { id: 'berry-picking', title: 'Berry Picking', desc: 'Bring Eve 5 berries for the pot.', kind: 'gather', target: 'berry', need: 5, rewardXp: 15 },
  { id: 'wolf-hunt', title: 'Wolf Hunt', desc: 'Slay 1 wolf that prowls near home.', kind: 'hunt', target: 'wolf', need: 1, rewardXp: 30, rewardItem: { id: 'leather', count: 1 } },
  { id: 'build-cottage', title: 'Build a Cottage', desc: 'Place a cottage near home so the family has a roof.', kind: 'build', target: 'cottage', need: 1, rewardXp: 40 },
  { id: 'full-pantry', title: 'A Full Pantry', desc: 'Bring Eve 10 wheat for bread.', kind: 'gather', target: 'wheat', need: 10, rewardXp: 30, rewardItem: { id: 'bread', count: 1 } },
];

// Building blueprints: crafting one gives the blueprint item,
// which you place to put the building in the world. Its door
// leads to an interior of its own.
for (const b of BUILDINGS) {
  const needs: { id: string; count: number }[] = [];
  if (b.wood > 0) needs.push({ id: 'wood', count: b.wood });
  if (b.stone > 0) needs.push({ id: 'stone', count: b.stone });
  RECIPES.push({ id: blueprintId(b.id), name: `${b.name} Blueprint`, needs, makes: { id: blueprintId(b.id), count: 1 } });
}

// Craftable objects (props, decor, furniture): each gives the
// object as an item to hold. Their placement and function get
// wired in later — for now they are items you can craft and carry.
for (const o of BUILDING_OBJECTS) {
  const needs: { id: string; count: number }[] = [];
  if (o.wood > 0) needs.push({ id: 'wood', count: o.wood });
  if (o.stone > 0) needs.push({ id: 'stone', count: o.stone });
  RECIPES.push({ id: o.id, name: o.name, needs, makes: { id: o.id, count: 1 } });
}

/** The basic recipes — walls, planks, sticks, the table itself,
 * a bottle, a bowl. They sort first in the crafting menu. They
 * used to be the only recipes that crafted anywhere; now every
 * recipe crafts anywhere, and this set is only the sort order. */
const BASIC_RECIPES = new Set(['wall', 'plank', 'stick', 'craftingTable', 'waterBottle', 'woodBowl']);

interface SaveData {
  version: 1;
  seed: number;
  tick: number;
  gameMinutes: number;
  timeScale: number;
  npcLastBirthTick: number;
  player: {
    name: string;
    tile: Vec;
    facing: Dir;
    level: number;
    xp: number;
    kills?: number;
    gold?: number;
    hp: number;
    maxHp: number;
    stats: Stats;
    pointsLeft: number;
    skills: { name: string; level: number; xp: number }[];
    items: ItemStack[];
    hands: { left: ItemStack | null; right: ItemStack | null };
    eve: { tile: Vec; facing: Dir; favor: number; hunger: number; thirst: number; energy: number; work: 'wood' | 'berries' | 'stone' | null; tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null; bottle?: 'empty' | 'full' | null };
    goldenAppleTaken: boolean;
    hunger: number;
    thirst: number;
    stamina: number;
    equipment: Record<string, string | null>;
    runMode: boolean;
    showMinimap: boolean;
    showReadout: boolean;
  };
  wear: [string, number][];
  chunks: string[];
  trees: [string, number][];
  saplings: [string, number][];
  plantedTrees: string[];
  placedBeds: [number, number][];
  placedTables: [number, number][];
  placedPlanks: [number, number][];
  placedChests: { x: number; y: number; items: { id: string; name: string; count: number }[] }[];
  placedWalls: [number, number][];
  placedBuildings: { id: string; x: number; y: number }[];
  groundItems: { id: string; name: string; count: number; x: number; y: number }[];
  bones: { x: number; y: number; name: string; day: number }[];
  dirtPatches: { x: number; y: number; crop: { plantedTick: number } | null }[];
  placedWells: [number, number][];
  pickedMushrooms: string[];
  cutTufts: string[];
  boulders: [string, number][];
  kids: { name: string; lastName?: string | null; gender: 'male' | 'female'; tile: { x: number; y: number }; bornTick: number; hunger: number; thirst: number; energy: number; work: 'wood' | 'berries' | 'stone' | null; tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null; bottle?: 'empty' | 'full' | null; partner?: string | null; mother?: string | null; gen?: number; settlement?: string | null }[];
  settlements?: { id: string; name: string; x: number; y: number; foundedTick: number; population?: number; kind?: string }[];
  homeSettlement?: { id: string; name: string; x: number; y: number; foundedTick: number; population?: number; kind?: string } | null;
  roads?: string[];
  animals?: { kind: string; x: number; y: number; hp: number; dungeon?: boolean }[];
  dungeonStairs?: { x: number; y: number };
  insideDungeon?: boolean;
  dungeonTile?: { x: number; y: number };
  dungeonLoot?: { id: string; name: string; count: number; x: number; y: number }[];
  seenAnimalKinds?: string[];
  activeQuest?: { id: string } | null;
  completedQuests?: string[];
  huntKills?: Record<string, number>;
}

/** The build shown in the menu (top right), and the one-line note
 * describing the most recent update. Bump both every release. */
/** The four wooden tools — the items that show in a hand when
 * selected, and that Eve / your child hold while working. */
const TOOL_IDS = new Set(['woodAxe', 'woodSword', 'woodPickaxe', 'woodHammer', 'scythe', 'stoneHoe']);

/** Cached icon images for the tools, so the world can draw one in
 * a hand. Loads lazily from the same paths the Bag uses. */
const toolIconCache = new Map<string, HTMLImageElement>();
function toolIcon(id: string): HTMLImageElement | null {
  const src = ITEM_ICON_SRC[id];
  if (!src) return null;
  let img = toolIconCache.get(id);
  if (!img) {
    img = new Image();
    img.src = src;
    toolIconCache.set(id, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/** Building sprites (the big Pixel Village art), loaded lazily and
 * cached like the tool icons. Null until the image is ready. */
const buildingSpriteCache = new Map<string, HTMLImageElement>();
function buildingSprite(id: string): HTMLImageElement | null {
  const def = buildingById(id);
  if (!def) return null;
  let img = buildingSpriteCache.get(id);
  if (!img) {
    img = new Image();
    img.src = def.sprite;
    buildingSpriteCache.set(id, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

const HOLLOWVALE_VERSION = 116;
const RECENT_UPDATE = 'The Long Run — a living 2D world that plays itself: watch Hopestrand grow from tents and a wreck into a city of stone houses, markets and castle towers, on a map of six continents or a globe with town lights. 100 settlers, one year per tick, the Burning every 60 years, discoveries, guns, and a chronicle that writes its own story.';

const SAVE_KEY = 'hollowvale-save-v1';

/** Read the save from localStorage, or null (none / unreadable). */
function loadSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as SaveData;
    if (data.version !== 1 || typeof data.seed !== 'number' || !data.player) return null;
    return data;
  } catch {
    return null;
  }
}

/** A random world seed for a new game. */
function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

/** A person you have met, shown in the logbook (name, title, favor
 * 1-10, and what they told you). No NPCs exist yet — the first will
 * be Eve, added separately — so the logbook starts empty. */
interface Npc {
  id: string;
  name: string;
  title: string;
  detail: string;
  favor: number;
  met: boolean;
}

/** Your child with Eve: born when you spend the night with her at
 * 10 hearts with a bed placed. Grows from Child to Teen to Adult
 * as the in-game ticks pass (one stage per KID_GROW_TICKS). Walks
 * the starting area like Eve does. */
/** A settlement founded when a grown couple leaves home to start
 * a new tribe: a named place with a centre tile, where its people
 * live, gather, build houses, and trade with home. Population is
 * the abstract head-count (the family NPCs are a few of them);
 * kind is the tier the population earns. */
type SettlementKind = 'hamlet' | 'village' | 'town' | 'city';
interface Settlement {
  id: string;
  name: string;
  x: number;
  y: number;
  foundedTick: number;
  population: number;
  kind: SettlementKind;
}

/** Tier ladder: a place is a hamlet under 10 people, a village
 * at 10, a town at 30, a city at 100. Each tier has a population
 * cap — growth stalls at the cap until the tier rises, and rising
 * builds more houses. A city caps at 400: after a thousand years
 * a place is a city and stops growing. */
const SETTLEMENT_TIERS: { kind: SettlementKind; minPop: number; cap: number; houses: number }[] = [
  { kind: 'hamlet', minPop: 0, cap: 12, houses: 3 },
  { kind: 'village', minPop: 10, cap: 40, houses: 7 },
  { kind: 'town', minPop: 30, cap: 120, houses: 13 },
  { kind: 'city', minPop: 100, cap: 400, houses: 20 },
];
function settlementKindFor(pop: number): SettlementKind {
  let kind: SettlementKind = 'hamlet';
  for (const t of SETTLEMENT_TIERS) if (pop >= t.minPop) kind = t.kind;
  return kind;
}
function settlementCapFor(kind: SettlementKind): number {
  return SETTLEMENT_TIERS.find((t) => t.kind === kind)?.cap ?? 12;
}
function settlementHousesFor(kind: SettlementKind): number {
  return SETTLEMENT_TIERS.find((t) => t.kind === kind)?.houses ?? 3;
}

/** Names for new settlements, in order — the first unused one is
 * taken when a couple founds a place of their own. */
const SETTLEMENT_NAMES = ['Emberfield', 'Stonehollow', 'Millbrook', 'Thornwick', 'Foxglove', 'Barrowgate', 'Willowmere', 'Copperton', 'Ashford', 'Bramblewick'];

/** How far from home a new settlement is founded (30–45 tiles),
 * how close two settlements may sit (20 tiles), and how many
 * founded settlements there can be at most. */
const SETTLEMENT_FOUND_MIN_DIST = 30;
const SETTLEMENT_FOUND_MAX_DIST = 45;
const SETTLEMENT_MIN_SEPARATION = 20;
const SETTLEMENT_MAX_COUNT = 12;
/** How many founded settlements an era-skip may grow to. Higher
 * than the natural cap, so splits keep happening late in a long
 * skip — the newest places are still hamlets and villages while
 * the oldest are cities, instead of everything maxing out. */
const SETTLEMENT_ERA_MAX_COUNT = 40;

/** How long between a settlement split (4 game days) and between
 * trade trips (1 game day), in ticks. */
const SETTLEMENT_SPLIT_COOLDOWN_TICKS = 5760;
const TRADE_EVERY_TICKS = 1440;

interface Kid {
  name: string;
  /** The surname — the family line. Eve's babies each get one no
   * living kid already has (a different lineage each); a
   * grandchild inherits their father's. Saved. */
  lastName?: string | null;
  /** 'male' or 'female' — picked at random when the baby is born. */
  gender: 'male' | 'female';
  tile: { x: number; y: number };
  bornTick: number;
  prevTile: { x: number; y: number };
  lastRenderTile: { x: number; y: number };
  facing: { x: number; y: number };
  wanderTarget: { x: number; y: number } | null;
  wanderPauseUntil: number;
  /** Needs, like yours: hunger and thirst drain over time, energy
   * drains as they walk and restores as they rest. seekKind says
   * what they are after right now ('water' = walking to water to
   * drink, 'bush' = walking to a bush to eat a berry, 'rest' =
   * standing still to recover energy, null = just wandering). */
  hunger: number;
  thirst: number;
  energy: number;
  seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null;
  /** Assigned work ('wood' = chop trees, 'berries' = gather
   * berries, 'stone' = mine boulders, null = no work, just
   * wandering). workTarget is the resource tile they are heading
   * to. What they gather goes to you. */
  work: 'wood' | 'berries' | 'stone' | null;
  workTarget: { x: number; y: number } | null;
  /** A job they chose themselves ('wood'/'berries'/'stone'):
   * when idle, an NPC sometimes heads out for one nearby
   * resource — wood to make a tool with, stone, or berries —
   * then comes straight back to the family. The resource tile
   * is workTarget. Null when they are not out gathering. */
  autoWork?: 'wood' | 'berries' | 'stone' | null;
  /** What they are carrying right now (gathered wood, berries,
   * stone). They deposit it in a chest when they get near their
   * weight limit, or when you stop their work. */
  carried: ItemStack[];
  /** The tool they actually carry ('woodAxe' or 'woodPickaxe', or
   * null). This is what they visibly hold — never a tool they do
   * not have. You give it to them from your own inventory, and you
   * can take it back. With an axe they chop twice as fast; with a
   * pickaxe they mine twice as fast. */
  tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null;
  /** A wooden water bottle they made ('empty' or 'full'), or null
   * when they have none. They fill it at a river or a well and
   * drink from it when they are thirsty. */
  bottle?: 'empty' | 'full' | null;
  /** The name of their partner — another grown kid they are with.
   * Null when they have no partner. Two grown kids of opposite
   * genders pair up on their own, and a pair has babies together.
   * Saved, so a couple stays a couple. */
  partner?: string | null;
  /** The name of their mother ('Eve' for your children with Eve,
   * the female partner's name for grandchildren). The mother comes
   * to feed a crying baby. Saved. */
  mother?: string | null;
  /** Consecutive ticks at hunger 0 (a baby starving). At
   * BABY_STARVE_TICKS the baby dies. Not saved — a reload gives
   * them a fresh chance. */
  starveTicks?: number;
  /** Asleep for the night (20:00-05:00): they stop moving and
   * show Zzz... until morning. Set by wanderNpc, never saved —
   * a reload re-derives it from the clock. */
  sleeping?: boolean;
  /** The top edge of the figure as last drawn (for the idle-still
   * probe) — transient, never saved. */
  lastDrawTop?: number;
  /** A farm job they are doing on their own ('harvest' = cut ripe
   * wheat, 'plant' = sow seeds on a patch, 'till' = turn grass
   * into a dirt patch, 'cut' = cut grass for seeds). */
  farmJob?: 'harvest' | 'plant' | 'till' | 'cut';
  /** Which generation they are (1 = your child with Eve, 2 = a
   * grandchild, 3 = a great-grandchild...). After two generations
   * a grown couple may leave and found a new settlement. Saved. */
  gen: number;
  /** The settlement they live in (an id from `settlements`), or
   * null for the home family at Hollowvale. Saved. */
  settlement?: string | null;
  /** A long journey they are on ('found' = leaving to found a new
   * settlement, 'trade' = carrying goods to another settlement,
   * 'return' = walking back home after a delivery). The path is
   * tiles to follow, one per tick. Transient — a reload drops
   * the journey and they just wander. */
  journey?: { path: { x: number; y: number }[]; i: number; kind: 'found' | 'trade' | 'return'; dest: { x: number; y: number }; destSettlement?: string | null } | null;
  /** A thought bubble over their head: what they are thinking
   * about right now (their task or a need), and when it fades.
   * thoughtWarn marks a low-need warning (red bubble). Transient
   * — never saved. */
  thoughtUntil?: number;
  thoughtText?: string;
  thoughtWarn?: boolean;
  /** Whether a low hunger/thirst warning toast has already been
   * shown for this need — reset once the need recovers, so the
   * warning fires once per dip, not every tick. Transient. */
  warnedHunger?: boolean;
  warnedThirst?: boolean;
}

/** One animal in the world. Its kind (see animals.ts) decides its
 * health, its temper, and what it drops. state is what it is doing
 * right now: 'wander' (ambling), 'flee' (running from you or an
 * NPC), 'chase' (an aggressive animal coming for you), 'attack'
 * is folded into chase (it hits when it gets next to you).
 * huntedBy marks an NPC that is hunting it for food. Saved
 * (kind, tile, hp) — the rest is rebuilt on load. */
interface Animal {
  id: number;
  kind: AnimalKind;
  tile: { x: number; y: number };
  prevTile: { x: number; y: number };
  lastRenderTile: { x: number; y: number };
  facing: { x: number; y: number };
  hp: number;
  state: 'wander' | 'flee' | 'chase';
  wanderTarget: { x: number; y: number } | null;
  wanderPauseUntil: number;
  attackCooldownUntil: number;
  hurtUntil: number;
  walkFrame: number;
  huntedBy?: 'eve' | number | null;
  /** A dungeon monster: its tile is a dungeon-grid tile, not an
   * overworld one. It only lives while you are in the dungeon. */
  dungeon?: boolean;
}

/** Ticks per growth stage (2880 ticks = 2 game days at 1 tick =
 * 1 game minute). Child 0–2879, Teen 2880–5759, Adult 5760+ —
 * a child takes 4 game days to fully grow. */
const KID_GROW_TICKS = 2880;

/** Ticks for wheat to grow from a planted seed to ripe (2880 ticks
 * = 2 game days, like one kid growth stage). */
const WHEAT_GROW_TICKS = 2880;

/** The starting area Eve and your child wander in (8 tiles around
 * the spawn). They stay inside it, so they are always nearby. */
const WANDER_RADIUS = 8;

/** NPC needs (Eve and your child have hunger, thirst and energy,
 * like you). Below NPC_NEED_LOW they go looking for food or water;
 * below NPC_REST_LOW energy they stop and rest until they reach
 * NPC_REST_UNTIL. They search for water or a bush within
 * NPC_SEEK_RADIUS tiles. */
const NPC_NEED_LOW = 30;
const NPC_REST_LOW = 20;
const NPC_REST_UNTIL = 80;
/** A baby (Child stage) cries when hunger drops below this. The
 * mother hears it and comes to feed them. */
const BABY_CRY_HUNGER = 50;
/** How long a kid counts as a baby (1440 ticks = 1 game day):
 * a baby babbles gibberish instead of talking, and thinks in
 * babbles too. After the first day they are a Child who talks. */
const BABY_AGE_TICKS = 1440;
/** Your hunger or thirst counts as low (a warning) below this. */
const PLAYER_NEED_LOW = 25;
/** A baby dies if hunger stays at 0 for this many ticks (10 game
 * hours). The cry starts at hunger 50, which is 3000 ticks to
 * reach 0 at the slow drain — so the mother has 3000 + 600 =
 * 3600 ticks (60 game hours) from the first cry to death. Lots
 * of time. */
const BABY_STARVE_TICKS = 600;
/** One in-game day is 1440 ticks (1 tick = 1 game minute). */
const TICKS_PER_DAY = 1440;
/** Old age: a kid can die from 130 days old, and always dies by
 * 160 days — that is the maximum lifespan. Each day past 130 the
 * chance grows, so most live well past 130 but none reach 161. */
const NPC_OLD_AGE_MIN_DAYS = 130;
const NPC_OLD_AGE_MAX_DAYS = 160;
const NPC_SEEK_RADIUS = 20;

/** How far from the family's home an NPC will go for work or a
 * resource (12 tiles). They chop, mine and gather near home and
 * come back — they never venture far from their family. */
const NPC_HOME_RADIUS = 12;

/** NPC carrying: a worker can carry NPC_MAX_CARRY weight of
 * gathered wood, berries and stone. At NPC_DEPOSIT_AT they bring
 * what they carry to you (if you are near home) or store it in
 * the nearest chest — so you actually see the wood they chopped
 * instead of them hoarding it until they are nearly full. At the
 * limit itself they walk SLOW (one tile every two ticks), just
 * like you do when overencumbered. */
const NPC_MAX_CARRY = 20;
const NPC_DEPOSIT_AT = 6;

const KID_BOY_NAMES = ['Rowan', 'Ash', 'Briar', 'Juniper', 'Sage', 'Finn', 'Leo', 'Milo', 'Theo', 'Ezra'];
const KID_GIRL_NAMES = ['Willow', 'Fern', 'Wren', 'Ivy', 'Luna', 'Maya', 'Nora', 'Ruby', 'Hazel', 'Poppy'];
/** Surnames for the valley's families. Each of Eve's babies gets
 * one no living kid already has, so every child founds a
 * different lineage; a grandchild inherits their father's. */
const KID_LAST_NAMES = ['Thornfield', 'Willowbrook', 'Hazelwood', 'Fernwood', 'Oakley', 'Birchwood', 'Meadowlark', 'Brookfield', 'Holloway', 'Thistledown', 'Wrenfield', 'Sagewood', 'Bramblewood', 'Stonebridge', 'Copperfield', 'Ashford', 'Rowanwood', 'Ivybrook', 'Mosswood', 'Barrowfield'];

/** Favor is rated 1-10. */
const NPC_FAVOR_MAX = 10;

/** Set an element's text by id (no-op if it is missing). */
function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

class Game {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private readout: HTMLElement;
  private world = new World();
  private input = new Input();
  private clock = new TickClock();

  /** Current tile the player logically occupies. */
  private tile: Vec = { ...SPAWN };
  /** Tile the player occupied before the current step (render interpolation). May be fractional mid-glide. */
  private prevTile: Vec = { ...SPAWN };
  /** Tile coords (fractional) of the player as last rendered. A step
   * anchors its glide here, so turning or reversing mid-glide keeps
   * the sprite moving from where it visibly is instead of snapping
   * back to a tile (up to a full tile in one frame — the flash). */
  private lastRenderTile: Vec = { ...SPAWN };
  /** Facing direction (for the sprite's eyes). */
  private facing: Dir = { x: 0, y: 1 };
  /** True while the player stepped on the most recent tick. */
  private steppedThisTick = false;
  /** Walk-cycle frame (0-5) for the player's sprite. Advances one
   * frame per step; frame 0 is the idle pose, shown standing still. */
  private walkFrame = 0;
  /** Camera zoom (1 = one world pixel per CSS pixel). Buttons step x1.25. */
  private zoom = 1;
  /** Character: name, health and experience. Nothing in the blank
   * world damages the player or grants XP yet — the bars show real
   * state (full HP, 0 XP) and the methods below are what future
   * systems (combat, gathering, skills) will call. Walking and
   * clicking never grant XP. */
  private name = 'Adventurer';
  private hp = 100;
  private maxHp = 100;
  private xp = 0;
  private level = 1;
  /** Animals you have slain — shown on the game-over screen as
   * part of your last run. */
  private kills = 0;
  /** Gold: earned by selling to the traveling trader, spent in
   * the shop. Shown in the HUD. */
  private gold = 0;
  /** Kills by animal kind, for hunt quests. */
  private huntKills: Record<string, number> = {};
  /** Your current quest (from Eve), or null when you have none. */
  private activeQuest: { id: string } | null = null;
  /** Quest ids you have finished. */
  private completedQuests: string[] = [];
  /** True while the game-over screen is up: the world is frozen
   * (timeScale 0) until you respawn or go to the main menu. */
  private dead = false;
  /** Your last run, recorded when you die — shown on the
   * game-over screen. */
  private lastRun: { days: number; level: number; xp: number; kills: number; kids: number; cause: string } | null = null;

  /** Character stats — assigned in the creator from 15 points, all
   * starting at 0. No system reads them yet; shown as-is. */
  private stats: Stats = { str: 0, dex: 0, con: 0, int: 0, wis: 0, luck: 0 };
  /** Stat points still unspent (from the creator's 15). */
  private pointsLeft = CREATOR_POINTS;
  /** Hunger (0-100) and thirst (0-100). Both start full and drain
   * slowly as the ticks pass; at 0 the body starts taking damage. */
  private hunger = 100;
  private thirst = 100;
  /** Stamina (0-100). Actions cost it — chopping and mining take 5,
   * crafting and placing take 2 — and each action also costs a
   * little hunger. When stamina is too low for an action, the
   * action does not happen. It comes back from food, water, and
   * sleeping in a bed. */
  private stamina = 100;

  /** The 24-hour clock. `gameMinutes` counts minutes since Day 1,
   * 06:00 (morning). 1 tick = 1 game minute at 1x speed; the time
   * scale multiplies it. A day is 1440 minutes, a season is 30
   * days, and the four seasons cycle Spring, Summer, Autumn,
   * Winter. */
  private gameMinutes = 360;
  private static readonly MINUTES_PER_DAY = 1440;
  private static readonly SEASON_DAYS = 30;
  private static readonly SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
  /** Time speed: 1, 5, 100, 1000 — or 0 for paused. Set from the
   * dev tools (Options). At 1x a tick is 1 game minute; at 100x a
   * tick is 100 game minutes, so day and night fly by. */
  private timeScale = 1;
  /** True while a Wait is fast-forwarding the world — onTick skips
   * player movement, so you stand still while time passes. */
  private waiting = false;

  /** The current day (1-based). */
  get day(): number { return Math.floor(this.gameMinutes / Game.MINUTES_PER_DAY) + 1; }
  /** The current hour (0-23). */
  get hour(): number { return Math.floor((this.gameMinutes % Game.MINUTES_PER_DAY) / 60); }
  /** The current minute (0-59). */
  get minute(): number { return this.gameMinutes % 60; }
  /** The current season. */
  get season(): string { return Game.SEASONS[Math.floor((this.day - 1) / Game.SEASON_DAYS) % 4]; }
  /** "14:05" style time. */
  get timeString(): string { return `${String(this.hour).padStart(2, '0')}:${String(this.minute).padStart(2, '0')}`; }
  /** 0..1 darkness of the world right now (0 = full day, 1 = deep
   * night). Day 06:00-18:00, night 20:00-05:00, dawn/dusk ramp
   * between. */
  get darkness(): number {
    const h = this.hour + this.minute / 60;
    if (h >= 6 && h < 18) return 0;
    if (h >= 20 || h < 5) return 1;
    if (h < 6) return (6 - h); // 05:00-06:00 dawn: 1 -> 0
    return (h - 18) / 2; // 18:00-20:00 dusk: 0 -> 1
  }

  /** True in the deep night (20:00-05:00) — when Eve and the kids
   * sleep. Waiting is the player's sleep: it fast-forwards time,
   * so the player sleeps through the night the same way. */
  get isNight(): boolean {
    return this.darkness >= 1;
  }

  /** The nearest placed bed to (x, y), or null when no bed exists. */
  private nearestBed(x: number, y: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const b of this.placedBeds) {
      const d = Math.max(Math.abs(b.x - x), Math.abs(b.y - y));
      if (d < bestD) { bestD = d; best = { ...b }; }
    }
    return best;
  }

  /** A walkable tile beside a bed (beds block, so nobody stands on
   * one) — where an NPC stands to sleep in it. Null when every
   * side is blocked. */
  private bedSideTile(bed: { x: number; y: number }, self: 'eve' | 'kid', npc?: { tile: Vec }): { x: number; y: number } | null {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = bed.x + dx, y = bed.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { x, y };
    }
    return null;
  }

  /** The sun's shadow right now: the direction shadows point, the
   * base length (for a full-height object, a tree), and how strong
   * they are. One sun per map — it turns with the clock: at dawn
   * the sun is in the east so shadows point west and run long; at
   * noon it is overhead so shadows point north and are short; at
   * dusk it is in the west so shadows point east and run long
   * again. Returns null at night, when there is no sun to cast
   * one. Shadows fade out as darkness falls. */
  sunShadow(): { dx: number; dy: number; len: number; alpha: number } | null {
    const h = this.hour + this.minute / 60;
    if (h < 6 || h >= 18) return null;
    const prog = (h - 6) / 12; // 0 dawn, 0.5 noon, 1 dusk
    const angle = Math.PI * (1 - prog);
    const dx = Math.cos(angle);
    const dy = -Math.sin(angle);
    const elev = Math.sin(prog * Math.PI); // 0 low sun, 1 noon
    const len = 12 + (1 - elev) * 48; // 12px at noon, 60px at dawn/dusk
    const alpha = 0.30 * (1 - this.darkness);
    return { dx, dy, len, alpha };
  }

  /** Draw one shadow: a dark ellipse on the ground, running from
   * the object's base (bx, by, in world pixels) toward the sun
   * shadow direction. `height` scales the length (a tree is 1, a
   * person about 0.5, a boulder 0.4); `width` is the ellipse's
   * thickness across the shadow. */
  private drawShadowEllipse(ctx: CanvasRenderingContext2D, bx: number, by: number, height: number, width: number, sun: { dx: number; dy: number; len: number; alpha: number }): void {
    const len = sun.len * height;
    const w = width * (0.4 + height * 0.6);
    ctx.save();
    ctx.translate(bx + sun.dx * len / 2, by + sun.dy * len / 2);
    ctx.rotate(Math.atan2(sun.dy, sun.dx));
    ctx.fillStyle = `rgba(8, 12, 32, ${sun.alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, len / 2, w / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** The shade itself, on a character: when someone stands in a
   * tree's shadow, a dark wash falls over them, so you can see at
   * a glance that they are out of the sun. (cx, cy) is the
   * character's centre in world pixels; w/h the body size. */
  private drawShadeOverlay(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number): void {
    if (!this.inTreeShade(cx, cy)) return;
    ctx.fillStyle = 'rgba(8, 12, 32, 0.30)';
    ctx.beginPath();
    ctx.ellipse(cx, cy - h / 2 + 8, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Is the world point (px, py) in the shade of a tree? A tree's
   * shadow is the ellipse drawn on the ground: from its base
   * toward the sun, `sun.len` long and 34px broad. The point is
   * tested against that same ellipse — it tapers at the ends, so
   * someone standing right in front of a tree (at its base, south
   * of it) is NOT in it, even though they are close to the shadow's
   * start. False at night (no sun shadows). */
  inTreeShade(px: number, py: number): boolean {
    const sun = this.sunShadow();
    if (!sun) return false;
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    // A tree up to 2 tiles away can shade you (shadows run long at
    // dawn and dusk).
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (!World.isTree(tx + dx, ty + dy)) continue;
        const bx = (tx + dx) * TILE + TILE / 2;
        const by = (ty + dy) * TILE + TILE; // tree base, bottom of its tile
        // The drawn shadow ellipse: centre halfway along the
        // shadow, semi-major a = len/2 along the sun, semi-minor
        // b = 17 across it. Rotate the point into the ellipse's
        // frame (u along the shadow, v across it) and test it.
        const a = sun.len / 2, b = 17;
        const cx = bx + sun.dx * a, cy = by + sun.dy * a;
        const rx = px - cx, ry = py - cy;
        const u = rx * sun.dx + ry * sun.dy;
        const v = -rx * sun.dy + ry * sun.dx;
        if ((u / a) * (u / a) + (v / b) * (v / b) <= 1) return true;
      }
    }
    return false;
  }

  /** All the sun shadows, drawn on the ground between the ground
   * tiles and everything standing on them: trees and boulders,
   * your walls, beds, tables and chests, and you, Eve and the
   * kids. Each shadow turns with the sun and stretches as it sets.
   * Nothing at night. */
  private drawShadows(ctx: CanvasRenderingContext2D, camX: number, camY: number, visW: number, visH: number): void {
    const sun = this.sunShadow();
    if (!sun) return;
    const x0 = Math.floor(camX / TILE) - 1;
    const y0 = Math.floor(camY / TILE) - 1;
    const x1 = Math.floor((camX + visW) / TILE) + 1;
    const y1 = Math.floor((camY + visH) / TILE) + 1;
    // Trees and boulders in the world.
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (World.isTree(tx, ty)) {
          // A tree's shadow is as broad as its canopy (~34px), so
          // someone standing beside the tree is properly in it.
          this.drawShadowEllipse(ctx, (tx + 0.5) * TILE, (ty + 1) * TILE, 1, 34, sun);
        } else if (World.isBoulder(tx, ty)) {
          this.drawShadowEllipse(ctx, (tx + 0.5) * TILE, (ty + 0.7) * TILE, 0.4, 16, sun);
        }
      }
    }
    // Your walls (tall), beds, tables and chests.
    for (const w of this.placedWalls) {
      if (w.x < x0 || w.x > x1 || w.y < y0 || w.y > y1) continue;
      this.drawShadowEllipse(ctx, (w.x + 0.5) * TILE, (w.y + 1) * TILE, 0.8, 24, sun);
    }
    for (const b of this.placedBeds) {
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      this.drawShadowEllipse(ctx, (b.x + 0.5) * TILE, (b.y + 0.8) * TILE, 0.4, 20, sun);
    }
    for (const t of this.placedTables) {
      if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
      this.drawShadowEllipse(ctx, (t.x + 0.5) * TILE, (t.y + 0.8) * TILE, 0.5, 20, sun);
    }
    for (const c of this.placedChests) {
      if (c.x < x0 || c.x > x1 || c.y < y0 || c.y > y1) continue;
      this.drawShadowEllipse(ctx, (c.x + 0.5) * TILE, (c.y + 0.8) * TILE, 0.4, 18, sun);
    }
    // You, Eve and the kids — a short shadow at your feet.
    const p = this.playerPixel();
    this.drawShadowEllipse(ctx, p.x, p.y + 8, 0.5, 12, sun);
    const e = this.evePixel();
    this.drawShadowEllipse(ctx, e.x, e.y + 8, 0.5, 12, sun);
    for (const kid of this.kids) {
      const k = this.kidPixel(kid);
      this.drawShadowEllipse(ctx, k.x, k.y + 6, 0.4, 10, sun);
    }
  }

  /** Set the time speed (1, 5, 100, 1000) or pause (0). The tick
   * interval shortens so the world runs faster, and the clock
   * advances that many game minutes per tick. Pausing freezes the
   * simulation entirely. */
  setTimeScale(s: number): void {
    this.timeScale = s;
    if (s > 0) this.clock.setNextInterval(TickClock.TICK_MS / s);
    this.syncDevButtons();
  }

  /** Highlight the active time speed in the dev tools and show the
   * current day/time/season there. */
  private syncDevButtons(): void {
    document.querySelectorAll('#devtools-panel [data-timescale]').forEach((b) => {
      (b as HTMLElement).classList.toggle('active', Number((b as HTMLElement).dataset.timescale) === this.timeScale);
    });
    const status = document.getElementById('dev-time-status');
    if (status) status.textContent = this.timeScale === 0
      ? `Paused · Day ${this.day} ${this.timeString} · ${this.season}`
      : `Running at ${this.timeScale}x · Day ${this.day} ${this.timeString} · ${this.season}`;
  }
  /** The one golden apple: it lies on the ground by the spawn
   * (tile (34, 33), just east of Eve) until you pick it up. Once
   * taken it is gone for good — there is only one. */
  private static readonly GOLDEN_APPLE_TILE: Vec = { x: 34, y: 33 };
  private goldenAppleTaken = false;
  /** Beds placed in the world (tile coords). They block movement
   * like trees and boulders, and they save with the game. */
  private placedBeds: { x: number; y: number }[] = [];
  /** Crafting tables placed in the world (tile coords). Furniture
   * like beds — they block movement and save with the game. */
  private placedTables: { x: number; y: number }[] = [];
  /** Wood planks placed in the world (tile coords) — a wooden floor
   * you lay down. Unlike beds and tables, planks are WALKABLE: you
   * (and Eve and your child) walk over them. They save with the
   * game. */
  private placedPlanks: { x: number; y: number }[] = [];
  /** Chests placed in the world. Each chest is furniture (blocks
   * movement) and holds its own items — what you and your workers
   * store. They save with the game. */
  private placedChests: { x: number; y: number; items: ItemStack[] }[] = [];
  /** Wood walls placed in the world (tile coords). Unlike the plank
   * floor, a wall BLOCKS movement — it is a barrier you build with.
   * Darker reddish-brown than the light plank floor, so the two read
   * differently at a glance. They save with the game. */
  private placedWalls: { x: number; y: number }[] = [];
  /** Buildings placed in the world. Each is a building id plus the
   * tile of the TOP-LEFT corner of its footprint (w x h tiles from
   * the building's definition). The door is the south-centre tile
   * of the footprint — the one walkable tile in it; stepping on it
   * takes you into the building's interior. They save with the game. */
  private placedBuildings: { id: string; x: number; y: number }[] = [];
  /** Items lying on the ground — what an NPC sets down when they
   * cannot bring it to you or store it in a chest, and anything
   * else dropped in the world. Each is a pile on one tile; walking
   * onto it (or tapping it) picks it up. They save with the game. */
  private groundItems: { id: string; name: string; count: number; x: number; y: number }[] = [];
  /** Bones — where someone died. A small bone pile stays on the
   * ground where they fell, a marker of who was there. They save
   * with the game. */
  private bones: { x: number; y: number; name: string; day: number }[] = [];
  /** Tilled dirt patches: grass a hoe turned into lumpy brown soil.
   * A patch can hold one wheat crop, planted from a wheat seed; the
   * wheat grows over 2 days and turns yellow when it is ripe. They
   * save with the game. */
  private dirtPatches: { x: number; y: number; crop: { plantedTick: number } | null }[] = [];
  /** Wells placed in the world (tile coords). A well is a stone
   * water source: tap it to drink, or to fill a wooden water
   * bottle. They save with the game. */
  private placedWells: { x: number; y: number }[] = [];
  /** The building whose interior you are inside right now (its id
   * and footprint top-left), or null when you are outside. */
  private insideBuilding: { id: string; x: number; y: number } | null = null;
  /** Your tile inside the interior room (its own little grid), used
   * while insideBuilding is set. The overworld tile is kept in
   * this.tile and restored when you leave. */
  private interiorTile: { x: number; y: number } = { x: 0, y: 0 };
  /** The staircase by the spawn, down into Stone Soup — the
   * dungeon below. A fixed tile near spawn, found at world gen
   * (the nearest dry walkable tile to the spawn). Saved. */
  private dungeonStairs: { x: number; y: number } = { x: 35, y: 32 };
  /** Are you inside the dungeon right now? */
  private insideDungeon = false;
  /** Your tile inside the dungeon grid, used while insideDungeon
   * is set. The overworld tile is kept in this.tile and restored
   * when you leave. */
  private dungeonTile: { x: number; y: number } = { x: 0, y: 0 };
  /** Loot lying on dungeon floors (dungeon coords). Saved. */
  private dungeonLoot: { id: string; name: string; count: number; x: number; y: number }[] = [];
  /** The dungeon layout for this seed, cached — generateDungeon
   * is deterministic, so the same seed always builds the same
   * dungeon and the layout itself never needs saving. */
  private dungeonLayoutCache: DungeonLayout | null = null;
  /** Your children with Eve — one per night spent together at 10
   * hearts with a bed placed. Eve can have as many as you like;
   * the night button never disappears after the first. */
  private kids: Kid[] = [];
  /** Animals in the world (see animals.ts for their kinds). They
   * wander, flee, chase and attack on their own tick, and they
   * drop loot when they die. Saved (kind, tile, hp). */
  private animals: Animal[] = [];
  private nextAnimalId = 1;
  /** Footstep trail for the grass: tile key → the tick it was
   * stepped on and the step direction. The grass on a stepped
   * tile is pressed down and springs back (a damped swing) over
   * the next ~20 ticks. Recorded for you, Eve, the kids and the
   * animals. Pruned in onTick. Not saved — a fresh trail each load. */
  private grassTrail = new Map<string, { tick: number; dx: number; dy: number }>();
  /** Animal kinds you have seen (within 8 tiles) — shown in the
   * logbook, so you can know what lives in the valley, how it
   * behaves, and what it drops. Saved. */
  private seenAnimalKinds: AnimalKind[] = [];
  /** The tick two grown children last had a baby, so the family
   * grows steadily instead of all at once (a birth at most once
   * every 2 game days). */
  private npcLastBirthTick = 0;
  /** Settlements founded when a grown couple leaves home (a new
   * tribe): each is a place with a name and a centre tile, where
   * its people live, gather and build. Home itself (Hollowvale)
   * is not in this list — it is the family centre. Saved. */
  private settlements: Settlement[] = [];
  /** Home as a settlement of its own (id 'home', name
   * 'Hollowvale'): the family's place, with the same population
   * and tier as any founded one, so a thousand-year skip grows
   * home into a town or a city too. Created lazily the first
   * time the era-skip or the map needs it. Saved. */
  private homeSettlement: Settlement | null = null;
  /** Make sure the home settlement exists, at the family centre
   * (first bed, else spawn), with the family as its people: you
   * and Eve, plus every kid still living at home. */
  private ensureHomeSettlement(): Settlement {
    if (this.homeSettlement) return this.homeSettlement;
    const c = this.familyCenter();
    const pop = 2 + this.kids.filter((k) => !k.settlement).length;
    this.homeSettlement = { id: 'home', name: 'Hollowvale', x: c.x, y: c.y, foundedTick: 0, population: pop, kind: settlementKindFor(pop) };
    return this.homeSettlement;
  }
  /** Every settlement that exists — home first, then the founded
   * ones — for the era-skip, the roads and the world map. */
  private allSettlements(): Settlement[] {
    return [this.ensureHomeSettlement(), ...this.settlements];
  }
  /** The tick a couple last left to found a settlement, so splits
   * are paced (one at most every 4 game days). Transient. */
  private lastSplitTick = -1000000;
  /** The tick the last trade trip started, so traders go about
   * once a game day. Transient. */
  private lastTradeTick = -1000000;
  /** Which way the last trade went ('out' = home to a settlement,
   * 'in' = a settlement to home) — trips alternate. Transient. */
  private lastTradeDir: 'out' | 'in' = 'in';
  /** The child whose dialogue panel is open right now (set when you
   * tap a child to talk). The panel's needs, growth and work
   * buttons all act on this child. */
  private activeKid: Kid | null = null;
  /** Hold-to-place: while set, the finger is held down with a
   * placeable item (a bed, a sapling, a crafting table) in hand,
   * and the tile under it highlights yellow until release. */
  private placingItem: string | null = null;
  private placeTarget: { x: number; y: number } | null = null;
  private placeHoldTimer: number | null = null;
  /** Hold-to-till: while the finger is held down with a stone hoe
   * in hand, the tile under it highlights yellow until release,
   * when it becomes a dirt patch. */
  private tillingTile: { x: number; y: number } | null = null;
  private tillHoldTimer: number | null = null;
  /** Hold-to-drop: while the finger is held down with a non-placeable
   * item (raw wood, a tool, food) in the SELECTED hand, the tile
   * under it highlights yellow until release, when the stack drops
   * there as a ground pile. The square never wanders further than
   * 2 tiles from you — that is the drop distance. */
  private droppingItem: string | null = null;
  private dropTarget: { x: number; y: number } | null = null;
  private dropHoldTimer: number | null = null;
  /** Bag contents — stacks of real items (wood from chopping trees). */
  private items: ItemStack[] = [];
  /** What each hand holds — two slots, like a hotbar with two slots.
   * A hand holds a whole stack; equipping swaps with the bag. */
  private hands: { left: ItemStack | null; right: ItemStack | null } = { left: null, right: null };
  /** The hand selected for use (tap a hand slot to select it — it
   * highlights yellow). The selected hand is the one you place
   * from or swing with; tapping a hand slot never unequips it. */
  private selectedHand: 'left' | 'right' | null = null;
  /** The bag slot selected in the menu (tap a grid slot to select
   * it — it highlights yellow and an action row appears below the
   * grid with Left / Right / Eat). Transient UI state, not saved. */
  private selectedBagItem: string | null = null;
  /** Giving an item to an NPC: who it goes to ('eve' or the kid
   * in the open dialogue), and what is picked in the give panel
   * (a bag item, or a hand's stack). Transient UI state. */
  private giveTarget: 'eve' | 'kid' | null = null;
  private giveSelected: { source: 'bag' | 'left' | 'right'; id: string } | null = null;
  /** The toast timer (hides the toast a few seconds after it shows). */
  private toastTimer: number | null = null;
  /** Whether a low hunger/thirst warning toast has already been
   * shown for you — reset once you recover, so it fires once per
   * dip, not every tick. */
  private playerWarnedHunger = false;
  private playerWarnedThirst = false;
  /** Eve — your companion. She spawns beside you, follows you, and
   * you can talk to her. Saved with the game. */
  /** The top edge of Eve's figure as last drawn (for the
   * idle-still probe) — transient, never saved. */
  private eveLastDrawTop = 0;
  private eve: { tile: Vec; prevTile: Vec; lastRenderTile: Vec; facing: Vec; favor: number; waveUntil: number; wanderTarget: Vec | null; wanderPauseUntil: number; hunger: number; thirst: number; energy: number; seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null; walkFrame: number; work: 'wood' | 'berries' | 'stone' | null; workTarget: Vec | null; autoWork?: 'wood' | 'berries' | 'stone' | null; carried: ItemStack[]; tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null; bottle?: 'empty' | 'full' | null; thoughtUntil: number; thoughtText: string; thoughtWarn: boolean; warnedHunger: boolean; warnedThirst: boolean; sleeping?: boolean } = {
    tile: { x: 33, y: 32 }, prevTile: { x: 33, y: 32 }, lastRenderTile: { x: 33, y: 32 },
    facing: { x: 0, y: 1 }, favor: 5, waveUntil: 0, wanderTarget: null, wanderPauseUntil: 0,
    hunger: 100, thirst: 100, energy: 100, seekKind: null, walkFrame: 0, work: null, workTarget: null, carried: [], tool: null,
    thoughtUntil: 0, thoughtText: '', thoughtWarn: false, warnedHunger: false, warnedThirst: false,
  };
  /** Eve's lines when you talk to her — she cycles through them. */
  private eveLine = 0;
  /** Equipment slots — all empty. */
  private equipment: Record<string, string | null> = {
    head: null, body: null, legs: null, feet: null,
    weapon: null, shield: null, amulet: null, ring: null,
  };
  /** Skills — all level 1, 0 XP. Nothing trains them yet. */
  private skills: { name: string; level: number; xp: number }[] = [
    { name: 'Attack', level: 1, xp: 0 },
    { name: 'Strength', level: 1, xp: 0 },
    { name: 'Defence', level: 1, xp: 0 },
    { name: 'Magic', level: 1, xp: 0 },
    { name: 'Mining', level: 1, xp: 0 },
    { name: 'Woodcutting', level: 1, xp: 0 },
    { name: 'Fishing', level: 1, xp: 0 },
    { name: 'Cooking', level: 1, xp: 0 },
  ];
  /** Which menu tab is open (bag / equipment / skills / stats / body / logbook / crafting / shop / options). */
  private menuTab: 'bag' | 'equipment' | 'skills' | 'stats' | 'body' | 'logbook' | 'crafting' | 'shop' | 'options' = 'bag';
  /** People you have met (shown in the logbook). Empty for now — no
   * NPCs exist yet; the first will be Eve, added separately. */
  private npcs: Npc[] = [];

  /** XP needed to go from `level` to `level + 1`. */
  private static xpForLevel(level: number): number {
    return 100 * level;
  }

  /** Set the character name (empty falls back to Adventurer). */
  private setName(name: string): void {
    this.name = name.trim() || 'Adventurer';
    this.updateHud();
  }

  /** Grant XP from a real action. Levels up as thresholds are passed. */
  private gainXp(n: number): void {
    if (n <= 0) return;
    this.xp += n;
    while (this.xp >= Game.xpForLevel(this.level)) {
      this.xp -= Game.xpForLevel(this.level);
      this.level += 1;
    }
    this.updateHud();
  }

  /** Take damage. Clamped at 0 — at 0 HP the game is over. */
  private damage(n: number): void {
    if (this.dead) return;
    this.hp = Math.max(0, this.hp - n);
    this.updateHud();
    if (this.hp <= 0) this.gameOver('Slain by a wild animal');
  }

  /** You died. The world freezes and the game-over screen shows
   * your last run — days survived, level, XP, kills, children —
   * with Respawn or Main Menu. */
  private gameOver(cause: string): void {
    this.dead = true;
    this.timeScale = 0;
    this.lastRun = { days: this.day, level: this.level, xp: this.xp, kills: this.kills, kids: this.kids.length, cause };
    this.save();
    const el = document.getElementById('gameover-stats');
    if (el) {
      el.innerHTML = `<div>Days survived: <b>${this.lastRun.days}</b></div>`
        + `<div>Level: <b>${this.lastRun.level}</b> &nbsp;·&nbsp; XP: <b>${this.lastRun.xp}</b></div>`
        + `<div>Animals slain: <b>${this.lastRun.kills}</b></div>`
        + `<div>Children: <b>${this.lastRun.kids}</b></div>`
        + `<div>Season: <b>${this.season}</b></div>`;
    }
    const causeEl = document.getElementById('gameover-cause');
    if (causeEl) causeEl.textContent = cause;
    document.getElementById('game-over')?.removeAttribute('hidden');
    this.updateHud();
  }

  /** Respawn: back on your feet at home, full health, the world
   * exactly as you left it — the run continues. */
  private respawn(): void {
    this.hp = this.maxHp;
    this.hunger = Math.max(this.hunger, 50);
    this.thirst = Math.max(this.thirst, 50);
    const home = this.familyCenter();
    const spot = this.findFreeTileNear(home) ?? { ...home };
    this.tile = { ...spot };
    this.prevTile = { ...spot };
    this.lastRenderTile = { ...spot };
    this.dead = false;
    this.timeScale = 1;
    document.getElementById('game-over')?.setAttribute('hidden', '');
    this.showToast('You wake up at home, alive.', false);
    this.updateHud();
  }

  /** Back to the main menu: the game is saved, then the page
   * reloads cleanly to the start menu (Continue resumes it). */
  private goToMainMenu(): void {
    this.save();
    window.location.reload();
  }

  /** Add n of an item to the bag (stacking by id). */
  private addItem(id: string, name: string, n: number): void {
    if (n <= 0) return;
    const stack = this.items.find((s) => s.id === id);
    if (stack) stack.count += n;
    else this.items.push({ id, name, count: n });
    this.renderHands();
  }

  /** Gain an item (wood from a tree, a berry from a bush, a crafted
   * thing, the golden apple): it goes into a hand automatically
   * when one is free. A hand already holding the same item stacks
   * it there; otherwise the first empty hand (left first) takes it.
   * Only when both hands hold something else does it go into the
   * bag. This is NOT used by unequip / the equip swap, which must
   * put the item back in the bag (otherwise unequipping would
   * instantly re-equip it). */
  private gainItem(id: string, name: string, n: number): void {
    if (n <= 0) return;
    for (const hand of ['left', 'right'] as const) {
      if (this.hands[hand]?.id === id) {
        this.hands[hand]!.count += n;
        this.renderHands();
        return;
      }
    }
    for (const hand of ['left', 'right'] as const) {
      if (!this.hands[hand]) {
        this.hands[hand] = { id, name, count: n };
        this.renderHands();
        return;
      }
    }
    this.addItem(id, name, n);
  }

  /** How many of an item you carry (bag + both hands). */
  private countOf(id: string): number {
    let n = this.items.find((s) => s.id === id)?.count ?? 0;
    if (this.hands.left?.id === id) n += this.hands.left.count;
    if (this.hands.right?.id === id) n += this.hands.right.count;
    return n;
  }

  /** Craft a recipe: take its ingredients (bag first, then hands)
   * and put the result in your bag. Returns false if you do not
   * have enough of an ingredient. */
  private craft(recipeId: string): boolean {
    const r = RECIPES.find((x) => x.id === recipeId);
    if (!r) return false;
    // The table gates the advanced recipes: basics (plank, wall,
    // stick, crafting table, water bottle, wood bowl) craft
    // anywhere, but everything else needs you standing within 2
    // tiles of a placed crafting table. NPC cooking still uses
    // nearCraftingTableAt (their own spot), unchanged.
    if (!BASIC_RECIPES.has(recipeId) && !this.nearCraftingTable()) return false;
    // Recipes have a level requirement — soup needs Cooking 2.
    const req = Game.RECIPE_REQUIREMENTS[recipeId];
    if (req && !this.meetsRequirement(req, `cook ${r.name}`)) return false;
    for (const need of r.needs) {
      if (this.countOf(need.id) < need.count) return false;
    }
    // Crafting takes effort: 2 stamina and 1 hunger.
    if (!this.spendAction(2, 1)) return false;
    for (const need of r.needs) {
      let left = need.count;
      // Take from the bag first, then the hands.
      const bag = this.items.find((s) => s.id === need.id);
      if (bag) {
        const take = Math.min(bag.count, left);
        bag.count -= take; left -= take;
        if (bag.count === 0) this.items = this.items.filter((s) => s !== bag);
      }
      for (const hand of ['left', 'right'] as const) {
        if (left === 0) break;
        const h = this.hands[hand];
        if (h?.id === need.id) {
          const take = Math.min(h.count, left);
          h.count -= take; left -= take;
          if (h.count === 0) this.hands[hand] = null;
        }
      }
    }
    this.gainItem(r.makes.id, ITEM_DEFS[r.makes.id]?.name ?? r.makes.id, r.makes.count);
    // Cooking food trains Cooking: baking bread and cooking soup.
    if (r.makes.id === 'bread' || r.makes.id === 'mushroomSoup') this.gainSkillXp('Cooking', 10);
    this.renderHands();
    return true;
  }

  /** Is there a placed chest on this tile? */
  private isPlacedChest(x: number, y: number): boolean {
    return this.placedChests.some((c) => c.x === x && c.y === y);
  }

  /** The chest on this tile, if any. */
  private chestAt(x: number, y: number): { x: number; y: number; items: ItemStack[] } | null {
    return this.placedChests.find((c) => c.x === x && c.y === y) ?? null;
  }

  /** Can a chest go on this tile? Same rules as a bed or table. */
  /** Ground clutter a placed object cannot sit on — a bush, a grass
   * tuft, a flower, or a mushroom. (A table placed on a bush used
   * to keep giving berries when tapped, because the bush was still
   * there underneath it.) Planks are a floor, not clutter: anything
   * can stand on a plank. */
  private isGroundClutter(x: number, y: number): boolean {
    return World.isBush(x, y) || World.isTuft(x, y) || World.isFlower(x, y) || World.isMushroom(x, y);
  }

  private canPlaceChestAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Place the chest from your hand onto a tile. */
  private placeChestAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'chest') return false;
    if (!this.canPlaceChestAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedChests.push({ x, y, items: [] });
    this.renderHands();
    return true;
  }

  /** Is there a placed wood wall on this tile? */
  private isPlacedWall(x: number, y: number): boolean {
    return this.placedWalls.some((w) => w.x === x && w.y === y);
  }

  /** Can a wall go on this tile? Same rules as a bed or table.
   * A wall can stand on a plank floor — planks are a floor type,
   * and any object can be placed on top of one. */
  private canPlaceWallAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Place a wood wall from your hand onto a tile. */
  private placeWallAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'wall') return false;
    if (!this.canPlaceWallAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedWalls.push({ x, y });
    this.renderHands();
    return true;
  }

  /** The placed building whose footprint covers this tile, with its
   * definition — or null if no building is here. */
  private buildingAt(x: number, y: number): { def: import('./buildings').BuildingDef; b: { id: string; x: number; y: number } } | null {
    for (const b of this.placedBuildings) {
      const def = buildingById(b.id);
      if (!def) continue;
      if (x >= b.x && x < b.x + def.w && y >= b.y && y < b.y + def.h) return { def, b };
    }
    return null;
  }

  /** The door tile of a placed building: the south-centre tile of
   * its footprint. It is the one walkable tile in the footprint —
   * stepping on it takes you inside. */
  private buildingDoor(b: { x: number; y: number }, def: import('./buildings').BuildingDef): { x: number; y: number } {
    return { x: b.x + Math.floor(def.w / 2), y: b.y + def.h - 1 };
  }

  /** Is this tile part of any building's footprint (door included)? */
  private isBuildingTile(x: number, y: number): boolean {
    return this.buildingAt(x, y) !== null;
  }

  /** Is this tile a building's door (the entrance)? */
  private isBuildingDoor(x: number, y: number): boolean {
    const at = this.buildingAt(x, y);
    if (!at) return false;
    const d = this.buildingDoor(at.b, at.def);
    return x === d.x && y === d.y;
  }

  /** Does a building block movement here? Every footprint tile
   * blocks, except the door — that is the way in. */
  private isBuildingBlocked(x: number, y: number): boolean {
    return this.buildingAt(x, y) !== null && !this.isBuildingDoor(x, y);
  }

  /** Can a building of this kind go here, with (x, y) as the
   * top-left of its footprint? Every footprint tile has to be
   * clear ground: no water, tree, boulder, sapling, person, apple,
   * or other placed thing. Planks are a floor, not an obstacle —
   * a building can stand on them. */
  private canPlaceBuildingAt(id: string, x: number, y: number): boolean {
    const def = buildingById(id);
    if (!def) return false;
    for (let dy = 0; dy < def.h; dy++) {
      for (let dx = 0; dx < def.w; dx++) {
        const tx = x + dx, ty = y + dy;
        if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBoulder(tx, ty)) return false;
        if (World.isSapling(tx, ty)) return false;
        if (this.isGroundClutter(tx, ty)) return false;
        if (tx === this.eve.tile.x && ty === this.eve.tile.y) return false;
        if (this.kids.some((k) => tx === k.tile.x && ty === k.tile.y)) return false;
        if (tx === this.tile.x && ty === this.tile.y) return false;
        if (!this.goldenAppleTaken && tx === Game.GOLDEN_APPLE_TILE.x && ty === Game.GOLDEN_APPLE_TILE.y) return false;
        if (this.isPlacedBed(tx, ty) || this.isPlacedTable(tx, ty)) return false;
        if (this.isPlacedChest(tx, ty) || this.isPlacedWall(tx, ty)) return false;
        if (this.isBuildingTile(tx, ty)) return false;
      }
    }
    return true;
  }

  /** Place a building from its blueprint in your hand, with (x, y)
   * as the top-left of its footprint. Placing takes effort: 2
   * stamina and 1 hunger, spent only when it succeeds. */
  private placeBuildingAt(blueprint: string, x: number, y: number): boolean {
    const def = buildingForBlueprint(blueprint);
    if (!def) return false;
    const h = this.heldPlaceableHand();
    if (!h || h.item !== blueprint) return false;
    if (!this.canPlaceBuildingAt(def.id, x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedBuildings.push({ id: def.id, x, y });
    this.renderHands();
    return true;
  }

  /** The interior room of a building: a little bigger than its
   * footprint so there is space to walk. Walls are the border
   * cells; the exit door is the south-centre cell of the border. */
  private interiorSize(def: import('./buildings').BuildingDef): { w: number; h: number } {
    return { w: def.w + 2, h: def.h + 2 };
  }

  /** The exit door cell inside a building's interior room. */
  private interiorExit(size: { w: number; h: number }): { x: number; y: number } {
    return { x: Math.floor(size.w / 2), y: size.h - 1 };
  }

  /** Can the player step onto this interior cell? The border walls
   * block, except the exit door — that is the way out. */
  private isInteriorWalkable(size: { w: number; h: number }, x: number, y: number): boolean {
    if (x < 0 || x >= size.w || y < 0 || y >= size.h) return false;
    const exit = this.interiorExit(size);
    if (x === exit.x && y === exit.y) return true;
    if (x === 0 || x === size.w - 1 || y === 0 || y === size.h - 1) return false;
    return true;
  }

  /** Step into a building: you are inside its interior now, just
   * in from the exit door. Your overworld tile is kept so leaving
   * puts you back outside its door. */
  private enterBuilding(b: { id: string; x: number; y: number }): boolean {
    const def = buildingById(b.id);
    if (!def) return false;
    this.insideBuilding = { ...b };
    const size = this.interiorSize(def);
    const exit = this.interiorExit(size);
    this.interiorTile = { x: exit.x, y: exit.y - 1 };
    this.prevTile = { ...this.tile };
    this.lastRenderTile = { ...this.tile };
    this.updateReadout();
    return true;
  }

  /** Step out of a building: you appear on the tile just south of
   * its door, back in the overworld. If that tile is taken (a
   * person or something grew there while you were inside), the
   * nearest free tile around the door is used instead. */
  private exitBuilding(): boolean {
    if (!this.insideBuilding) return false;
    const def = buildingById(this.insideBuilding.id);
    if (!def) { this.insideBuilding = null; return false; }
    const door = this.buildingDoor(this.insideBuilding, def);
    const free = (x: number, y: number): boolean => {
      if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
      if (this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y)) return false;
      if (this.isPlacedWall(x, y) || this.isBuildingTile(x, y)) return false;
      if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
      if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
      return true;
    };
    let spot: { x: number; y: number } | null = null;
    for (let r = 0; r <= 3 && !spot; r++) {
      for (let dy = -r; dy <= r && !spot; dy++) {
        for (let dx = -r; dx <= r && !spot; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = door.x + dx, y = door.y + 1 + dy;
          if (free(x, y)) spot = { x, y };
        }
      }
    }
    this.tile = spot ?? { x: door.x, y: door.y + 1 };
    this.prevTile = { ...this.tile };
    this.lastRenderTile = { ...this.tile };
    this.insideBuilding = null;
    this.updateReadout();
    return true;
  }

  /** The dungeon layout for this seed (cached). */
  private dungeonLayout(): DungeonLayout {
    if (!this.dungeonLayoutCache) this.dungeonLayoutCache = generateDungeon();
    return this.dungeonLayoutCache;
  }

  /** Where the staircase goes: the nearest dry, walkable tile to
   * the spawn, scanning rings around a spot just east of it. */
  private findDungeonStairsSpot(): { x: number; y: number } {
    for (let r = 0; r <= 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = 35 + dx, y = 32 + dy;
          if (x === SPAWN.x && y === SPAWN.y) continue;
          if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) continue;
          if (this.isBuildingTile(x, y) || this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y)) continue;
          if (this.isPlacedWall(x, y) || this.isPlacedWell(x, y)) continue;
          return { x, y };
        }
      }
    }
    return { x: 35, y: 32 };
  }

  /** Step down the staircase: you are in the dungeon now, on its
   * entry stairs. Your overworld tile is kept so leaving puts
   * you back on the staircase. */
  private enterDungeon(): boolean {
    const layout = this.dungeonLayout();
    this.insideDungeon = true;
    this.dungeonTile = { ...layout.stairs };
    this.prevTile = { ...this.tile };
    this.lastRenderTile = { ...this.tile };
    this.showToast('Stone Soup — the dungeon below', false);
    this.updateReadout();
    return true;
  }

  /** Climb back up: you appear beside the staircase by the
   * spawn — not on it, or the next tick would take you straight
   * back down. If the tiles around it are taken, the nearest
   * free tile around the stairs is used instead. */
  private exitDungeon(): boolean {
    if (!this.insideDungeon) return false;
    const free = (x: number, y: number): boolean => {
      if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
      if (this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y)) return false;
      if (this.isPlacedWall(x, y) || this.isBuildingTile(x, y)) return false;
      if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
      if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
      return true;
    };
    let spot: { x: number; y: number } | null = null;
    for (let r = 1; r <= 3 && !spot; r++) {
      for (let dy = -r; dy <= r && !spot; dy++) {
        for (let dx = -r; dx <= r && !spot; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = this.dungeonStairs.x + dx, y = this.dungeonStairs.y + dy;
          if (free(x, y)) spot = { x, y };
        }
      }
    }
    this.tile = spot ?? { x: this.dungeonStairs.x, y: this.dungeonStairs.y + 1 };
    this.prevTile = { ...this.tile };
    this.lastRenderTile = { ...this.tile };
    this.insideDungeon = false;
    this.updateReadout();
    return true;
  }

  /** Fill the dungeon with its monsters and loot (once per
   * world — on a new game, or on loading an old save that
   * predates the dungeon). */
  private spawnDungeonContents(): void {
    const layout = this.dungeonLayout();
    for (const s of layout.monsterSpawns) this.spawnAnimal(s.kind, s.x, s.y, true);
    for (const l of layout.lootSpawns) this.dungeonLoot.push({ ...l });
  }

  /** The dungeon loot pile on a tile, if any. */
  private dungeonLootAt(x: number, y: number): { id: string; name: string; count: number; x: number; y: number } | null {
    return this.dungeonLoot.find((g) => g.x === x && g.y === y) ?? null;
  }

  /** Pick up a dungeon loot pile: gold goes to your purse,
   * anything else to your bag. */
  private pickUpDungeonLoot(x: number, y: number): boolean {
    const pile = this.dungeonLootAt(x, y);
    if (!pile) return false;
    if (pile.id === 'gold') {
      this.gold += pile.count;
      this.showToast(`+${pile.count} gold`, false);
    } else {
      this.gainItem(pile.id, pile.name, pile.count);
    }
    this.dungeonLoot = this.dungeonLoot.filter((g) => g !== pile);
    this.updateHud();
    return true;
  }

  /** The dungeon's fit-zoom camera: the whole dungeon fits on
   * screen with a margin. Shared by the tap handler and the
   * renderer so a tap lands on the tile you see. */
  private dungeonView(): { z: number; camX: number; camY: number } {
    const layout = this.dungeonLayout();
    const roomW = layout.w * TILE, roomH = layout.h * TILE;
    const z = Math.max(0.5, Math.min(5, Math.min(this.viewW / (roomW + 48), this.viewH / (roomH + 48))));
    return { z, camX: roomW / 2 - this.viewW / (2 * z), camY: roomH / 2 - this.viewH / (2 * z) };
  }

  /** The nearest chest to (x, y), or null if there is none. */
  private nearestChest(x: number, y: number): { x: number; y: number; items: ItemStack[] } | null {
    let best: { x: number; y: number; items: ItemStack[] } | null = null;
    let bestDist = Infinity;
    for (const c of this.placedChests) {
      const d = Math.abs(c.x - x) + Math.abs(c.y - y);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return best;
  }

  /** The nearest well to a tile, or null if no well is placed. */
  private nearestWell(x: number, y: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestDist = Infinity;
    for (const w of this.placedWells) {
      const d = Math.abs(w.x - x) + Math.abs(w.y - y);
      if (d < bestDist) { bestDist = d; best = w; }
    }
    return best;
  }

  /** A walkable tile beside a well to stand on while drinking. */
  private wellSideTile(well: { x: number; y: number }, self: 'eve' | 'kid', npc?: { tile: Vec }): { x: number; y: number } | null {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = well.x + dx, y = well.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { x, y };
    }
    return null;
  }

  /** Move a stack of an item into a chest. */
  private storeInChest(chest: { items: ItemStack[] }, id: string, name: string, n: number): void {
    if (n <= 0) return;
    const stack = chest.items.find((s) => s.id === id);
    if (stack) stack.count += n;
    else chest.items.push({ id, name, count: n });
  }

  /** Which chest is open in the chest panel right now, if any. */
  private openChestTile: { x: number; y: number } | null = null;

  /** Open a chest (tap it within 2 tiles): its panel shows what is
   * stored, and your bag so you can put things in. */
  openChest(x: number, y: number): boolean {
    if (!this.isPlacedChest(x, y)) return false;
    if (Math.max(Math.abs(x - this.tile.x), Math.abs(y - this.tile.y)) > 2) return false;
    this.openChestTile = { x, y };
    this.renderChestPanel();
    this.showOverlayPanel('chest');
    return true;
  }

  /** Fill the chest panel: what is in the chest (with a Take
   * button per stack) and your bag (with a Store button per stack). */
  private renderChestPanel(): void {
    const chest = this.openChestTile ? this.chestAt(this.openChestTile.x, this.openChestTile.y) : null;
    const contentsEl = document.getElementById('chest-contents');
    const bagEl = document.getElementById('chest-bag');
    if (!chest || !contentsEl || !bagEl) return;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    setText('chest-title', 'Chest');
    setText('chest-note', chest.items.length === 0
      ? 'Empty. Your workers store wood, stone and berries here.'
      : `${chest.items.reduce((n, s) => n + s.count, 0)} item${chest.items.reduce((n, s) => n + s.count, 0) === 1 ? '' : 's'} stored here.`);
    contentsEl.innerHTML = chest.items.length === 0
      ? '<div class="tab-note">Nothing stored yet.</div>'
      : chest.items.map((s) => `<div class="tab-row"><span>${Game.itemIcon(s.id)} ${esc(s.name)} ×${s.count}</span><span><button data-chest-take="${s.id}">Take</button></span></div>`).join('');
    const mine = [...this.items, ...(['left', 'right'] as const).map((h) => this.hands[h]).filter((s): s is ItemStack => !!s)];
    bagEl.innerHTML = mine.length === 0
      ? '<div class="tab-note">Your bag and hands are empty.</div>'
      : mine.map((s) => `<div class="tab-row"><span>${Game.itemIcon(s.id)} ${esc(s.name)} ×${s.count}</span><span><button data-chest-store="${s.id}">Store</button></span></div>`).join('');
  }

  /** Take a whole stack out of the open chest (into a hand if one
   * is free, else the bag). */
  takeFromChest(id: string): boolean {
    const chest = this.openChestTile ? this.chestAt(this.openChestTile.x, this.openChestTile.y) : null;
    if (!chest) return false;
    const stack = chest.items.find((s) => s.id === id);
    if (!stack) return false;
    chest.items = chest.items.filter((s) => s.id !== id);
    this.gainItem(stack.id, stack.name, stack.count);
    this.renderChestPanel();
    return true;
  }

  /** Put a whole stack from your bag (or a hand) into the open
   * chest. */
  storeToChest(id: string): boolean {
    const chest = this.openChestTile ? this.chestAt(this.openChestTile.x, this.openChestTile.y) : null;
    if (!chest) return false;
    // Bag first, then a hand.
    const bagStack = this.items.find((s) => s.id === id);
    if (bagStack) {
      this.items = this.items.filter((s) => s.id !== id);
      this.storeInChest(chest, bagStack.id, bagStack.name, bagStack.count);
      this.renderChestPanel();
      this.renderHands();
      return true;
    }
    for (const hand of ['left', 'right'] as const) {
      const s = this.hands[hand];
      if (s && s.id === id) {
        this.hands[hand] = null;
        this.storeInChest(chest, s.id, s.name, s.count);
        this.renderChestPanel();
        this.renderHands();
        return true;
      }
    }
    return false;
  }

  /** Is there a placed plank (wooden floor) on this tile? */
  private isPlacedPlank(x: number, y: number): boolean {
    return this.placedPlanks.some((p) => p.x === x && p.y === y);
  }

  /** Can a plank go on this tile? Grass only — not water, a tree, a
   * boulder, a sapling, Eve, you, the golden apple, or another
   * placed thing (bed, table, plank). */
  private canPlacePlankAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedPlank(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Place a wood plank from your hand onto a tile, as flooring.
   * Returns false if you are not holding one, or the tile cannot
   * take one. */
  private placePlankAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'plank') return false;
    if (!this.canPlacePlankAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedPlanks.push({ x, y });
    this.renderHands();
    return true;
  }

  /** Is there a placed bed on this tile? */
  private isPlacedBed(x: number, y: number): boolean {
    return this.placedBeds.some((b) => b.x === x && b.y === y);
  }

  /** Which hand (if any) is holding a bed right now. */
  private heldBedHand(): 'left' | 'right' | null {
    if (this.hands.left?.id === 'bed') return 'left';
    if (this.hands.right?.id === 'bed') return 'right';
    return null;
  }

  /** Can a bed go on this tile? Not water, not an obstacle, not
   * Eve, not you, not the golden apple, and not another bed, a
   * crafting table, or a plank floor. */
  /** Can a bed go on this tile? A bed is furniture — it can sit
   * on a plank floor (the planks draw under it, the bed on top),
   * so plank tiles are fine. It still cannot go on water, trees,
   * boulders, saplings, people, the apple, or another placed
   * thing. */
  private canPlaceBedAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Is there a crafting table on this tile? */
  private isPlacedTable(x: number, y: number): boolean {
    return this.placedTables.some((t) => t.x === x && t.y === y);
  }

  /** Are you standing near a placed crafting table (within 2
   * tiles)? The table unlocks the full recipe list — beds, chests,
   * tools, blueprints, and every object. */
  private nearCraftingTable(): boolean {
    return this.placedTables.some((t) => Math.max(Math.abs(t.x - this.tile.x), Math.abs(t.y - this.tile.y)) <= 2);
  }

  /** Is there a crafting table within 2 tiles of this tile (for an
   * NPC — the same range you use)? */
  private nearCraftingTableAt(x: number, y: number): boolean {
    return this.placedTables.some((t) => Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) <= 2);
  }

  /** A grass tile near a point that an NPC can till into a dirt
   * patch (and stand beside — the tile itself is walkable, so the
   * NPC tills the tile they are standing on when they arrive). */
  private findTillSpot(x: number, y: number, self: 'eve' | 'kid', npc?: { tile: Vec }): Vec | null {
    for (let r = 0; r <= NPC_HOME_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = x + dx, ty = y + dy;
          if (!this.canTillAt(tx, ty)) continue;
          if (!this.isWalkableForNpc(tx, ty, self, npc)) continue;
          if (!this.nearHome(tx, ty)) continue;
          return { x: tx, y: ty };
        }
      }
    }
    return null;
  }

  /** Can a crafting table go on this tile? Same rules as a bed —
   * and (v84) it can stand on a placed wood plank floor, like a
   * bed does. */
  private canPlaceTableAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Which hand (if any) holds a placeable item right now — a bed,
   * a sapling, a crafting table, or a wood plank — and which item
   * it is. The selected hand wins: tapping a hand slot selects it
   * for use, and placing takes from the hand you selected. With no
   * hand selected it is the first hand holding a placeable. */
  private heldPlaceableHand(): { hand: 'left' | 'right'; item: string } | null {
    const isPlaceable = (id?: string) => id === 'bed' || id === 'sapling' || id === 'craftingTable' || id === 'plank' || id === 'chest' || id === 'wall' || id === 'waterWell' || isBlueprintId(id);
    if (this.selectedHand) {
      const id = this.hands[this.selectedHand]?.id;
      if (isPlaceable(id)) return { hand: this.selectedHand, item: id as string };
    }
    for (const hand of ['left', 'right'] as const) {
      const id = this.hands[hand]?.id;
      if (isPlaceable(id)) return { hand, item: id as string };
    }
    return null;
  }

  /** Can this placeable item go on this tile? */
  private canPlaceItemAt(item: string, x: number, y: number): boolean {
    if (item === 'bed') return this.canPlaceBedAt(x, y);
    if (item === 'sapling') return this.canPlantSaplingAt(x, y);
    if (item === 'craftingTable') return this.canPlaceTableAt(x, y);
    if (item === 'plank') return this.canPlacePlankAt(x, y);
    if (item === 'chest') return this.canPlaceChestAt(x, y);
    if (item === 'wall') return this.canPlaceWallAt(x, y);
    if (item === 'waterWell') return this.canPlaceWellAt(x, y);
    if (isBlueprintId(item)) {
      const def = buildingForBlueprint(item);
      return def ? this.canPlaceBuildingAt(def.id, x, y) : false;
    }
    return false;
  }

  /** Place the crafting table from your hand onto a tile. */
  private placeTableAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'craftingTable') return false;
    if (!this.canPlaceTableAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedTables.push({ x, y });
    this.renderHands();
    return true;
  }

  /** Place whichever placeable item is in a hand onto a tile.
   * Placing takes effort: 2 stamina and 1 hunger, spent only when
   * the placement succeeds. */
  private placeItemAt(item: string, x: number, y: number): boolean {
    if (this.stamina < 2) return false;
    let ok = false;
    if (item === 'bed') ok = this.placeBedAt(x, y);
    else if (item === 'sapling') ok = this.plantSaplingAt(x, y);
    else if (item === 'craftingTable') ok = this.placeTableAt(x, y);
    else if (item === 'plank') ok = this.placePlankAt(x, y);
    else if (item === 'chest') ok = this.placeChestAt(x, y);
    else if (item === 'wall') ok = this.placeWallAt(x, y);
    else if (item === 'waterWell') ok = this.placeWellAt(x, y);
    else if (isBlueprintId(item)) ok = this.placeBuildingAt(item, x, y);
    if (ok) this.spendAction(2, 1);
    return ok;
  }

  /** A tile you can drop a stack on: within 2 tiles of you (the
   * drop distance — never anywhere on the map), and somewhere a
   * pile can actually sit and be picked back up — no water, trees
   * or boulders, no placed furniture, and not on top of Eve or a
   * kid. Your own tile is fine: the pile lands at your feet. */
  private canDropAt(x: number, y: number): boolean {
    if (Math.max(Math.abs(x - this.tile.x), Math.abs(y - this.tile.y)) > 2) return false;
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y) || this.isPlacedWell(x, y) || this.isBuildingTile(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    return true;
  }

  /** Pull a tile back inside the 2-tile drop distance around you,
   * so the yellow drop square never wanders off across the map. */
  private clampDropTarget(t: { x: number; y: number }): { x: number; y: number } {
    const dx = Math.max(-2, Math.min(2, t.x - this.tile.x));
    const dy = Math.max(-2, Math.min(2, t.y - this.tile.y));
    return { x: this.tile.x + dx, y: this.tile.y + dy };
  }

  /** Drop the whole stack from a hand onto a tile, as a ground
   * pile. Returns false if the hand is empty or the tile cannot
   * take a pile. Dropping is free — no stamina, no hunger. */
  private dropHandItem(hand: 'left' | 'right', x: number, y: number): boolean {
    const stack = this.hands[hand];
    if (!stack) return false;
    if (!this.canDropAt(x, y)) return false;
    this.hands[hand] = null;
    if (this.selectedHand === hand) this.selectedHand = null;
    this.dropGroundItem(stack.id, stack.name, stack.count, x, y);
    this.renderHands();
    return true;
  }

  /** Wait — fast-forward time. Advances the world by `minutes`
   * (or until 06:00 tomorrow for 'morning') by running that many
   * ticks, so the world keeps living while you wait: Eve and your
   * kids wander, hunger and thirst drain, saplings grow. You stand
   * still while waiting. Returns the minutes that passed. */
  wait(minutes: number | 'morning'): number {
    let mins: number;
    if (minutes === 'morning') {
      const mod = this.gameMinutes % Game.MINUTES_PER_DAY;
      mins = mod < 360 ? 360 - mod : 360 + Game.MINUTES_PER_DAY - mod;
    } else {
      mins = minutes;
    }
    // Run the ticks at 1x so each tick is exactly 1 game minute,
    // whatever speed the dev tools had set — then put it back.
    // `waiting` makes onTick skip movement, so you stand still.
    // Each onTick is a real tick: the clock's tick counter advances
    // first (onTick's hunger/thirst/sapling/kid logic reads it), the
    // same order the TickClock uses.
    const prevScale = this.timeScale;
    this.timeScale = 1;
    this.waiting = true;
    for (let i = 0; i < mins; i++) { this.clock.tick += 1; this.onTick(); }
    this.waiting = false;
    this.timeScale = prevScale;
    this.updateHud();
    this.updateReadout();
    this.renderMenuTab();
    return mins;
  }

  /** Sleep in a placed bed: your stamina comes back to full, you
   * feel a little less hungry, and the night passes — you wake at
   * 06:00 the next morning (or the same morning if it is already
   * past midnight but before dawn). */
  private sleepInBed(): void {
    this.stamina = 100;
    this.hunger = Math.min(100, this.hunger + 20);
    const mod = this.gameMinutes % Game.MINUTES_PER_DAY;
    const advance = mod < 360 ? 360 - mod : 360 + Game.MINUTES_PER_DAY - mod;
    this.gameMinutes += advance;
    this.updateHud();
    this.updateReadout();
  }

  /** Place the bed from your hand onto a tile. Returns false if you
   * are not holding one, or the tile cannot take a bed. */
  private placeBedAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'bed') return false;
    if (!this.canPlaceBedAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedBeds.push({ x, y });
    this.renderHands();
    return true;
  }

  /** A child's growth stage, from the ticks since birth. Null if
   * there is no such child. */
  private kidStage(kid: Kid | null): 'Child' | 'Teen' | 'Adult' | null {
    if (!kid) return null;
    const age = this.clock.tick - kid.bornTick;
    if (age < KID_GROW_TICKS) return 'Child';
    if (age < KID_GROW_TICKS * 2) return 'Teen';
    return 'Adult';
  }

  /** True while a kid is still a baby (their first game day):
   * they babble gibberish instead of talking. */
  private isBaby(kid: Kid | null): boolean {
    if (!kid) return false;
    return this.clock.tick - kid.bornTick < BABY_AGE_TICKS;
  }

  /** A first name for a baby of this gender, one no living kid
   * already has — every child gets a different first name. Falls
   * back to any name when the list is exhausted. */
  private randomFirstName(gender: 'male' | 'female'): string {
    const list = gender === 'male' ? KID_BOY_NAMES : KID_GIRL_NAMES;
    const used = new Set(this.kids.map((k) => k.name.split(' ')[0]));
    const free = list.filter((n) => !used.has(n));
    const pool = free.length > 0 ? free : list;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /** A surname no living kid already has — so each of Eve's babies
   * founds a different lineage. Falls back to any when the list
   * is exhausted. */
  private randomLastName(): string {
    const used = new Set(this.kids.map((k) => k.lastName).filter(Boolean));
    const free = KID_LAST_NAMES.filter((n) => !used.has(n));
    const pool = free.length > 0 ? free : KID_LAST_NAMES;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /** A random baby name: a first name no living kid has, plus a
   * surname. A grandchild inherits their father's last name
   * (pass it in); Eve's babies get a fresh one no living kid has,
   * so every child founds a different lineage. The full name is
   * "First Last". */
  private randomKidName(fatherLastName?: string | null): { name: string; lastName: string; gender: 'male' | 'female' } {
    const gender: 'male' | 'female' = Math.random() < 0.5 ? 'male' : 'female';
    const first = this.randomFirstName(gender);
    const last = fatherLastName ?? this.randomLastName();
    return { name: `${first} ${last}`, lastName: last, gender };
  }

  /** Find a kid by name — the full "First Last", or just the first
   * name (old saves stored first names in partner and mother).
   * Matching by first name keeps old couples and mothers linked
   * after the surname migration. */
  private kidByName(name: string): Kid | undefined {
    return this.kids.find((k) => k.name === name || k.name.split(' ')[0] === name);
  }

  /** A free tile near a spot (not water, tree, boulder, bed, Eve,
   * you, or the apple), searching outward to radius 2. Null if
   * none is free. */
  private findFreeTileNear(at: { x: number; y: number }): { x: number; y: number } | null {
    for (let r = 1; r <= 2; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = at.x + dx, y = at.y + dy;
          if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) continue;
          if (this.isPlacedBed(x, y)) continue;
          if (this.isPlacedTable(x, y)) continue;
          if (x === this.eve.tile.x && y === this.eve.tile.y) continue;
          if (x === this.tile.x && y === this.tile.y) continue;
          if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) continue;
          if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) continue;
          return { x, y };
        }
      }
    }
    return null;
  }

  /** Spend the night with Eve. Needs 10 hearts and a placed bed.
   * A baby is born by the bed — a boy or girl name at random, with
   * your last name if you have one — and added to the logbook.
   * Eve can have as many children as you like; the button does not
   * disappear after the first. Returns false if it cannot happen. */
  private spendNightWithEve(): boolean {
    if (this.eve.favor < NPC_FAVOR_MAX) return false;
    if (this.placedBeds.length === 0) return false;
    const tile = this.findFreeTileNear(this.eve.tile);
    if (!tile) return false;
    // A fresh surname no living kid has — every one of Eve's
    // babies founds a different lineage.
    const { name, lastName, gender } = this.randomKidName();
    const kid: Kid = {
      name, lastName, gender, tile, bornTick: this.clock.tick,
      prevTile: { ...tile }, lastRenderTile: { ...tile },
      facing: { x: 0, y: 1 }, wanderTarget: null, wanderPauseUntil: 0,
      hunger: 100, thirst: 100, energy: 100, seekKind: null,
      work: null, workTarget: null, carried: [], tool: null,
      mother: 'Eve', gen: 1,
    };
    this.kids.push(kid);
    this.npcs.push({
      id: `kid-${this.kids.length}`, name, title: 'Your child',
      detail: `Your ${gender === 'male' ? 'son' : 'daughter'} with Eve. Born by the bed you placed.`,
      favor: 5, met: true,
    });
    setText('eve-greeting', `The night passes... and a baby is born. Meet ${name}, our child.`);
    this.renderMenuTab();
    // The night scene: the image you sent, full screen, with a
    // close button. It shows every time you spend the night.
    this.showEveNightScene();
    return true;
  }

  /** Show the night scene with Eve (the image, full screen). */
  private showEveNightScene(): void {
    const el = document.getElementById('eve-night-scene');
    if (el) el.hidden = false;
  }

  /** Hide the night scene with Eve. */
  private hideEveNightScene(): void {
    const el = document.getElementById('eve-night-scene');
    if (el) el.hidden = true;
  }

  /** Two grown children have a baby: when a grown son and a grown
   * daughter are both in the family, a baby is born near them —
   * your grandchild, with a random name, who grows up the same
   * way (4 days to fully grown) and can have children of their
   * own in turn. At most one birth every 2 game days, so the
   * family grows steadily instead of all at once. */
  /** The babies crying for this NPC as their mother — Child-stage
   * kids whose mother is this NPC and whose hunger is below the
   * cry threshold. Eve is the mother of your children with her;
   * a grown daughter is the mother of her own children. */
  private cryingBabiesFor(npc: object, self: 'eve' | 'kid'): Kid[] {
    const name = self === 'eve' ? 'Eve' : (npc as Kid).name;
    if (!name) return [];
    const first = name.split(' ')[0];
    return this.kids.filter((k) => (k.mother === name || k.mother === first) && this.kidStage(k) === 'Child' && k.hunger < BABY_CRY_HUNGER);
  }

  /** A baby dies of hunger: removed from the family, and the loss
   * is remembered in the logbook. Only happens when a baby's
   * hunger has sat at 0 for BABY_STARVE_TICKS — the mother had
   * 35 game hours from the first cry, so this is a real failure
   * to feed, not a surprise. */
  /** A kid dies — of old age, or a starving baby. They are gone:
   * their bones stay where they fell, and what they carried drops
   * on the ground for anyone to pick up. The loss is remembered
   * in the logbook. */
  private killNpc(kid: Kid, cause: 'old age' | 'hunger'): void {
    this.kids = this.kids.filter((k) => k !== kid);
    this.npcs = this.npcs.filter((n) => n.name !== kid.name);
    if (this.activeKid === kid) this.activeKid = this.kids[0] ?? null;
    const ageDays = Math.floor((this.clock.tick - kid.bornTick) / TICKS_PER_DAY);
    // Bones where they fell.
    const spot = this.findFreeTileNear(kid.tile) ?? { ...kid.tile };
    this.bones.push({ x: spot.x, y: spot.y, name: kid.name, day: this.day });
    // What they carried — and the tool they held — drops on the
    // ground, one pile per stack, for anyone to pick up.
    for (const s of kid.carried) {
      this.dropGroundItem(s.id, s.name, s.count, spot.x, spot.y);
    }
    if (kid.tool) this.dropGroundItem(kid.tool, ITEM_DEFS[kid.tool]?.name ?? kid.tool, 1, spot.x, spot.y);
    if (kid.bottle) this.dropGroundItem(kid.bottle === 'full' ? 'waterBottleFull' : 'waterBottle', kid.bottle === 'full' ? 'Water Bottle (Full)' : 'Water Bottle', 1, spot.x, spot.y);
    this.npcs.push({
      id: `dead-${kid.name}-${this.clock.tick}`, name: kid.name,
      title: cause === 'old age' ? 'Died of old age' : 'Died young',
      detail: cause === 'old age'
        ? `${kid.name} died of old age on day ${this.day}, at ${ageDays} days old.`
        : `${kid.name} died of hunger as a baby.`,
      favor: 0, met: true,
    });
    this.showToast(`${kid.name} died of ${cause}.`, true);
    this.renderMenuTab();
  }

  /** A baby dies of hunger: removed from the family, and the loss
   * is remembered in the logbook. Only happens when a baby's
   * hunger has sat at 0 for BABY_STARVE_TICKS — the mother had
   * plenty of time to feed them. */
  private killBaby(kid: Kid): void {
    this.killNpc(kid, 'hunger');
  }

  /** Old age: once a day, every kid old enough rolls to die. From
   * 130 days old the chance grows each day, so most live well
   * past 130 — but at 160 days it is certain, the maximum. */
  private tickOldAge(): void {
    if (this.clock.tick <= 0 || this.clock.tick % TICKS_PER_DAY !== 0) return;
    for (const kid of [...this.kids]) {
      const ageDays = (this.clock.tick - kid.bornTick) / TICKS_PER_DAY;
      if (ageDays < NPC_OLD_AGE_MIN_DAYS) continue;
      const chance = Math.min(1, (ageDays - (NPC_OLD_AGE_MIN_DAYS - 1)) / (NPC_OLD_AGE_MAX_DAYS - NPC_OLD_AGE_MIN_DAYS + 1));
      if (Math.random() < chance) this.killNpc(kid, 'old age');
    }
  }

  /** Grown kids pair up: two adults of opposite genders, neither
   * with a partner yet, become a couple. They stay a couple (the
   * partner's name is saved), and a couple has babies together —
   * see npcReproduce. Runs every 60 ticks, before npcReproduce. */
  private npcPairUp(): void {
    const adults = this.kids.filter((k) => this.kidStage(k) === 'Adult');
    const bachelors = adults.filter((k) => k.gender === 'male' && !k.partner);
    const spinsters = adults.filter((k) => k.gender === 'female' && !k.partner);
    const pairs = Math.min(bachelors.length, spinsters.length);
    for (let i = 0; i < pairs; i++) {
      bachelors[i].partner = spinsters[i].name;
      spinsters[i].partner = bachelors[i].name;
    }
    if (pairs > 0) this.renderMenuTab();
  }

  /** A partnered couple has a baby: when a grown son and a grown
   * daughter are a couple, they have a baby of their own — your
   * grandchild, with a random name, who grows up the same way and
   * can pair up and have children in turn. At most one birth every
   * 2 game days, so the family grows steadily instead of all at
   * once. With several couples, a random couple has the baby. */
  private npcReproduce(): void {
    if (this.clock.tick - this.npcLastBirthTick < KID_GROW_TICKS) return;
    // Only a real couple has a baby. Collect the pairs where both
    // are still adults and still each other's partner.
    const couples: { father: Kid; mother: Kid }[] = [];
    for (const father of this.kids) {
      if (father.gender !== 'male' || this.kidStage(father) !== 'Adult' || !father.partner) continue;
      const mother = this.kidByName(father.partner);
      if (mother && mother.gender === 'female' && this.kidStage(mother) === 'Adult' && (mother.partner === father.name || mother.partner === father.name.split(' ')[0])) couples.push({ father, mother });
    }
    if (couples.length === 0) return;
    const { father, mother } = couples[Math.floor(Math.random() * couples.length)];
    const tile = this.findFreeTileNear(father.tile);
    if (!tile) return;
    // A grandchild inherits their father's last name — the
    // lineage carries on down the father's line.
    const { name, lastName, gender } = this.randomKidName(father.lastName);
    const kid: Kid = {
      name, lastName, gender, tile, bornTick: this.clock.tick,
      prevTile: { ...tile }, lastRenderTile: { ...tile },
      facing: { x: 0, y: 1 }, wanderTarget: null, wanderPauseUntil: 0,
      hunger: 100, thirst: 100, energy: 100, seekKind: null,
      work: null, workTarget: null, carried: [], tool: null,
      mother: mother.name, gen: (mother.gen ?? 1) + 1,
      settlement: father.settlement ?? null,
    };
    this.kids.push(kid);
    this.npcs.push({
      id: `kid-${this.kids.length}`, name, title: 'Your grandchild',
      detail: `Child of ${father.name} and ${mother.name}.`,
      favor: 5, met: true,
    });
    this.npcLastBirthTick = this.clock.tick;
    this.renderMenuTab();
  }

  /** Land an NPC can walk on a long trip: no water, trees,
   * boulders, or placed furniture and buildings — and no person
   * standing there. People move, but a path routed straight
   * through someone standing still would wait behind them
   * forever; the pathfinder goes around instead. */
  private isPathable(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y) || this.isPlacedWell(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    return true;
  }

  /** A walkable path from one tile to another, as a list of tiles
   * to step on (the start tile excluded, the destination
   * included), or null when no way through exists. Breadth-first
   * search over walkable land, capped so a trip across the map
   * cannot run away. Founders and traders follow it one tile a
   * tick — that is how a road gets worn between two places. */
  private findPath(from: { x: number; y: number }, to: { x: number; y: number }, maxNodes = 20000): { x: number; y: number }[] | null {
    const key = (x: number, y: number): string => x + ',' + y;
    const prev = new Map<string, { x: number; y: number }>();
    const seen = new Set<string>([key(from.x, from.y)]);
    const queue: { x: number; y: number }[] = [{ ...from }];
    let head = 0;
    while (head < queue.length && queue.length <= maxNodes) {
      const cur = queue[head++];
      if (cur.x === to.x && cur.y === to.y) {
        const path: { x: number; y: number }[] = [];
        let c: { x: number; y: number } | undefined = cur;
        while (c && !(c.x === from.x && c.y === from.y)) {
          path.push({ ...c });
          c = prev.get(key(c.x, c.y));
        }
        path.reverse();
        return path;
      }
      for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
        const nx = cur.x + d.x, ny = cur.y + d.y;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        // The destination itself is always reachable — a founder
        // can arrive at the site even if their partner, who got
        // there first, is already standing on it.
        if ((nx !== to.x || ny !== to.y) && !this.isPathable(nx, ny)) continue;
        seen.add(k);
        prev.set(k, { ...cur });
        queue.push({ x: nx, y: ny });
      }
    }
    return null;
  }

  /** A place for a new settlement: free land 30–45 tiles from
   * home, far from any other settlement, and reachable on foot
   * (a path exists). Tries a few directions; null when none
   * works out. */
  private findSettlementSite(): { x: number; y: number } | null {
    const home = this.familyCenter();
    for (let tries = 0; tries < 24; tries++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = SETTLEMENT_FOUND_MIN_DIST + Math.random() * (SETTLEMENT_FOUND_MAX_DIST - SETTLEMENT_FOUND_MIN_DIST);
      const x = Math.round(home.x + Math.cos(angle) * dist);
      const y = Math.round(home.y + Math.sin(angle) * dist);
      if (!this.isPathable(x, y)) continue;
      if (this.settlements.some((s) => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) < SETTLEMENT_MIN_SEPARATION)) continue;
      if (Math.max(Math.abs(x - home.x), Math.abs(y - home.y)) < SETTLEMENT_MIN_SEPARATION) continue;
      const path = this.findPath(home, { x, y });
      if (!path || path.length < 10) continue;
      return { x, y };
    }
    return null;
  }

  /** Settlements, trade and splitting — checked once an hour
   * (every 60 ticks), alongside pairing and births. A grown
   * grandchild couple (generation 2 or later) may leave home and
   * found a new settlement; settlers with enough carried wood
   * and stone build more houses there; and traders carry goods
   * between home and each settlement about once a game day. */
  private checkSettlements(): void {
    // A new tribe splits off: after two generations, when a grown
    // grandchild couple exists and home still has enough adults
    // to spare them, the couple leaves to found a settlement of
    // their own. They take no babies with them (a crying baby
    // left behind would starve), and splits are paced.
    if (this.settlements.length < SETTLEMENT_MAX_COUNT
      && this.clock.tick - this.lastSplitTick >= SETTLEMENT_SPLIT_COOLDOWN_TICKS) {
      const adults = this.kids.filter((k) => this.kidStage(k) === 'Adult' && !k.settlement && !k.journey);
      if (adults.length >= 4) {
        for (const father of adults) {
          if (father.gender !== 'male' || (father.gen ?? 1) < 2 || !father.partner) continue;
          const mother = adults.find((k) => (k.name === father.partner || k.name.split(' ')[0] === father.partner) && k.gender === 'female' && (k.partner === father.name || k.partner === father.name.split(' ')[0]) && (k.gen ?? 1) >= 2);
          if (!mother) continue;
          // No crying-age babies: a mother who leaves cannot feed
          // a baby she left behind.
          if (this.kids.some((k) => k.mother === mother.name && this.kidStage(k) === 'Child')) continue;
          const site = this.findSettlementSite();
          if (!site) continue;
          const fatherPath = this.findPath(father.tile, site);
          const motherPath = this.findPath(mother.tile, site);
          if (!fatherPath || fatherPath.length < 10 || !motherPath || motherPath.length < 10) continue;
          father.work = null;
          father.workTarget = null;
          father.autoWork = null;
          father.wanderTarget = null;
          father.journey = { path: fatherPath, i: 0, kind: 'found', dest: { ...site } };
          mother.work = null;
          mother.workTarget = null;
          mother.autoWork = null;
          mother.wanderTarget = null;
          mother.journey = { path: motherPath, i: 0, kind: 'found', dest: { ...site } };
          this.lastSplitTick = this.clock.tick;
          this.npcs.push({
            id: `split-${father.name}-${this.clock.tick}`, name: `${father.name} & ${mother.name}`,
            title: 'Left to found a settlement',
            detail: `${father.name} and ${mother.name} set out from Hollowvale to build a new home of their own.`,
            favor: 5, met: true,
          });
          this.renderMenuTab();
          break;
        }
      }
    }
    // Settlers build: a settler carrying enough wood and stone
    // puts up another house near their settlement centre — so
    // towns grow house by house, built by the people who live
    // there, not just by skipping years. A cottage costs 5 wood
    // + 2 stone (14 weight, so a worker can actually carry it),
    // and a settlement stops at its tier's house count (hamlet 3,
    // village 7, town 13, city 20). Home grows too: a grown kid
    // living at home with no settlement of their own builds there.
    for (const s of this.allSettlements()) {
      const want = settlementHousesFor(s.kind as SettlementKind);
      const buildings = this.placedBuildings.filter((b) => b.id === 'cottage' && Math.max(Math.abs(b.x - s.x), Math.abs(b.y - s.y)) <= NPC_HOME_RADIUS).length;
      if (buildings >= want) continue;
      const isHome = s.id === 'home';
      const builder = this.kids.find((k) => !k.journey && this.kidStage(k) === 'Adult'
        && (isHome ? !k.settlement : k.settlement === s.id)
        && (k.carried.find((c) => c.id === 'wood')?.count ?? 0) >= 5
        && (k.carried.find((c) => c.id === 'stone')?.count ?? 0) >= 2);
      if (!builder) continue;
      const spot = this.findBuildingSpot(s);
      if (!spot) continue;
      const wood = builder.carried.find((c) => c.id === 'wood')!;
      const stone = builder.carried.find((c) => c.id === 'stone')!;
      wood.count -= 5;
      stone.count -= 2;
      if (wood.count === 0) builder.carried = builder.carried.filter((c) => c.id !== 'wood');
      if (stone.count === 0) builder.carried = builder.carried.filter((c) => c.id !== 'stone');
      this.placedBuildings.push({ id: 'cottage', x: spot.x, y: spot.y });
      this.showToast(`${builder.name} built a cottage in ${s.name}.`, false);
      this.renderMenuTab();
    }
    // Trade: about once a game day, a trader carries goods
    // between home and a settlement — and the trips wear a road
    // between the two places. Direction alternates.
    if (this.settlements.length > 0 && this.clock.tick - this.lastTradeTick >= TRADE_EVERY_TICKS) {
      this.startTrade();
    }
  }

  /** A free spot for a cottage near a settlement centre (the
   * whole 4x3 footprint has to fit). */
  private findBuildingSpot(s: Settlement): { x: number; y: number } | null {
    for (let r = 2; r <= NPC_HOME_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = s.x + dx, y = s.y + dy;
          if (this.canPlaceBuildingAt('cottage', x, y)) return { x, y };
        }
      }
    }
    return null;
  }

  /** Build the cottages a settlement's tier calls for: count the
   * cottages already standing near its centre and place more
   * (ring-style, via findSettlementBuildingSpot) until it has the
   * tier's number. These are real placed buildings — you can walk
   * up to them and go inside — not just a number. */
  private placeSettlementBuildings(s: Settlement): void {
    const want = settlementHousesFor(s.kind);
    const have = this.placedBuildings.filter((b) => b.id === 'cottage'
      && Math.max(Math.abs(b.x - s.x), Math.abs(b.y - s.y)) <= NPC_HOME_RADIUS).length;
    for (let i = have; i < want; i++) {
      const spot = this.findSettlementBuildingSpot(s);
      if (!spot) break;
      this.placedBuildings.push({ id: 'cottage', x: spot.x, y: spot.y });
    }
  }

  /** Can a settlement cottage stand here? The same hard blockers
   * as canPlaceBuildingAt (water, trees, boulders, saplings,
   * people, the apple, furniture, other buildings) — but ground
   * clutter (a bush, a tuft, a flower, a mushroom) does NOT stop
   * it: a town clears the ground it builds on, and the cottage
   * art draws over the clutter anyway. */
  private canPlaceSettlementBuildingAt(x: number, y: number): boolean {
    const def = buildingById('cottage');
    if (!def) return false;
    for (let dy = 0; dy < def.h; dy++) {
      for (let dx = 0; dx < def.w; dx++) {
        const tx = x + dx, ty = y + dy;
        if (World.isWater(tx, ty) || World.isTree(tx, ty) || World.isBoulder(tx, ty)) return false;
        if (World.isSapling(tx, ty)) return false;
        if (tx === this.eve.tile.x && ty === this.eve.tile.y) return false;
        if (this.kids.some((k) => tx === k.tile.x && ty === k.tile.y)) return false;
        if (tx === this.tile.x && ty === this.tile.y) return false;
        if (!this.goldenAppleTaken && tx === Game.GOLDEN_APPLE_TILE.x && ty === Game.GOLDEN_APPLE_TILE.y) return false;
        if (this.isPlacedBed(tx, ty) || this.isPlacedTable(tx, ty)) return false;
        if (this.isPlacedChest(tx, ty) || this.isPlacedWall(tx, ty)) return false;
        if (this.isBuildingTile(tx, ty)) return false;
      }
    }
    return true;
  }

  /** A free spot for a settlement cottage near a centre, ignoring
   * ground clutter (see canPlaceSettlementBuildingAt). Rings out
   * from the centre, like findBuildingSpot. The footprint must
   * never cover the centre tile itself — the centre is where
   * roads arrive and travellers stand, and a cottage on it would
   * strand every path in and out. */
  private findSettlementBuildingSpot(s: Settlement): { x: number; y: number } | null {
    for (let r = 2; r <= NPC_HOME_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = s.x + dx, y = s.y + dy;
          // The 4x3 footprint must not cover the centre.
          if (x <= s.x && s.x < x + 4 && y <= s.y && s.y < y + 3) continue;
          if (this.canPlaceSettlementBuildingAt(x, y)) return { x, y };
        }
      }
    }
    return null;
  }

  /** Lay a road between two places: the BFS path between them,
   * tile by tile, into the permanent road set. A road is a real
   * dirt track in the world — it draws in the field, on the
   * minimap and on the world map, and it never fades. Returns
   * false when no path exists (a river with no crossing, or a
   * centre blocked by a building) — the caller tries another
   * pair instead of pretending the places are joined. */
  private layRoad(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
    const path = this.findPath(a, b);
    if (!path) return false;
    for (const t of path) this.world.addRoad(t.x, t.y);
    this.world.addRoad(a.x, a.y);
    this.world.addRoad(b.x, b.y);
    return true;
  }

  /** A site for a new settlement near a parent place (30–80
   * tiles out, walkable, clear of other settlements) — the same
   * spacing the founding couples use, but measured from the
   * parent instead of from home, and farther out, so each
   * generation pushes the frontier outward instead of crowding
   * around the first towns. No pathfinding here (that would be
   * a BFS per candidate, per year) — the road-laying does the
   * one BFS for the chosen site, and a site with no path simply
   * does not split. */
  private findSettlementSiteNear(parent: { x: number; y: number }): { x: number; y: number } | null {
    for (let tries = 0; tries < 300; tries++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = SETTLEMENT_FOUND_MIN_DIST + Math.random() * 70;
      const x = Math.round(parent.x + Math.cos(angle) * dist);
      const y = Math.round(parent.y + Math.sin(angle) * dist);
      if (!this.isPathable(x, y)) continue;
      if (this.allSettlements().some((s) => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) < SETTLEMENT_MIN_SEPARATION)) continue;
      return { x, y };
    }
    return null;
  }

  /** Join every settlement to its nearest neighbour with roads
   * (Prim's minimum spanning tree, starting at home), so the
   * whole map is one connected road network — no settlement is
   * left isolated after a long skip. A pair with no path (a
   * river with no crossing) is skipped and the next nearest
   * reachable pair is tried instead; a place is only marked
   * joined when its road actually laid. */
  private connectSettlementsByRoad(): void {
    const all = this.allSettlements();
    if (all.length < 2) return;
    const connected = new Set<string>([all[0].id]);
    while (connected.size < all.length) {
      // All candidate pairs, nearest first.
      const pairs: { a: Settlement; b: Settlement; d: number }[] = [];
      for (const a of all) {
        if (!connected.has(a.id)) continue;
        for (const b of all) {
          if (connected.has(b.id)) continue;
          pairs.push({ a, b, d: Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) });
        }
      }
      pairs.sort((p, q) => p.d - q.d);
      let joined = false;
      for (const p of pairs) {
        if (this.layRoad({ x: p.a.x, y: p.a.y }, { x: p.b.x, y: p.b.y })) {
          connected.add(p.b.id);
          joined = true;
          break;
        }
      }
      if (!joined) break;
    }
  }

  /** The era-skip: jump n years into the future, abstractly.
   * 1000 years is ~526 million ticks — it cannot be simulated
   * tick by tick. Instead, every settlement grows year by year
   * (~3%/yr) toward its tier cap; a tier rise builds more
   * houses; and a populous town or city splits off a new
   * settlement (up to 12 founded places), which gets a road
   * back to its parent. The clock jumps with it, so the season
   * and the day count move forward too. Returns what changed,
   * for the Dev Tools status line. */
  private skipYears(n: number): { years: number; newSettlements: string[]; cities: number; towns: number; villages: number; hamlets: number; roads: number } {
    const home = this.ensureHomeSettlement();
    const ticksPerYear = 1440 * 365;
    this.clock.tick += n * ticksPerYear;
    this.gameMinutes += n * ticksPerYear;
    const newNames: string[] = [];
    const lastSplit = new Map<string, number>();
    for (let year = 0; year < n; year++) {
      for (const s of this.allSettlements()) {
        // Grow toward the tier cap, ~1.5% a year (at least 1).
        // Slow enough that a place founded late in a long skip is
        // still a town or a village when the skip ends — a thousand
        // years should leave a mix of tiers, not all cities.
        const cap = settlementCapFor(s.kind);
        if (s.population < cap) {
          s.population = Math.min(cap, s.population + Math.max(1, Math.floor(s.population * 0.015)));
        }
        // A tier rise builds more houses.
        const kind = settlementKindFor(s.population);
        if (kind !== s.kind) {
          s.kind = kind;
          this.placeSettlementBuildings(s);
        }
        // A populous town or city splits off a new settlement
        // (at most once every 50 years per place). Splits are
        // only attempted every 10th year — a site search every
        // year for every settlement would be a BFS storm.
        if (year % 10 === 0
          && (s.kind === 'town' || s.kind === 'city')
          && s.population >= Math.floor(cap * 0.5)
          && this.settlements.length < SETTLEMENT_ERA_MAX_COUNT
          && year - (lastSplit.get(s.id) ?? -1000) >= 50) {
          const site = this.findSettlementSiteNear({ x: s.x, y: s.y });
          if (site && this.layRoad({ x: s.x, y: s.y }, { x: site.x, y: site.y })) {
            const name = SETTLEMENT_NAMES.find((nm) => !this.settlements.some((st) => st.name === nm) && nm !== home.name) ?? `Settlement ${this.settlements.length + 1}`;
            const ns: Settlement = { id: `s${this.settlements.length + 1}-${this.clock.tick}`, name, x: site.x, y: site.y, foundedTick: this.clock.tick, population: 2, kind: 'hamlet' };
            this.settlements.push(ns);
            this.placeSettlementBuildings(ns);
            s.population = Math.max(2, s.population - 2);
            lastSplit.set(s.id, year);
            newNames.push(name);
          }
        }
      }
    }
    // Every settlement ends the skip with its tier's houses, and
    // the whole map is joined by roads.
    for (const s of this.allSettlements()) this.placeSettlementBuildings(s);
    this.connectSettlementsByRoad();
    const counts = { cities: 0, towns: 0, villages: 0, hamlets: 0 };
    for (const s of this.allSettlements()) {
      if (s.kind === 'city') counts.cities++;
      else if (s.kind === 'town') counts.towns++;
      else if (s.kind === 'village') counts.villages++;
      else counts.hamlets++;
    }
    return { years: n, newSettlements: newNames, ...counts, roads: this.world.roadKeys().length };
  }

  /** Take up to n wood for a trade from what an NPC carries and
   * from the wood stored near a place (ground piles, then
   * chests). The trader ends up carrying what was taken. Settlers
   * deliver what they gather the moment they are idle, so by the
   * time a trade is due the wood is sitting in piles at their
   * settlement — the trade moves those stored goods, not wood
   * they happen to still be holding. Returns how much was taken. */
  private takeTradeWood(npc: { carried: ItemStack[] }, centre: { x: number; y: number }, n: number): number {
    let taken = Math.min(n, npc.carried.find((c) => c.id === 'wood')?.count ?? 0);
    let need = n - taken;
    for (const g of this.groundItems) {
      if (need <= 0) break;
      if (g.id !== 'wood') continue;
      if (Math.max(Math.abs(g.x - centre.x), Math.abs(g.y - centre.y)) > NPC_HOME_RADIUS) continue;
      const take = Math.min(need, g.count);
      g.count -= take;
      need -= take;
    }
    this.groundItems = this.groundItems.filter((g) => g.count > 0);
    for (const c of this.placedChests) {
      if (need <= 0) break;
      if (Math.max(Math.abs(c.x - centre.x), Math.abs(c.y - centre.y)) > NPC_HOME_RADIUS) continue;
      const stack = c.items.find((i) => i.id === 'wood');
      if (!stack) continue;
      const take = Math.min(need, stack.count);
      stack.count -= take;
      need -= take;
      c.items = c.items.filter((i) => i.count > 0);
    }
    const fromStored = n - taken - need;
    if (fromStored > 0) this.npcAddCarried(npc, 'wood', 'Wood', fromStored);
    return taken + fromStored;
  }

  /** A walkable tile near a place to walk to — the place itself
   * when it is free, else the nearest free tile beside it. A
   * journey's destination must be somewhere the traveller can
   * actually stand: the family centre is the bed tile, and no
   * one can step onto a bed. */
  private walkableDestNear(centre: { x: number; y: number }): { x: number; y: number } {
    return this.findFreeTileNear(centre) ?? { ...centre };
  }

  /** Start one trade trip: a settler (or Eve, for the way out)
   * carries 3 wood to the other place, then walks back. Only one
   * trip runs at a time. */
  private startTrade(): void {
    // Only one trade trip at a time — but a couple still walking
    // out to found a settlement does not block a trade (they are
    // not the trader, and the trader is chosen journey-free).
    if (this.kids.some((k) => k.journey?.kind === 'trade' || k.journey?.kind === 'return')) return;
    const s = this.settlements[Math.floor(Math.random() * this.settlements.length)];
    if (!s) return;
    const home = this.familyCenter();
    if (this.lastTradeDir === 'in') {
      // A settler brings wood home.
      const trader = this.kids.find((k) => k.settlement === s.id && this.kidStage(k) === 'Adult' && !k.journey);
      if (!trader) return;
      if (this.takeTradeWood(trader, { x: s.x, y: s.y }, 3) < 3) return;
      const dest = this.walkableDestNear(home);
      const path = this.findPath(trader.tile, dest);
      if (!path || path.length < 5) return;
      trader.journey = { path, i: 0, kind: 'trade', dest: { ...dest }, destSettlement: null };
      this.lastTradeTick = this.clock.tick;
      this.lastTradeDir = 'out';
    } else {
      // Eve stays with the family — a grown kid at home carries
      // the wood out to the settlement instead.
      const trader = this.kids.find((k) => !k.settlement && this.kidStage(k) === 'Adult' && !k.journey);
      if (!trader) return;
      if (this.takeTradeWood(trader, { ...home }, 3) < 3) return;
      const dest = this.walkableDestNear({ x: s.x, y: s.y });
      const path = this.findPath(trader.tile, dest);
      if (!path || path.length < 5) return;
      trader.journey = { path, i: 0, kind: 'trade', dest: { ...dest }, destSettlement: s.id };
      this.lastTradeTick = this.clock.tick;
      this.lastTradeDir = 'in';
    }
  }

  /** A traveller arrived at the end of their journey. */
  private arriveJourney(kid: Kid): void {
    const j = kid.journey;
    kid.journey = null;
    kid.wanderTarget = null;
    if (!j) return;
    if (j.kind === 'found') {
      // Found the settlement — if the partner got here first it
      // already exists; otherwise this arrival founds it.
      let s = this.settlements.find((st) => Math.max(Math.abs(st.x - j.dest.x), Math.abs(st.y - j.dest.y)) <= 2);
      if (!s) {
        const name = SETTLEMENT_NAMES.find((n) => !this.settlements.some((st) => st.name === n)) ?? `Settlement ${this.settlements.length + 1}`;
        s = { id: `s${this.settlements.length + 1}-${this.clock.tick}`, name, x: j.dest.x, y: j.dest.y, foundedTick: this.clock.tick, population: 2, kind: 'hamlet' };
        this.settlements.push(s);
        // The first buildings: a bed and a table to live by, and
        // a cottage to live in. Each tries a few nearby spots, so
        // a flower or a bush on the first one does not stop it.
        // They start one tile out from the site centre — the
        // centre itself is where the founders arrive, and a bed
        // there would strand the second founder a tile away.
        for (let r = 1; r <= 3; r++) {
          let placed = false;
          for (let dy = -r; dy <= r && !placed; dy++) {
            for (let dx = -r; dx <= r && !placed; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
              const at = { x: j.dest.x + dx, y: j.dest.y + dy };
              if (this.canPlaceBedAt(at.x, at.y)) { this.placedBeds.push({ ...at }); placed = true; }
            }
          }
          if (placed) break;
        }
        for (let r = 1; r <= 3; r++) {
          let placed = false;
          for (let dy = -r; dy <= r && !placed; dy++) {
            for (let dx = -r; dx <= r && !placed; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
              const at = { x: j.dest.x + dx, y: j.dest.y + dy };
              if (this.canPlaceTableAt(at.x, at.y)) { this.placedTables.push({ ...at }); placed = true; }
            }
          }
          if (placed) break;
        }
        const spot = this.findBuildingSpot(s);
        if (spot) this.placedBuildings.push({ id: 'cottage', x: spot.x, y: spot.y });
        this.npcs.push({
          id: `founded-${s.id}`, name: s.name, title: 'Settlement founded',
          detail: `${kid.name} founded ${s.name}, a new home ${Math.max(Math.abs(s.x - this.familyCenter().x), Math.abs(s.y - this.familyCenter().y))} tiles from Hollowvale.`,
          favor: 5, met: true,
        });
      }
      kid.settlement = s.id;
      // The partner belongs here too, whether they have arrived
      // yet or are still on the road.
      if (kid.partner) {
        const partner = this.kidByName(kid.partner);
        if (partner) partner.settlement = s.id;
      }
      this.renderMenuTab();
      return;
    }
    if (j.kind === 'trade') {
      // Deliver the wood: into a chest near the destination, or
      // set it down on the ground there. Then walk back home.
      const destHome = j.destSettlement
        ? this.settlements.find((st) => st.id === j.destSettlement)
        : null;
      const centre = destHome ? { x: destHome.x, y: destHome.y } : { ...this.familyCenter() };
      const woodIdx = kid.carried.findIndex((c) => c.id === 'wood');
      if (woodIdx >= 0) {
        const stack = kid.carried[woodIdx];
        const give = Math.min(3, stack.count);
        stack.count -= give;
        if (stack.count === 0) kid.carried.splice(woodIdx, 1);
        const chest = this.placedChests
          .filter((c) => Math.max(Math.abs(c.x - centre.x), Math.abs(c.y - centre.y)) <= NPC_HOME_RADIUS)
          .sort((a, b) => (Math.abs(a.x - centre.x) + Math.abs(a.y - centre.y)) - (Math.abs(b.x - centre.x) + Math.abs(b.y - centre.y)))[0];
        if (chest) {
          const inChest = chest.items.find((i) => i.id === 'wood');
          if (inChest) inChest.count += give;
          else chest.items.push({ id: 'wood', name: 'Wood', count: give });
        } else {
          this.groundItems.push({ id: 'wood', name: 'Wood', count: give, x: centre.x, y: centre.y });
        }
      }
      // Walk back: home is the family centre for a settler, or
      // their own settlement for a home trader — to a walkable
      // tile beside it, never onto the bed itself.
      const back = kid.settlement
        ? this.settlements.find((st) => st.id === kid.settlement)
        : null;
      const backCentre = back ? { x: back.x, y: back.y } : { ...this.familyCenter() };
      const backTo = this.walkableDestNear(backCentre);
      const path = this.findPath(kid.tile, backTo);
      if (path && path.length > 0) {
        kid.journey = { path, i: 0, kind: 'return', dest: { ...backTo } };
      }
      return;
    }
    // 'return': back where they belong. Nothing more to do.
  }

  /** Talk to one of your children (within 2 tiles): opens their
   * dialogue. The panel that opens is that child's — their needs,
   * growth and work buttons all act on them. Returns false if the
   * child is out of reach. */
  private talkToKid(kid: Kid): boolean {
    if (Math.max(Math.abs(kid.tile.x - this.tile.x), Math.abs(kid.tile.y - this.tile.y)) > 2) return false;
    this.activeKid = kid;
    const stage = this.kidStage(kid) ?? 'Child';
    const baby = this.isBaby(kid);
    // A baby (first game day) does not talk yet — it babbles.
    const babyLines = [
      'Goo goo gaa gaa!',
      'Bababa… *giggles*',
      'Mama! Dada! *babbles*',
      'Gaga! *waves tiny hands*',
      'Babababa… goo!',
    ];
    const lines: Record<string, string[]> = {
      Child: [
        `Hi! I'm ${kid.name}. Mom says you're my dad!`,
        `I like the grass. It's soft. Can we play?`,
        `Mom says I grow up fast. I want to be big like you!`,
      ],
      Teen: [
        `I'm getting bigger, Dad. Soon I'll be as tall as you.`,
        `Mom taught me to walk the valley. I know all the paths now.`,
        `When I'm grown up, I'll chop trees just like you.`,
      ],
      Adult: [
        `I'm all grown up now. Thanks for raising me, Dad.`,
        `The valley is ours. I'll help you build it up.`,
        `Mom's proud of us. So am I.`,
      ],
    };
    const line = baby
      ? babyLines[Math.floor(Math.random() * babyLines.length)]
      : lines[stage][Math.floor(Math.random() * lines[stage].length)];
    setText('kid-name', `${kid.name} · ${baby ? 'Baby' : stage}`);
    setText('kid-greeting', line);
    // The berry option: only when you carry a berry. Giving it
    // feeds them (+15 hunger).
    const berryBtn = document.getElementById('kid-berry') as HTMLButtonElement | null;
    if (berryBtn) berryBtn.hidden = !this.hasBerry();
    // Their needs (hunger / thirst / energy) as bars, refreshed now.
    this.syncNpcNeeds();
    // Their work assignment, growth, and the work buttons.
    this.syncWorkButtons();
    this.showOverlayPanel('kid');
    return true;
  }

  /** Can an NPC step onto this tile? Not water, a tree, a boulder
   * or a placed bed, and never onto you or the other NPC. */
  /** Is this a tile an NPC can stand on? Water, trees, boulders,
   * furniture and buildings block, and so does another person —
   * but never the NPC itself. (A kid standing on the tree's side
   * tile must still count as standing on it, or the side tile
   * flips away the moment they arrive and they can never chop.) */
  private isWalkableForNpc(x: number, y: number, self: 'eve' | 'kid', npc?: { tile: Vec }): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isPlacedWell(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (self === 'eve') {
      if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    } else {
      if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
      // A child never steps onto another child's tile.
      if (this.kids.some((k) => k !== npc && x === k.tile.x && y === k.tile.y)) return false;
    }
    return true;
  }

  /** The family's home: where the first bed is, or the spawn if
   * no bed is placed yet. Eve and the children live around it —
   * they wander here, work near here, and come back here. */
  private familyCenter(): { x: number; y: number } {
    return this.placedBeds.length > 0 ? { ...this.placedBeds[0] } : { ...SPAWN };
  }

  /** Is this tile near the family's home (within
   * NPC_HOME_RADIUS)? Resources and jobs further out are not
   * taken — the family stays close. */
  private nearHome(x: number, y: number): boolean {
    const c = this.familyCenter();
    return Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) <= NPC_HOME_RADIUS;
  }

  /** How far from home an NPC will go for work. When the family
   * has kids, they stay closer — within the wander radius — so
   * Mom never wanders far from the children. Without kids, the
   * full home radius. */
  private nearHomeForWork(x: number, y: number): boolean {
    const c = this.familyCenter();
    const r = this.kids.length > 0 ? WANDER_RADIUS : NPC_HOME_RADIUS;
    return Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) <= r;
  }

  /** A kid's mother, as an NPC: Eve for your children with her,
   * or the grown daughter who is the mother of a grandchild.
   * Null when the mother cannot be found (she left, or the save
   * predates mothers). */
  private motherOf(kid: Kid): { tile: Vec } | null {
    if (!kid.mother) return null;
    if (kid.mother === 'Eve') return this.eve;
    return this.kidByName(kid.mother) ?? null;
  }

  /** Who is allowed to work: Eve always, and a grown kid (an
   * Adult). Young kids do not work — they wander around their
   * mother instead. */
  private npcCanWork(npc: object, self: 'eve' | 'kid'): boolean {
    if (self === 'eve') return true;
    return this.kidStage(npc as Kid) === 'Adult';
  }

  /** Where an NPC lives: a settler's own settlement centre, or
   * the family's home (first bed, or spawn) for everyone else. */
  private homeCenterFor(npc: object, self: 'eve' | 'kid'): { x: number; y: number } {
    if (self === 'kid') {
      const kid = npc as Kid;
      if (kid.settlement) {
        const s = this.settlements.find((st) => st.id === kid.settlement);
        if (s) return { x: s.x, y: s.y };
      }
    }
    return this.familyCenter();
  }

  /** How far from their own home an NPC will go for work — the
   * same radius as nearHomeForWork, but around their own
   * settlement when they live in one. */
  private nearHomeForWorkFor(npc: object, self: 'eve' | 'kid', x: number, y: number): boolean {
    const c = this.homeCenterFor(npc, self);
    const r = this.kids.length > 0 ? WANDER_RADIUS : NPC_HOME_RADIUS;
    return Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) <= r;
  }

  /** A random tile for an NPC to wander to. Eve wanders around
   * the family home; a kid wanders around their mother (or their
   * settlement centre, when they live in one) — close by, so the
   * young ones are never far from Mom. Falls back to the home
   * itself. */
  private pickWanderTarget(npc?: object, self: 'eve' | 'kid' = 'eve'): { x: number; y: number } {
    let c = this.familyCenter();
    let r = WANDER_RADIUS;
    if (self === 'kid' && npc) {
      const kid = npc as Kid;
      if (kid.settlement) {
        const s = this.settlements.find((st) => st.id === kid.settlement);
        if (s) { c = { x: s.x, y: s.y }; r = 5; }
      } else {
        const mom = this.motherOf(kid);
        if (mom) { c = { ...mom.tile }; r = 5; }
      }
    }
    for (let tries = 0; tries < 12; tries++) {
      const x = c.x + Math.floor(Math.random() * (r * 2 + 1)) - r;
      const y = c.y + Math.floor(Math.random() * (r * 2 + 1)) - r;
      if (Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) <= r) return { x, y };
    }
    return { ...c };
  }

  /** The nearest water tile to (x, y) within NPC_SEEK_RADIUS, or
   * null if there is none nearby. */
  private findNearestWater(x: number, y: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestDist = Infinity;
    for (let dy = -NPC_SEEK_RADIUS; dy <= NPC_SEEK_RADIUS; dy++) {
      for (let dx = -NPC_SEEK_RADIUS; dx <= NPC_SEEK_RADIUS; dx++) {
        const tx = x + dx, ty = y + dy;
        if (!World.isWater(tx, ty)) continue;
        const d = Math.abs(dx) + Math.abs(dy);
        if (d < bestDist) { bestDist = d; best = { x: tx, y: ty }; }
      }
    }
    return best;
  }

  /** The nearest bush to (x, y) within NPC_SEEK_RADIUS, or null if
   * there is none nearby. */
  private findNearestBush(x: number, y: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestDist = Infinity;
    for (let dy = -NPC_SEEK_RADIUS; dy <= NPC_SEEK_RADIUS; dy++) {
      for (let dx = -NPC_SEEK_RADIUS; dx <= NPC_SEEK_RADIUS; dx++) {
        const tx = x + dx, ty = y + dy;
        if (!World.isBush(tx, ty)) continue;
        const d = Math.abs(dx) + Math.abs(dy);
        if (d < bestDist) { bestDist = d; best = { x: tx, y: ty }; }
      }
    }
    return best;
  }

  /** A walkable tile next to a tree (an NPC cannot stand on a tree,
   * so it chops from beside it). */
  private treeSideTile(tree: { x: number; y: number }, self: 'eve' | 'kid', npc?: { tile: Vec }): { x: number; y: number } | null {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = tree.x + dx, y = tree.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { x, y };
    }
    return null;
  }

  /** The nearest resource of a kind to (x, y) that also lies
   * within `radius` of `home`. Work only takes resources near
   * home — and the nearest tree overall is often outside that
   * circle, so picking it first and then rejecting it leaves a
   * worker with no job at all. Filtering during the search takes
   * the next-nearest tree inside the circle instead. */
  private findNearestNearHome(x: number, y: number, home: { x: number; y: number }, radius: number, isRes: (tx: number, ty: number) => boolean): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestDist = Infinity;
    for (let dy = -NPC_SEEK_RADIUS; dy <= NPC_SEEK_RADIUS; dy++) {
      for (let dx = -NPC_SEEK_RADIUS; dx <= NPC_SEEK_RADIUS; dx++) {
        const tx = x + dx, ty = y + dy;
        if (Math.max(Math.abs(tx - home.x), Math.abs(ty - home.y)) > radius) continue;
        if (!isRes(tx, ty)) continue;
        const d = Math.abs(dx) + Math.abs(dy);
        if (d < bestDist) { bestDist = d; best = { x: tx, y: ty }; }
      }
    }
    return best;
  }

  /** Is this tile near this NPC's own home (within
   * NPC_HOME_RADIUS of their settlement centre)? Farm patches
   * and deliveries are judged against where they live, not
   * against the family's first bed. */
  private nearHomeFor(npc: object, self: 'eve' | 'kid', x: number, y: number): boolean {
    const c = this.homeCenterFor(npc, self);
    return Math.max(Math.abs(x - c.x), Math.abs(y - c.y)) <= NPC_HOME_RADIUS;
  }

  /** A walkable tile next to a water tile (an NPC cannot stand on
   * water, so it drinks from beside it). */
  private waterSideTile(water: { x: number; y: number }, self: 'eve' | 'kid', npc?: { tile: Vec }): { x: number; y: number } | null {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = water.x + dx, y = water.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { x, y };
    }
    return null;
  }

  /** One tick of wandering for Eve or your child: pick a spot in
   * the starting area, stroll to it one tile per tick (walk pace),
   * linger 2–8 ticks at each stop, then pick another. They turn to
   * face where they walk, and they glide like you do (the v34 fix:
   * the glide anchors at the last rendered position). They never
   * walk away while you are talking to them. When they do NOT step
   * this tick, the render anchor is pinned to their tile — without
   * that, drawEve keeps interpolating prevTile -> tile every tick
   * and they flash back to the tile they came from, over and over
   * (the same pin your own walk has in onTick).
   *
   * They also have needs, like you: hunger and thirst drain over
   * time, energy drains as they walk and restores as they rest.
   * When thirsty they walk to water and drink; when hungry they
   * walk to a bush and eat a berry; when tired they stop and rest
   * until their energy recovers. Thirst comes first, then hunger,
   * then rest — and an exhausted NPC (energy 0) rests no matter
   * what. */
  private wanderNpc(npc: { tile: Vec; prevTile: Vec; lastRenderTile: Vec; facing: Vec; wanderTarget: Vec | null; wanderPauseUntil: number; hunger: number; thirst: number; energy: number; seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null; walkFrame?: number; work: 'wood' | 'berries' | 'stone' | null; workTarget: Vec | null; autoWork?: 'wood' | 'berries' | 'stone' | null; carried: ItemStack[]; tool?: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null; thoughtText?: string; thoughtUntil?: number }, self: 'eve' | 'kid'): void {
    // Hunger and thirst drain on the same cadence as yours.
    if (this.clock.tick % 60 === 0) npc.hunger = Math.max(0, npc.hunger - 1);
    if (this.clock.tick % 10 === 0) npc.thirst = Math.max(0, npc.thirst - 1);
    // Do not walk away mid-conversation. (The overlay's hidden flag
    // is the real indicator a panel is showing: hideOverlayPanel
    // hides the overlay but leaves each panel's own hidden flag as
    // it was, so a panel flag alone reads stale.)
    const overlay = document.getElementById('overlay');
    const panel = document.getElementById(self === 'eve' ? 'eve-panel' : 'kid-panel');
    if (overlay && panel && !overlay.hidden && !panel.hidden) { this.pinNpc(npc); this.restNpc(npc); return; }
    // Fleeing a wolf, slime or bat outranks everything (even
    // resting) — survival first. Children flee like everyone
    // else.
    if (this.npcFleeAnimal(npc)) return;
    // Hunting: a hungry NPC (Eve or a grown kid — children do not
    // hunt) goes after a chicken or frog nearby for food. It
    // outranks resting and wandering, but never a crying baby
    // (feeding the baby comes first, checked below).
    if (this.cryingBabiesFor(npc, self).length === 0) {
      if (self === 'eve') {
        if (this.npcHuntAnimal(npc as { tile: Vec; prevTile: Vec; facing: Vec; hunger: number; energy: number; carried: ItemStack[] }, 'eve')) return;
      } else {
        const ki = this.kids.indexOf(npc as Kid);
        const canHunt = ki >= 0 && this.kidStage(npc as Kid) === 'Adult';
        if (canHunt && this.npcHuntAnimal(npc as { tile: Vec; prevTile: Vec; facing: Vec; hunger: number; energy: number; carried: ItemStack[] }, 'kid', ki)) return;
      }
    }
    // Resting: stand still and recover energy fast. An exhausted
    // NPC rests until it reaches NPC_REST_UNTIL; a tired one rests
    // until then too. Standing still also recovers a little energy
    // on any non-step tick (see the pin below).
    if (npc.seekKind === 'rest') {
      npc.energy = Math.min(100, npc.energy + 2);
      if (npc.energy >= NPC_REST_UNTIL) npc.seekKind = null;
      this.pinNpc(npc);
      return;
    }
    // Exhausted (energy 0): rest now, whatever else is going on.
    if (npc.energy <= 0) {
      npc.seekKind = 'rest';
      npc.wanderTarget = null;
      this.pinNpc(npc);
      return;
    }
    // A baby starving: hunger at 0. Count the ticks. At
    // BABY_STARVE_TICKS the baby dies — but the mother has had
    // 35 game hours since the first cry, so this only happens
    // when she truly could not get there.
    const kidSelf = self === 'kid' ? (npc as Kid) : null;
    const isBaby = kidSelf !== null && this.kidStage(kidSelf) === 'Child';
    if (isBaby && kidSelf) {
      if (npc.hunger <= 0) {
        kidSelf.starveTicks = (kidSelf.starveTicks ?? 0) + 1;
        if (kidSelf.starveTicks >= BABY_STARVE_TICKS) { this.killBaby(kidSelf); return; }
      } else {
        kidSelf.starveTicks = 0;
      }
    }
    // A crying baby comes first. If one of this NPC's babies is
    // crying (Child stage, hunger below BABY_CRY_HUNGER), the
    // mother drops everything — thirst, hunger, work, wandering —
    // and goes to feed them. Beside the baby she feeds them
    // (hunger back to full, the cry stops). This outranks every
    // need below, so a mother never lets her baby cry while she
    // is off chopping wood.
    {
      const babies = this.cryingBabiesFor(npc, self);
      if (babies.length > 0) {
        // The hungriest baby first.
        babies.sort((a, b) => a.hunger - b.hunger);
        const baby = babies[0];
        if (Math.max(Math.abs(npc.tile.x - baby.tile.x), Math.abs(npc.tile.y - baby.tile.y)) <= 1) {
          baby.hunger = 100;
          baby.starveTicks = 0;
          npc.seekKind = null;
          npc.wanderTarget = null;
          this.pinNpc(npc);
          this.restNpc(npc);
          return;
        }
        npc.seekKind = 'baby';
        npc.wanderTarget = { ...baby.tile };
        npc.wanderPauseUntil = 0;
        // Fall through to the step logic, which walks them to the baby.
      } else if (npc.seekKind === 'baby') {
        // No crying baby any more (fed by now, or grown) — stop going.
        npc.seekKind = null;
        npc.wanderTarget = null;
      }
    }
    // Night sleep: Eve and the kids sleep at night (20:00-05:00).
    // A bed is where they sleep — they walk to the nearest one and
    // sleep beside it. With no bed, or no free tile beside one,
    // they sleep right where they stand: they stop moving and show
    // Zzz... until morning. This outranks work and wandering, but
    // not fleeing a wolf or feeding a crying baby (both checked
    // above). While asleep their energy comes back.
    const sleeper = npc as Kid & { sleeping?: boolean };
    if (this.isNight) {
      if (sleeper.sleeping) {
        npc.energy = Math.min(100, npc.energy + 2);
        npc.thoughtText = 'Zzz...';
        npc.thoughtUntil = performance.now() + 1000;
        npc.seekKind = null;
        npc.wanderTarget = null;
        this.pinNpc(npc);
        return;
      }
      const bed = this.nearestBed(npc.tile.x, npc.tile.y);
      const bedSide = bed ? this.bedSideTile(bed, self, npc) : null;
      if (bedSide && (npc.tile.x !== bedSide.x || npc.tile.y !== bedSide.y)) {
        // Walk to the bedside. Fall through to the step logic,
        // which walks them toward wanderTarget; arriving there
        // puts them to sleep (see the at-target check below).
        npc.seekKind = 'sleep';
        npc.wanderTarget = { ...bedSide };
        npc.wanderPauseUntil = 0;
      } else {
        // No bed, or already beside one: sleep here.
        sleeper.sleeping = true;
        npc.energy = Math.min(100, npc.energy + 2);
        npc.thoughtText = 'Zzz...';
        npc.thoughtUntil = performance.now() + 1000;
        npc.seekKind = null;
        npc.wanderTarget = null;
        this.pinNpc(npc);
        return;
      }
    } else if (sleeper.sleeping || npc.seekKind === 'sleep') {
      // Morning: wake up and carry on.
      sleeper.sleeping = false;
      if (npc.seekKind === 'sleep') npc.seekKind = null;
      npc.thoughtText = '';
      npc.thoughtUntil = 0;
      npc.wanderTarget = null;
    }
    // Young kids do not work: if one somehow still has a job (an
    // old save, from before the rule), drop it — they wander
    // around Mom instead.
    if (self === 'kid' && !this.npcCanWork(npc, self) && npc.work) {
      npc.work = null;
      npc.workTarget = null;
    }
    // A long journey (founding a settlement, or carrying goods to
    // trade): one tile along the path per tick, wearing a dirt
    // road behind them. This outranks thirst, hunger and work —
    // a traveller is going somewhere — but a crying baby still
    // outranks it (the baby block above set seekKind, and the
    // step logic below walks to the baby instead).
    if (self === 'kid' && (npc as Kid).journey && npc.seekKind !== 'baby') {
      const kid = npc as Kid;
      const j = kid.journey!;
      const next = j.path[j.i];
      if (!next) {
        this.arriveJourney(kid);
        return;
      }
      if (npc.tile.x === next.x && npc.tile.y === next.y) {
        j.i += 1;
        if (j.i >= j.path.length) { this.arriveJourney(kid); return; }
        this.pinNpc(npc);
        this.restNpc(npc);
        return;
      }
      if (this.isWalkableForNpc(next.x, next.y, self, npc)
        && Math.max(Math.abs(next.x - npc.tile.x), Math.abs(next.y - npc.tile.y)) <= 1) {
        npc.prevTile = { ...npc.lastRenderTile };
        npc.facing = { x: Math.sign(next.x - npc.tile.x), y: Math.sign(next.y - npc.tile.y) };
        npc.tile = { x: next.x, y: next.y };
        if (npc.walkFrame !== undefined) npc.walkFrame = (npc.walkFrame + 1) % 6;
        // Foot traffic: the road between settlements is worn by
        // the travellers who walk it.
        this.world.addWear(next.x, next.y);
        npc.energy = Math.max(0, npc.energy - 1);
        j.i += 1;
        if (j.i >= j.path.length) this.arriveJourney(kid);
        return;
      }
      // The path is blocked (a tree grew, a building went up) —
      // find a new way there, or give up the journey.
      const p = this.findPath(npc.tile, j.dest);
      if (p && p.length > 0) {
        j.path = p;
        j.i = 0;
      } else {
        kid.journey = null;
      }
      this.pinNpc(npc);
      this.restNpc(npc);
      return;
    }
    // Thirsty: drink from a full bottle if you have one; otherwise
    // go to water and drink. A well is closer and easier than a
    // river, so it wins when one is placed. (Thirst first — you can
    // go longer without food than without water.) A mother going
    // to feed her crying baby does not stop for a drink — the baby
    // comes first.
    if (npc.thirst < NPC_NEED_LOW && npc.seekKind !== 'water' && npc.seekKind !== 'well' && npc.seekKind !== 'baby' && npc.seekKind !== 'sleep') {
      if ((npc as { bottle?: 'empty' | 'full' | null }).bottle === 'full') {
        npc.thirst = Math.min(100, npc.thirst + 20);
        (npc as { bottle?: 'empty' | 'full' | null }).bottle = 'empty';
      } else {
        const well = this.nearestWell(npc.tile.x, npc.tile.y);
        const wellSide = well ? this.wellSideTile(well, self, npc) : null;
        if (wellSide) {
          npc.seekKind = 'well';
          npc.wanderTarget = wellSide;
          npc.wanderPauseUntil = 0;
        } else {
          const water = this.findNearestWater(npc.tile.x, npc.tile.y);
          const side = water ? this.waterSideTile(water, self, npc) : null;
          if (side) {
            npc.seekKind = 'water';
            npc.wanderTarget = side;
            npc.wanderPauseUntil = 0;
          }
        }
      }
    }
    // Hungry: eat what you are carrying first — the best food you
    // have (soup 30, bread 25, berry 15, mushroom 10), real food,
    // never from thin air; otherwise go to the nearest mushroom or
    // bush, whichever is closer, and eat there.
    if (npc.hunger < NPC_NEED_LOW && npc.seekKind !== 'bush' && npc.seekKind !== 'mushroom' && npc.seekKind !== 'water' && npc.seekKind !== 'well' && npc.seekKind !== 'baby' && npc.seekKind !== 'sleep') {
      const food = npc.carried
        .filter((s) => s.id === 'mushroomSoup' || s.id === 'bread' || s.id === 'berry' || s.id === 'mushroom')
        .sort((a, b) => (Game.itemHunger(b.id) ?? 0) - (Game.itemHunger(a.id) ?? 0))[0];
      if (food) {
        const gain = Game.itemHunger(food.id) ?? 0;
        npc.hunger = Math.min(100, npc.hunger + gain);
        food.count -= 1;
        if (food.count === 0) npc.carried = npc.carried.filter((s) => s.id !== food.id);
        // Finishing a soup gives the bowl back, like yours does.
        if (food.id === 'mushroomSoup') this.npcAddCarried(npc, 'woodBowl', 'Wooden Bowl', 1);
      } else if (!isBaby) {
        // A baby does not go looking for food — it cries, and its
        // mother comes to feed it (see the crying-baby check
        // above). Only a grown NPC walks to a mushroom or a bush.
        const mushroom = this.findNearestMushroom(npc.tile.x, npc.tile.y);
        const bush = this.findNearestBush(npc.tile.x, npc.tile.y);
        const md = mushroom ? Math.max(Math.abs(mushroom.x - npc.tile.x), Math.abs(mushroom.y - npc.tile.y)) : Infinity;
        const bd = bush ? Math.max(Math.abs(bush.x - npc.tile.x), Math.abs(bush.y - npc.tile.y)) : Infinity;
        if (mushroom && md <= bd) {
          npc.seekKind = 'mushroom';
          npc.wanderTarget = { ...mushroom };
          npc.wanderPauseUntil = 0;
        } else if (bush) {
          npc.seekKind = 'bush';
          npc.wanderTarget = { ...bush };
          npc.wanderPauseUntil = 0;
        }
      }
    }
    // Tired: stop and rest (unless already going for food/water, or
    // going to feed a crying baby — the baby comes first).
    if (npc.energy < NPC_REST_LOW && npc.seekKind !== 'water' && npc.seekKind !== 'well' && npc.seekKind !== 'bush' && npc.seekKind !== 'mushroom' && npc.seekKind !== 'baby' && npc.seekKind !== 'sleep') {
      npc.seekKind = 'rest';
      npc.wanderTarget = null;
      this.pinNpc(npc);
      return;
    }
    // Carrying too much: walk SLOW (one tile every two ticks)
    // until you store some of it, just like the player when
    // overencumbered.
    if (this.npcCarriedWeight(npc) >= NPC_MAX_CARRY && this.clock.tick % 2 === 0 && npc.seekKind !== 'baby') {
      this.pinNpc(npc);
      this.restNpc(npc);
      return;
    }
    // Making a tool: a grown NPC with no tool who has gathered 5
    // wood makes a wood axe out of it (4 wood for the axe, 1 wood
    // cut into 2 sticks) and holds it — then they chop twice as
    // fast. Young kids never make tools — they do not work.
    // This runs before storing, so the wood goes to the axe
    // instead of into a chest.
    if (this.npcCanWork(npc, self)) this.npcMaybeMakeTool(npc);
    // A water bottle: an NPC with 2 spare wood makes one, so they
    // can carry water and drink without walking to the river.
    // Only on an explicit work assignment — an idle or
    // auto-gathering NPC delivers whatever they carry, and that
    // wood is for the chest or the player, not for a bottle.
    if (npc.work) this.npcMaybeMakeBottle(npc as { carried: ItemStack[]; bottle?: 'empty' | 'full' | null });
    // Baking bread: an NPC carrying 3 wheat who is standing near a
    // crafting table bakes a loaf (it goes into what they carry,
    // like everything else they make).
    {
      const wheat = npc.carried.find((s) => s.id === 'wheat');
      if (wheat && wheat.count >= 3 && this.nearCraftingTableAt(npc.tile.x, npc.tile.y)) {
        wheat.count -= 3;
        if (wheat.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'wheat');
        this.npcAddCarried(npc, 'bread', 'Bread', 1);
      }
    }
    // Making mushroom soup: an NPC carrying a mushroom and a wooden
    // bowl who is standing near a crafting table cooks a bowl of
    // soup (30 hunger — better than eating the mushroom raw). If
    // they have a mushroom and spare wood but no bowl, they carve
    // a bowl first, so they can cook with it.
    {
      const mush = npc.carried.find((s) => s.id === 'mushroom');
      const bowl = npc.carried.find((s) => s.id === 'woodBowl');
      const wood = npc.carried.find((s) => s.id === 'wood');
      if (mush && !bowl && wood && wood.count >= 1) {
        wood.count -= 1;
        if (wood.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'wood');
        this.npcAddCarried(npc, 'woodBowl', 'Wooden Bowl', 1);
      }
      const bowlNow = npc.carried.find((s) => s.id === 'woodBowl');
      if (mush && bowlNow && this.nearCraftingTableAt(npc.tile.x, npc.tile.y)) {
        mush.count -= 1;
        if (mush.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'mushroom');
        bowlNow.count -= 1;
        if (bowlNow.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'woodBowl');
        this.npcAddCarried(npc, 'mushroomSoup', 'Mushroom Soup', 1);
      }
    }
    // Farming on their own: an idle NPC (no assignment, no pressing
    // need, and no farm job already) who knows the work tends the
    // wheat — harvest what is ripe, plant seeds on an empty patch,
    // or till a fresh patch near home when they have a hoe (or can
    // make one from what they carry). They stay near their own
    // home, like everything else. Young kids never farm — they
    // stay near Mom.
    if (!npc.work && !npc.autoWork && !npc.seekKind && !(npc as { farmJob?: 'harvest' | 'plant' | 'till' }).farmJob && this.npcCanWork(npc, self)) {
      const ripe = this.findNearestDirtPatch(npc.tile.x, npc.tile.y, true);
      if (ripe && this.nearHomeFor(npc, self, ripe.x, ripe.y)) {
        if (npc.tool !== 'scythe' && !this.npcCraftTool(npc, 'scythe')) {
          // No scythe and no materials to make one — leave it.
        } else {
          npc.wanderTarget = { x: ripe.x, y: ripe.y };
          npc.wanderPauseUntil = 0;
          npc.workTarget = { x: ripe.x, y: ripe.y };
          npc.autoWork = null;
          (npc as { farmJob?: 'harvest' | 'plant' | 'till' }).farmJob = 'harvest';
        }
      } else {
        const seeds = npc.carried.find((s) => s.id === 'wheatSeed');
        const empty = this.findNearestDirtPatch(npc.tile.x, npc.tile.y, false);
        if (seeds && seeds.count > 0 && empty && this.nearHomeFor(npc, self, empty.x, empty.y)) {
          npc.wanderTarget = { x: empty.x, y: empty.y };
          npc.wanderPauseUntil = 0;
          npc.workTarget = { x: empty.x, y: empty.y };
          (npc as { farmJob?: 'harvest' | 'plant' | 'till' }).farmJob = 'plant';
        } else if (seeds && seeds.count > 0) {
          // No empty patch: till a fresh one near home, if they
          // have a hoe or can make one.
          const home = this.homeCenterFor(npc, self);
          const spot = this.findTillSpot(home.x, home.y, self, npc);
          if (spot && (npc.tool === 'stoneHoe' || this.npcCraftTool(npc, 'stoneHoe'))) {
            npc.wanderTarget = { x: spot.x, y: spot.y };
            npc.wanderPauseUntil = 0;
            npc.workTarget = { x: spot.x, y: spot.y };
            (npc as { farmJob?: 'harvest' | 'plant' | 'till' }).farmJob = 'till';
          }
        }
      }
    }
    // Delivering: when what they carry gets near the weight limit,
    // they take it where it belongs — and they do the same when
    // their work ends and they are carrying anything — so they
    // never get stuck full mid-task. In order: a chest if there is
    // one, then to you (they walk up beside you and hand it over),
    // then — if they cannot reach either — onto the ground near
    // home, where you will find it when you come back. What they
    // carry stays in their own inventory until one of those
    // happens; it never jumps into your bag on its own. While they
    // are delivering, work waits — the delivery target wins over
    // the next work spot.
    let delivering = false;
    const carrying = this.npcCarriedWeight(npc);
    // A mother going to feed her crying baby does not detour to
    // deliver what she carries — the baby comes first.
    if (npc.seekKind !== 'baby' && npc.seekKind !== 'sleep' && carrying > 0 && (carrying >= NPC_DEPOSIT_AT || (!npc.work && !npc.autoWork))) {
      if (this.nearHomeFor(npc, self, this.tile.x, this.tile.y)) {
        // You are near home — they bring it to YOU, not a chest.
        // They walk to a spot beside you and hand it over.
        const playerSpot = this.npcPlayerSpot(npc, self);
        if (playerSpot) {
          if (Math.max(Math.abs(npc.tile.x - this.tile.x), Math.abs(npc.tile.y - this.tile.y)) <= 1) {
            this.npcHandToPlayer(npc);
            npc.wanderTarget = null;
            this.pinNpc(npc);
            this.restNpc(npc);
            return;
          }
          npc.wanderTarget = { ...playerSpot };
          delivering = true;
        } else {
          this.npcDropGround(npc, self);
          npc.wanderTarget = null;
          this.pinNpc(npc);
          this.restNpc(npc);
          return;
        }
      } else {
        // You are away from home — store it in the nearest chest,
        // or set it down on the ground near home for when you
        // come back.
        const chestSpot = this.placedChests.length > 0 ? this.npcChestSpot(npc, self) : null;
        if (chestSpot) {
          if (npc.tile.x === chestSpot.spot.x && npc.tile.y === chestSpot.spot.y) {
            this.npcDepositInto(npc, chestSpot.chest);
            npc.wanderTarget = null;
            this.pinNpc(npc);
            this.restNpc(npc);
            return;
          }
          npc.wanderTarget = { ...chestSpot.spot };
          delivering = true;
        } else {
          this.npcDropGround(npc, self);
          npc.wanderTarget = null;
          this.pinNpc(npc);
          this.restNpc(npc);
          return;
        }
      }
    }
    // Farming: if they are on a farm job (harvest, plant, till or
    // cut) and have arrived at the patch, do the job. The wheat
    // goes into what they carry; a tilled patch gets a seed planted
    // on it right away when they have one; cutting grass gives
    // grass seeds and wheat seeds.
    const farmJob = (npc as { farmJob?: 'harvest' | 'plant' | 'till' | 'cut' }).farmJob;
    if (farmJob && !npc.seekKind && !delivering && npc.workTarget) {
      if (npc.tile.x === npc.workTarget.x && npc.tile.y === npc.workTarget.y) {
        if (farmJob === 'harvest') {
          const patch = this.dirtPatchAt(npc.workTarget.x, npc.workTarget.y);
          if (patch && this.wheatStageAt(patch) === 2) {
            patch.crop = null;
            this.npcGather(npc, 'wheat', 'Wheat', 2);
          }
        } else if (farmJob === 'plant') {
          const patch = this.dirtPatchAt(npc.workTarget.x, npc.workTarget.y);
          const seeds = npc.carried.find((s) => s.id === 'wheatSeed');
          if (patch && !patch.crop && seeds && seeds.count > 0) {
            seeds.count -= 1;
            if (seeds.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'wheatSeed');
            patch.crop = { plantedTick: this.clock.tick };
          }
        } else if (farmJob === 'cut') {
          if (World.cutTuft(npc.workTarget.x, npc.workTarget.y)) {
            this.npcGather(npc, 'grassSeed', 'Grass Seed', 1);
            this.npcGather(npc, 'wheatSeed', 'Wheat Seed', 1);
          }
        } else {
          if (this.tillAt(npc.workTarget.x, npc.workTarget.y)) {
            const seeds = npc.carried.find((s) => s.id === 'wheatSeed');
            const patch = this.dirtPatchAt(npc.workTarget.x, npc.workTarget.y);
            if (patch && seeds && seeds.count > 0) {
              seeds.count -= 1;
              if (seeds.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'wheatSeed');
              patch.crop = { plantedTick: this.clock.tick };
            }
          }
        }
        (npc as { farmJob?: 'harvest' | 'plant' | 'till' | 'cut' }).farmJob = undefined;
        npc.workTarget = null;
        npc.wanderTarget = null;
        npc.energy = Math.max(0, npc.energy - 2);
        npc.hunger = Math.max(0, npc.hunger - 1);
        this.pinNpc(npc);
        this.restNpc(npc);
        return;
      }
      // Not there yet: fall through to the step logic, which walks
      // them toward wanderTarget (the patch).
    }
    // Work: if they have an assigned job — or a job they chose
    // themselves — and no pressing need, go to the nearest
    // resource and work it. What they gather goes into what they
    // carry (and then into a chest, or to you if there is no
    // chest). Needs (above) still win — a thirsty or hungry
    // worker eats and drinks first, then goes back to work. The
    // resource has to be near home: a job further out is not
    // taken, and they wander near the family instead (an assigned
    // job stays, and is tried again later).
    const job = npc.work ?? npc.autoWork ?? null;
    if (job && !npc.seekKind && !delivering) {
      if (!npc.workTarget) {
        // The resource has to be near their own home, and the
        // search filters for that while it looks — the nearest
        // tree overall is often outside the work circle, and
        // taking it first and then rejecting it leaves a worker
        // with no job at all.
        const home = this.homeCenterFor(npc, self);
        const r = this.kids.length > 0 ? WANDER_RADIUS : NPC_HOME_RADIUS;
        const res = job === 'wood'
          ? this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isTree(tx, ty))
          : job === 'stone'
            ? this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isBoulder(tx, ty))
            : this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isBush(tx, ty));
        if (res) {
          npc.workTarget = { ...res };
        }
      }
      if (npc.workTarget) {
        // (Re)point at the work spot — a need may have diverted
        // them. For wood and stone, the destination is a walkable
        // tile beside it (trees and boulders block); for berries,
        // the bush tile itself.
        npc.wanderTarget = job === 'berries'
          ? { ...npc.workTarget }
          : this.treeSideTile(npc.workTarget, self, npc);
        if (!npc.wanderTarget) {
          // No way to stand by it — drop this target and wander.
          npc.workTarget = null;
        } else if (npc.tile.x === npc.wanderTarget.x && npc.tile.y === npc.wanderTarget.y) {
          // Arrived at the work spot: work it.
          if (job === 'wood') {
            // One chop per tick; the tree falls on the sixth — or on
            // the third, if they hold an axe you gave them (2 damage
            // a chop, like yours). The wood goes into what they carry.
            const dmg = npc.tool === 'woodAxe' ? 2 : 1;
            if (World.chopTree(npc.workTarget.x, npc.workTarget.y, dmg)) {
              if (World.treeHpAt(npc.workTarget.x, npc.workTarget.y) <= 0) {
                this.npcGather(npc, 'wood', 'Wood', 1);
                npc.workTarget = null;
                npc.wanderTarget = null;
              }
            } else {
              // The tree is gone (something else felled it).
              npc.workTarget = null;
              npc.wanderTarget = null;
            }
          } else if (job === 'stone') {
            // One hit per tick; the boulder breaks on the third — or
            // on the second, if they hold a pickaxe you gave them
            // (2 damage a hit). The stone goes into what they carry.
            const dmg = npc.tool === 'woodPickaxe' ? 2 : 1;
            if (World.mineBoulder(npc.workTarget.x, npc.workTarget.y, dmg)) {
              if (World.boulderHpAt(npc.workTarget.x, npc.workTarget.y) <= 0) {
                this.npcGather(npc, 'stone', 'Stone', 1);
                npc.workTarget = null;
                npc.wanderTarget = null;
              }
            } else {
              npc.workTarget = null;
              npc.wanderTarget = null;
            }
          } else {
            this.npcGather(npc, 'berry', 'Berry', 1);
            npc.workTarget = null;
            npc.wanderTarget = null;
          }
          // Working takes effort: 2 energy (stamina) and 1 hunger
          // per work action, like yours. When energy runs low they
          // rest, and when hunger runs low they eat — the needs
          // system above already handles both.
          npc.energy = Math.max(0, npc.energy - 2);
          npc.hunger = Math.max(0, npc.hunger - 1);
          // A job they chose themselves is one trip, then home:
          // they came out for one resource, not a shift. Clear it
          // and head back to the family.
          if (!npc.work && npc.autoWork) {
            npc.autoWork = null;
            npc.workTarget = null;
            npc.wanderTarget = this.pickWanderTarget(npc, self);
          }
          this.pinNpc(npc);
          this.restNpc(npc);
          return;
        }
        // Not there yet: fall through to the step logic, which walks
        // them toward wanderTarget (the work spot).
      }
    }
    // Lingering at a stop: stand still until the pause tick passes.
    if (this.clock.tick < npc.wanderPauseUntil) { this.pinNpc(npc); this.restNpc(npc); return; }
    // At the target (or no target yet): eat or drink if that is
    // what brought them here, then pick a new spot and linger.
    if (!npc.wanderTarget || (npc.tile.x === npc.wanderTarget.x && npc.tile.y === npc.wanderTarget.y)) {
      if (npc.seekKind === 'sleep') {
        // Arrived beside the bed: sleep here until morning.
        (npc as Kid & { sleeping?: boolean }).sleeping = true;
        npc.energy = Math.min(100, npc.energy + 2);
        npc.thoughtText = 'Zzz...';
        npc.thoughtUntil = performance.now() + 1000;
        npc.seekKind = null;
        npc.wanderTarget = null;
        this.pinNpc(npc);
        this.restNpc(npc);
        return;
      }
      if (npc.seekKind === 'water') {
        npc.thirst = Math.min(100, npc.thirst + 20); // a drink
        // Fill an empty bottle while you are at the water, so you
        // can drink again later without coming back.
        if ((npc as { bottle?: 'empty' | 'full' | null }).bottle === 'empty') (npc as { bottle?: 'empty' | 'full' | null }).bottle = 'full';
        npc.seekKind = null;
      } else if (npc.seekKind === 'well') {
        npc.thirst = Math.min(100, npc.thirst + 20); // a drink from the well
        if ((npc as { bottle?: 'empty' | 'full' | null }).bottle === 'empty') (npc as { bottle?: 'empty' | 'full' | null }).bottle = 'full';
        npc.seekKind = null;
      } else if (npc.seekKind === 'bush') {
        npc.hunger = Math.min(100, npc.hunger + 15); // a berry
        npc.seekKind = null;
      } else if (npc.seekKind === 'mushroom') {
        // Eat the mushroom on this tile — real food from the
        // world, not from thin air.
        if (World.pickMushroom(npc.tile.x, npc.tile.y)) npc.hunger = Math.min(100, npc.hunger + 10);
        npc.seekKind = null;
      }
      // Wanting to gather: an idle grown NPC (no assignment, no
      // pressing need) sometimes heads out for one nearby
      // resource, then comes straight back to the family. Without
      // a tool they want wood, to make an axe with; otherwise they
      // take whatever is closest — wood, stone or berries. With a
      // scythe and no wheat seeds, they cut grass for seeds
      // instead. Only resources near their own home count, so
      // they never wander off. Young kids never gather on their
      // own — they stay near Mom.
      if (!npc.work && !npc.autoWork && !npc.seekKind && Math.random() < 0.5 && this.npcCanWork(npc, self)) {
        const hasSeeds = npc.carried.some((s) => s.id === 'wheatSeed');
        const wantGrass = npc.tool === 'scythe' && !hasSeeds;
        const want: 'wood' | 'stone' | 'berries' | 'grass' = wantGrass ? 'grass'
          : !npc.tool ? 'wood'
          : (['wood', 'stone', 'berries'] as const)[Math.floor(Math.random() * 3)];
        const home = this.homeCenterFor(npc, self);
        const r = this.kids.length > 0 ? WANDER_RADIUS : NPC_HOME_RADIUS;
        const res = want === 'wood'
          ? this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isTree(tx, ty))
          : want === 'stone'
            ? this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isBoulder(tx, ty))
            : want === 'grass'
              ? this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isTuft(tx, ty))
              : this.findNearestNearHome(npc.tile.x, npc.tile.y, home, r, (tx, ty) => World.isBush(tx, ty));
        if (res) {
          npc.autoWork = want === 'grass' ? null : want;
          npc.workTarget = { ...res };
          npc.wanderTarget = want === 'berries' || want === 'grass'
            ? { ...res }
            : this.treeSideTile(res, self, npc);
          if (!npc.wanderTarget) {
            npc.autoWork = null;
            npc.workTarget = null;
          } else {
            // Cutting grass is a farm job, not a work assignment.
            if (want === 'grass') (npc as { farmJob?: 'harvest' | 'plant' | 'till' | 'cut' }).farmJob = 'cut';
            npc.wanderPauseUntil = 0;
            this.pinNpc(npc);
            this.restNpc(npc);
            return;
          }
        }
      }
      npc.wanderTarget = this.pickWanderTarget(npc, self);
      npc.wanderPauseUntil = this.clock.tick + 2 + Math.floor(Math.random() * 7);
      this.pinNpc(npc);
      this.restNpc(npc);
      return;
    }
    // Step one tile toward the target, preferring the axis with the
    // longer way to go; if that way is blocked, try the other axis.
    const dx = npc.wanderTarget.x - npc.tile.x;
    const dy = npc.wanderTarget.y - npc.tile.y;
    const steps: Vec[] = Math.abs(dx) >= Math.abs(dy)
      ? [{ x: Math.sign(dx), y: 0 }, { x: 0, y: Math.sign(dy) }]
      : [{ x: 0, y: Math.sign(dy) }, { x: Math.sign(dx), y: 0 }];
    for (const s of steps) {
      if (s.x === 0 && s.y === 0) continue;
      const nx = npc.tile.x + s.x, ny = npc.tile.y + s.y;
      if (!this.isWalkableForNpc(nx, ny, self, npc)) continue;
      // Anchor the glide at the last rendered position (the v34
      // fix). drawEve/drawKid are the only writers of
      // lastRenderTile — it is NOT set to the new tile here, or a
      // tick firing mid-glide snaps the sprite back to a whole tile.
      npc.prevTile = { ...npc.lastRenderTile };
      npc.tile = { x: nx, y: ny };
      npc.facing = { ...s };
      // Advance the walk cycle one frame per step (Eve has sprite
      // frames; the kid's walkFrame is undefined and skips this).
      if (npc.walkFrame !== undefined) npc.walkFrame = (npc.walkFrame + 1) % 6;
      // Walking around home costs no energy — wandering, fetching
      // water or food, going to feed a crying baby. A mother
      // should not come home from feeding her baby exhausted.
      // Real exertion still tires them: work actions cost 2 and
      // long journeys cost 1 a step (see the journey step).
      return;
    }
    // Both ways blocked: give up on this spot and pick a new one.
    // (If it was food or water, the need stays — they will try
    // again next tick.)
    if (npc.seekKind !== 'water' && npc.seekKind !== 'bush') npc.wanderTarget = null;
    this.pinNpc(npc);
    this.restNpc(npc);
  }

  // ---- Animals (see animals.ts for the kinds) ----
  /** Spawn the starting animals: a few near home, a few out in
   * the wild. Called once for a new game (not on load — a save
   * restores its own animals). */
  private spawnAnimals(): void {
    const centre = this.familyCenter();
    for (const row of ANIMAL_START) {
      for (let i = 0; i < row.count; i++) {
        const spot = this.findAnimalSpawnSpot(centre.x, centre.y, row.maxDist);
        if (spot) this.spawnAnimal(row.kind, spot.x, spot.y);
      }
    }
  }

  /** A pathable grass tile near a centre (within maxDist), for an
   * animal to spawn on — and never close to another animal, so
   * they stay spread out instead of spawning in a clump. Tries
   * random spots, then gives up. */
  private findAnimalSpawnSpot(cx: number, cy: number, maxDist: number): { x: number; y: number } | null {
    for (let i = 0; i < 120; i++) {
      const x = cx + Math.floor(Math.random() * (maxDist * 2 + 1)) - maxDist;
      const y = cy + Math.floor(Math.random() * (maxDist * 2 + 1)) - maxDist;
      if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) continue;
      if (this.isBuildingTile(x, y)) continue;
      if (this.animalAt(x, y)) continue;
      if (cheb(x, y, this.tile.x, this.tile.y) <= 1) continue;
      if (this.animals.some((a) => cheb(x, y, a.tile.x, a.tile.y) < ANIMAL_MIN_SEPARATION)) continue;
      return { x, y };
    }
    return null;
  }

  private spawnAnimal(kind: AnimalKind, x: number, y: number, dungeon = false): Animal {
    const def = ANIMAL_DEFS[kind];
    const a: Animal = {
      id: this.nextAnimalId++,
      kind,
      tile: { x, y },
      prevTile: { x, y },
      lastRenderTile: { x, y },
      facing: { x: 1, y: 0 },
      hp: def.hp,
      state: 'wander',
      wanderTarget: null,
      wanderPauseUntil: 0,
      attackCooldownUntil: 0,
      hurtUntil: 0,
      walkFrame: 0,
      huntedBy: null,
      dungeon,
    };
    this.animals.push(a);
    return a;
  }

  /** The animal on a tile, if any (its hitbox is its tile). In
   * the dungeon this looks at dungeon monsters on dungeon
   * tiles; outside, at wild animals on overworld tiles. */
  private animalAt(x: number, y: number): Animal | null {
    return this.animals.find((a) => !!a.dungeon === this.insideDungeon && a.tile.x === x && a.tile.y === y) ?? null;
  }

  /** A tile an animal may step onto: pathable, and not another
   * animal's tile (they do not stack on one tile). A dungeon
   * monster walks the dungeon grid, never the overworld. */
  private isAnimalPathable(a: Animal, x: number, y: number): boolean {
    if (a.dungeon) {
      if (!isDungeonWalkable(this.dungeonLayout(), x, y)) return false;
      if (x === this.dungeonTile.x && y === this.dungeonTile.y) return false;
    } else {
      if (!this.isPathable(x, y)) return false;
    }
    if (this.animalAt(x, y)) return false;
    return true;
  }

  /** How pressed-down the grass on a tile is, for the World to
   * draw: a damped spring. Freshly stepped on it is flat (1);
   * it swings past straight (negative) and settles to 0 over
   * ~15 ticks. Null when the tile was not stepped on recently. */
  private grassPressAt(tx: number, ty: number): { press: number; dx: number; dy: number } | null {
    const entry = this.grassTrail.get(tx + ',' + ty);
    if (!entry) return null;
    const age = this.clock.tick - entry.tick;
    if (age < 0 || age > 20) return null;
    const press = Math.exp(-age / 5) * Math.cos(age * 1.1);
    if (Math.abs(press) < 0.02) return null;
    return { press, dx: entry.dx, dy: entry.dy };
  }

  /** Record the footsteps of this tick: you, Eve, the kids and
   * the animals. A step is a tile whose occupant moved onto it
   * (prevTile → tile), with the step direction. */
  private recordGrassTrail(): void {
    const step = (x: number, y: number, px: number, py: number) => {
      if (x === px && y === py) return;
      this.grassTrail.set(x + ',' + y, { tick: this.clock.tick, dx: Math.sign(x - px), dy: Math.sign(y - py) });
    };
    if (this.steppedThisTick) step(this.tile.x, this.tile.y, this.tile.x - this.facing.x, this.tile.y - this.facing.y);
    step(this.eve.tile.x, this.eve.tile.y, this.eve.prevTile.x, this.eve.prevTile.y);
    for (const k of this.kids) step(k.tile.x, k.tile.y, k.prevTile.x, k.prevTile.y);
    for (const a of this.animals) step(a.tile.x, a.tile.y, a.prevTile.x, a.prevTile.y);
    // Prune steps older than 20 ticks so the trail stays small.
    if (this.clock.tick % 20 === 0) {
      for (const [key, entry] of this.grassTrail) {
        if (this.clock.tick - entry.tick > 20) this.grassTrail.delete(key);
      }
    }
  }

  /** One tick of animal life: every animal acts, and the wild
   * restocks itself while it is below the cap. */
  private tickAnimals(): void {
    const now = this.clock.tick;
    for (const a of [...this.animals]) {
      // Dungeon monsters only live while you are down there;
      // the wild keeps living while you are underground.
      if (!!a.dungeon !== this.insideDungeon) continue;
      this.stepAnimal(a, now);
    }
    // You notice an animal when it is close enough to see (8
    // tiles) — it joins the logbook, so you can know what lives
    // in the valley and what it drops.
    const here = this.insideDungeon ? this.dungeonTile : this.tile;
    for (const a of this.animals) {
      if (!!a.dungeon !== this.insideDungeon) continue;
      if (cheb(a.tile.x, a.tile.y, here.x, here.y) <= 8 && !this.seenAnimalKinds.includes(a.kind)) {
        this.seenAnimalKinds.push(a.kind);
      }
    }
    // The wild restocks: about one new animal every
    // ANIMAL_RESPAWN_EVERY ticks, wandering in from far away
    // (never right next to you), while the world is below the cap.
    // Dungeon monsters do not count toward the wild cap.
    const wildCount = this.animals.filter((a) => !a.dungeon).length;
    if (wildCount < ANIMAL_CAP && now % ANIMAL_RESPAWN_EVERY === 0) {
      const kinds: AnimalKind[] = ['chicken', 'frog', 'sparrow', 'slime', 'bat'];
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      const spot = this.findAnimalSpawnSpot(this.tile.x, this.tile.y, 45);
      if (spot && cheb(spot.x, spot.y, this.tile.x, this.tile.y) >= 15) this.spawnAnimal(kind, spot.x, spot.y);
    }
    // The dungeon restocks too, slowly: while you are down there,
    // a monster wanders in every 600 ticks until there are 4.
    if (this.insideDungeon && this.animals.filter((a) => a.dungeon).length < 4 && now % 600 === 0) {
      const layout = this.dungeonLayout();
      const spot = layout.monsterSpawns[Math.floor(Math.random() * layout.monsterSpawns.length)];
      if (spot) this.spawnAnimal(spot.kind, spot.x, spot.y, true);
    }
  }

  /** One animal's step for this tick: decide what it is doing,
   * then move (or attack) once. */
  private stepAnimal(a: Animal, now: number): void {
    const def = ANIMAL_DEFS[a.kind];
    // Slow amble: one step every stepEvery ticks. The id staggers
    // them, so they do not all step on the same tick in lockstep.
    if ((now + a.id) % def.stepEvery !== 0) return;
    a.prevTile = { ...a.tile };
    // The nearest person to it: you, Eve, or a kid. Passive
    // animals flee from people; aggressive ones chase them. A
    // dungeon monster only ever sees you, down in the dungeon;
    // while you are down there the wild animals outside cannot
    // see you either — they chase Eve and the kids instead.
    const people: { x: number; y: number; who: 'player' | 'eve' | number }[] = a.dungeon
      ? [{ x: this.dungeonTile.x, y: this.dungeonTile.y, who: 'player' }]
      : this.insideDungeon
        ? [
            { x: this.eve.tile.x, y: this.eve.tile.y, who: 'eve' },
            ...this.kids.map((k, i) => ({ x: k.tile.x, y: k.tile.y, who: i as number })),
          ]
        : [
            { x: this.tile.x, y: this.tile.y, who: 'player' },
            { x: this.eve.tile.x, y: this.eve.tile.y, who: 'eve' },
            ...this.kids.map((k, i) => ({ x: k.tile.x, y: k.tile.y, who: i as number })),
          ];
    let nearest: { x: number; y: number; who: 'player' | 'eve' | number } | null = null;
    let nearestD = Infinity;
    for (const p of people) {
      const d = cheb(a.tile.x, a.tile.y, p.x, p.y);
      if (d < nearestD) { nearestD = d; nearest = p; }
    }
    if (def.temperament === 'aggressive' && nearest && nearestD <= def.aggroRadius) {
      // Chase the nearest person. Next to them, attack (once per
      // 2 ticks). An animal never finishes you off: below 25 HP
      // it loses interest and wanders away instead.
      a.state = 'chase';
      if (nearestD <= 1) {
        if (now >= a.attackCooldownUntil) {
          a.attackCooldownUntil = now + 2;
          if (nearest.who === 'player') {
            // A bite can kill you — at 0 HP the game is over
            // (respawn or main menu). Starving alone still only
            // wears you down to 10% HP, never to death.
            this.damage(def.damage);
            this.showToast(`${def.name} bites you!`, true);
          }
          // An NPC has no HP to lose — an attack just scares
          // them, and they run (see npcAnimalReaction).
        }
        return;
      }
      this.animalStepToward(a, nearest.x, nearest.y);
      return;
    }
    if (def.temperament === 'passive' && nearest && nearestD <= def.fleeRadius) {
      // Flee: run away from the nearest person.
      a.state = 'flee';
      this.animalStepAway(a, nearest.x, nearest.y);
      return;
    }
    if (a.huntedBy !== null && a.huntedBy !== undefined) {
      // Being hunted by an NPC: flee from them too — but a
      // hunted animal tires, so it only runs on every other step.
      // That is what lets a hunter on foot actually catch it.
      const hunter = a.huntedBy === 'eve' ? this.eve : this.kids[a.huntedBy];
      if (hunter) {
        const d = cheb(a.tile.x, a.tile.y, hunter.tile.x, hunter.tile.y);
        if (d <= 6) {
          const stepIndex = Math.floor((now + a.id) / def.stepEvery);
          if (stepIndex % 2 === 0) {
            a.state = 'flee';
            this.animalStepAway(a, hunter.tile.x, hunter.tile.y);
          }
          return;
        }
      }
      a.huntedBy = null;
    }
    // Wander: pick a spot a little way off, stroll to it at a
    // slow amble, linger there a while, then pick another. It
    // commits to the spot until it arrives (no jittering between
    // directions), and it spends more time standing than walking.
    a.state = 'wander';
    if (now < a.wanderPauseUntil) return;
    if (!a.wanderTarget || (a.tile.x === a.wanderTarget.x && a.tile.y === a.wanderTarget.y)) {
      if (Math.random() < 0.55) {
        a.wanderPauseUntil = now + 4 + Math.floor(Math.random() * 8);
        return;
      }
      const dx = Math.floor(Math.random() * 11) - 5;
      const dy = Math.floor(Math.random() * 11) - 5;
      a.wanderTarget = { x: a.tile.x + dx, y: a.tile.y + dy };
    }
    this.animalStepToward(a, a.wanderTarget.x, a.wanderTarget.y);
  }

  /** One greedy step toward a target tile: try all 8 neighbours
   * and take the pathable one that gets closest (a sidestep at
   * the same distance counts, so a wolf walks around a tree
   * instead of standing stuck in front of it). Never a step
   * that moves further away. */
  private animalStepToward(a: Animal, tx: number, ty: number): void {
    const curD = cheb(a.tile.x, a.tile.y, tx, ty);
    if (curD === 0) return;
    let best: { x: number; y: number } | null = null;
    let bestD = curD;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = a.tile.x + dx, ny = a.tile.y + dy;
        const d = cheb(nx, ny, tx, ty);
        if (d > bestD) continue;
        if (!this.isAnimalPathable(a, nx, ny)) continue;
        if (d < bestD || best === null) {
          bestD = d;
          best = { x: dx, y: dy };
        }
      }
    }
    if (best) {
      a.tile = { x: a.tile.x + best.x, y: a.tile.y + best.y };
      a.facing = best;
      a.walkFrame = (a.walkFrame + 1) % 4;
    }
  }

  /** One step away from a threat: the direction that grows the
   * distance fastest, falling back to any step that helps. A
   * threat standing on the animal's own tile gets a random
   * direction — there is no "away" from where you already are. */
  private animalStepAway(a: Animal, tx: number, ty: number): void {
    const away: { x: number; y: number }[] = [];
    const dx = a.tile.x - tx, dy = a.tile.y - ty;
    if (dx !== 0) away.push({ x: Math.sign(dx), y: 0 });
    if (dy !== 0) away.push({ x: 0, y: Math.sign(dy) });
    if (dx !== 0 && dy !== 0) {
      away.push({ x: Math.sign(dx), y: Math.sign(dy) });
      away.push({ x: Math.sign(dx), y: -Math.sign(dy) });
      away.push({ x: -Math.sign(dx), y: Math.sign(dy) });
    }
    if (away.length === 0) {
      // On top of the threat: any direction is away.
      const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
      const d = dirs[Math.floor(Math.random() * dirs.length)];
      away.push(d);
    }
    for (const s of away) {
      const nx = a.tile.x + s.x, ny = a.tile.y + s.y;
      if (this.isAnimalPathable(a, nx, ny)) {
        a.tile = { x: nx, y: ny };
        a.facing = s;
        a.walkFrame = (a.walkFrame + 1) % 4;
        return;
      }
    }
  }

  /** Damage from a weapon: bare hands 2, an axe 5, a sword 6,
   * a pickaxe or scythe 4, a hammer 3, anything else 2. */
  private playerWeaponDamage(): number {
    if (!this.selectedHand) return 2;
    const id = this.hands[this.selectedHand]?.id;
    // A sword only counts as a sword if you meet its Attack
    // requirement — an old save may hold one below level 2.
    if (id === 'woodSword' && this.skillLevel('Attack') < 2) return 2;
    if (id === 'woodSword') return 6;
    if (id === 'woodAxe') return 5;
    if (id === 'woodPickaxe' || id === 'scythe') return 4;
    if (id === 'woodHammer') return 3;
    return 2;
  }

  /** Tap an animal (within 2 tiles) to attack it. It flashes,
   * takes damage, and flees (a neutral one) or fights back (an
   * aggressive one). At 0 HP it dies and drops its loot. */
  private playerAttackAnimal(tx: number, ty: number): boolean {
    const a = this.animalAt(tx, ty);
    if (!a) return false;
    // Range is measured from where you actually are — the dungeon
    // tile while you are down there, the overworld tile above.
    const here = this.insideDungeon ? this.dungeonTile : this.tile;
    const d = cheb(here.x, here.y, tx, ty);
    if (d > 2) return false;
    const def = ANIMAL_DEFS[a.kind];
    this.facing = { x: Math.sign(tx - here.x), y: Math.sign(ty - here.y) };
    a.hp -= this.playerWeaponDamage();
    a.hurtUntil = this.clock.tick + 1;
    if (def.temperament === 'neutral') {
      a.state = 'flee';
      this.animalStepAway(a, here.x, here.y);
    }
    if (a.hp <= 0) this.killAnimal(a, true);
    return true;
  }

  /** Punch the nearest animal within 2 tiles with a bare hand
   * (2 damage). This is the empty-hand tap: tap L or R with
   * nothing in it and you swing at the animal in front of you.
   * A chicken takes two punches; it dies and drops its meat,
   * which you can pick up and eat. Returns true when it hit. */
  private punchAnimalNearPlayer(): boolean {
    let prey: Animal | null = null;
    let preyD = Infinity;
    const here = this.insideDungeon ? this.dungeonTile : this.tile;
    for (const a of this.animals) {
      if (!!a.dungeon !== this.insideDungeon) continue;
      const d = cheb(here.x, here.y, a.tile.x, a.tile.y);
      if (d <= 2 && d < preyD) { preyD = d; prey = a; }
    }
    if (!prey) return false;
    return this.playerAttackAnimal(prey.tile.x, prey.tile.y);
  }

  /** An animal dies: its loot drops as piles on its tile, and it
   * is gone. A kill by you earns a little XP. A dungeon kill
   * drops its loot on the dungeon floor instead. */
  private killAnimal(a: Animal, byPlayer: boolean): void {
    const def = ANIMAL_DEFS[a.kind];
    for (const drop of def.drops) {
      if (a.dungeon) this.dungeonLoot.push({ id: drop.id, name: ITEM_DEFS[drop.id]?.name ?? drop.id, count: drop.count, x: a.tile.x, y: a.tile.y });
      else this.dropGroundItem(drop.id, ITEM_DEFS[drop.id]?.name ?? drop.id, drop.count, a.tile.x, a.tile.y);
    }
    this.animals = this.animals.filter((x) => x !== a);
    if (byPlayer) {
      this.kills += 1;
      this.huntKills[a.kind] = (this.huntKills[a.kind] ?? 0) + 1;
      this.gainXp(5);
      // Killing an animal trains Attack.
      this.gainSkillXp('Attack', 5);
      this.showToast(`${def.name} down!`, false);
    }
  }

  /** Quests (from Eve): the next one you have not taken or
   * finished, in order. */
  private nextQuestDef(): QuestDef | null {
    return QUEST_DEFS.find((q) => q.id !== this.activeQuest?.id && !this.completedQuests.includes(q.id)) ?? null;
  }

  /** Take Eve's next quest. Returns false when there is none
   * left, or you already have one. */
  private takeQuest(): boolean {
    if (this.activeQuest) return false;
    const def = this.nextQuestDef();
    if (!def) return false;
    this.activeQuest = { id: def.id };
    this.showToast(`Quest: ${def.title}`, false);
    this.renderMenuTab();
    return true;
  }

  /** How far along your current quest you are. */
  private questProgress(): { def: QuestDef; have: number } | null {
    if (!this.activeQuest) return null;
    const def = QUEST_DEFS.find((q) => q.id === this.activeQuest!.id);
    if (!def) return null;
    let have = 0;
    if (def.kind === 'gather') have = this.countOf(def.target);
    else if (def.kind === 'hunt') have = this.huntKills[def.target] ?? 0;
    else have = this.placedBuildings.filter((b) => b.id === def.target).length;
    return { def, have: Math.min(have, def.need) };
  }

  /** Turn in your current quest: Eve takes the gathered items,
   * you get the XP and the reward. Returns false when it is not
   * done yet. */
  private completeQuest(): boolean {
    const p = this.questProgress();
    if (!p || p.have < p.def.need) return false;
    const def = p.def;
    if (def.kind === 'gather') this.takeItem(def.target, def.need);
    this.gainXp(def.rewardXp);
    if (def.rewardItem) this.gainItem(def.rewardItem.id, ITEM_DEFS[def.rewardItem.id]?.name ?? def.rewardItem.id, def.rewardItem.count);
    this.completedQuests.push(def.id);
    this.activeQuest = null;
    this.showToast(`Quest complete: ${def.title}! +${def.rewardXp} XP`, false);
    this.renderMenuTab();
    return true;
  }

  /** The traveling trader's shop: buy one of a catalog good for
   * gold, or sell one unit of something you carry. Buy costs
   * more than sell pays, so there is no free gold. */
  private buyFromShop(id: string): boolean {
    const good = SHOP_CATALOG.find((g) => g.id === id);
    if (!good || good.buy <= 0) return false;
    if (this.gold < good.buy) return false;
    this.gold -= good.buy;
    this.gainItem(id, ITEM_DEFS[id]?.name ?? id, 1);
    this.updateHud();
    this.renderMenuTab();
    return true;
  }

  private sellToShop(id: string): boolean {
    const good = SHOP_CATALOG.find((g) => g.id === id);
    if (!good || good.sell <= 0) return false;
    if (!this.takeItem(id, 1)) return false;
    this.gold += good.sell;
    this.updateHud();
    this.renderMenuTab();
    return true;
  }

  /** Run from an aggressive animal (wolf, slime, bat) inside 4
   * tiles. Returns true when the NPC moved away. Survival
   * outranks resting, work and wandering. */
  private npcFleeAnimal(npc: { tile: Vec; prevTile: Vec; facing: Vec }): boolean {
    let threat: Animal | null = null;
    let threatD = Infinity;
    for (const a of this.animals) {
      if (ANIMAL_DEFS[a.kind].temperament !== 'aggressive') continue;
      const d = cheb(npc.tile.x, npc.tile.y, a.tile.x, a.tile.y);
      if (d < threatD) { threatD = d; threat = a; }
    }
    if (threat && threatD <= 4) {
      return this.npcStepAway(npc, threat.tile.x, threat.tile.y);
    }
    return false;
  }

  /** Hunt a chicken or frog inside 6 tiles when hungry. Only Eve
   * and grown kids hunt. Returns true when the NPC moved toward
   * the prey or hit it. A kill feeds the hunter (the food goes
   * to them); the rest of the loot drops where it fell. */
  private npcHuntAnimal(npc: { tile: Vec; prevTile: Vec; facing: Vec; hunger: number; energy: number; carried: ItemStack[] }, self: 'eve' | 'kid', kidIndex?: number): boolean {
    if (npc.hunger >= NPC_NEED_LOW) return false;
    let prey: Animal | null = null;
    let preyD = Infinity;
    for (const a of this.animals) {
      if (a.kind !== 'chicken' && a.kind !== 'frog') continue;
      const d = cheb(npc.tile.x, npc.tile.y, a.tile.x, a.tile.y);
      if (d < preyD) { preyD = d; prey = a; }
    }
    if (!prey || preyD > 6) return false;
    prey.huntedBy = self === 'eve' ? 'eve' : (kidIndex ?? 0);
    if (preyD <= 1) {
      // Next to it: hit it (2 damage, once a tick).
      prey.hp -= 2;
      prey.hurtUntil = this.clock.tick + 1;
      if (prey.hp <= 0) {
        const def = ANIMAL_DEFS[prey.kind];
        const food = def.drops.find((d) => ITEM_DEFS[d.id]?.hunger);
        if (food) {
          npc.hunger = Math.min(100, npc.hunger + (ITEM_DEFS[food.id]?.hunger ?? 0));
        }
        this.killAnimal(prey, false);
      }
      return true;
    }
    return this.npcStepToward(npc, prey.tile.x, prey.tile.y);
  }

  /** One greedy step for an NPC toward a tile (same shape as the
   * animal step, but the NPC's own pathing). */
  private npcStepToward(npc: { tile: Vec; prevTile: Vec; facing: Vec }, tx: number, ty: number): boolean {
    const dx = tx - npc.tile.x, dy = ty - npc.tile.y;
    const steps: { x: number; y: number }[] = [];
    if (Math.abs(dx) >= Math.abs(dy)) {
      if (dx !== 0) steps.push({ x: Math.sign(dx), y: 0 });
      if (dy !== 0) steps.push({ x: 0, y: Math.sign(dy) });
    } else {
      if (dy !== 0) steps.push({ x: 0, y: Math.sign(dy) });
      if (dx !== 0) steps.push({ x: Math.sign(dx), y: 0 });
    }
    for (const s of steps) {
      const nx = npc.tile.x + s.x, ny = npc.tile.y + s.y;
      if (this.isPathable(nx, ny)) {
        npc.prevTile = { ...npc.tile };
        npc.tile = { x: nx, y: ny };
        npc.facing = s;
        return true;
      }
    }
    return false;
  }

  /** One step for an NPC away from a threat. */
  private npcStepAway(npc: { tile: Vec; prevTile: Vec; facing: Vec }, tx: number, ty: number): boolean {
    const dx = npc.tile.x - tx, dy = npc.tile.y - ty;
    const away: { x: number; y: number }[] = [];
    if (dx !== 0) away.push({ x: Math.sign(dx), y: 0 });
    if (dy !== 0) away.push({ x: 0, y: Math.sign(dy) });
    if (dx !== 0 && dy !== 0) away.push({ x: Math.sign(dx), y: Math.sign(dy) });
    if (away.length === 0) {
      const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
      away.push(dirs[Math.floor(Math.random() * dirs.length)]);
    }
    for (const s of away) {
      const nx = npc.tile.x + s.x, ny = npc.tile.y + s.y;
      if (this.isPathable(nx, ny)) {
        npc.prevTile = { ...npc.tile };
        npc.tile = { x: nx, y: ny };
        npc.facing = s;
        return true;
      }
    }
    return false;
  }

  /** Draw the animals in view, under Eve and the kids (so you
   * stay on top when you share a tile). A hurt animal flashes
   * red; a dead one is already gone. */
  private drawAnimals(ctx: CanvasRenderingContext2D, camX: number, camY: number, visW: number, visH: number, dungeon = false): void {
    const a = this.clock.alpha;
    for (const an of this.animals) {
      if (!!an.dungeon !== dungeon) continue;
      const def = ANIMAL_DEFS[an.kind];
      const fx = an.prevTile.x + (an.tile.x - an.prevTile.x) * a;
      const fy = an.prevTile.y + (an.tile.y - an.prevTile.y) * a;
      an.lastRenderTile = { x: fx, y: fy };
      const cx = (fx + 0.5) * TILE;
      const cy = (fy + 0.5) * TILE;
      if (cx < camX - TILE || cx > camX + visW + TILE || cy < camY - TILE || cy > camY + visH + TILE) continue;
      const moving = an.prevTile.x !== an.tile.x || an.prevTile.y !== an.tile.y;
      const sprites = animalSprite(an.kind);
      const drawH = def.size;
      const top = cy + 12 - drawH;
      if (sprites) {
        const frames = moving ? sprites.walk : sprites.idle;
        const frame = moving ? frames[an.walkFrame % frames.length] : frames[Math.floor(this.clock.tick / 2) % frames.length];
        const drawW = (frame.width / frame.height) * drawH;
        const hurt = this.clock.tick <= an.hurtUntil;
        if (hurt) {
          ctx.save();
          ctx.filter = 'brightness(1.6) sepia(1) hue-rotate(-50deg) saturate(4)';
        }
        if (an.facing.x !== 0 && an.facing.x === -1) {
          ctx.save();
          ctx.translate(cx, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(frame, -drawW / 2, top, drawW, drawH);
          ctx.restore();
        } else {
          ctx.drawImage(frame, cx - drawW / 2, top, drawW, drawH);
        }
        if (hurt) ctx.restore();
      } else {
        // Fallback until the art loads: a coloured dot with a
        // name, so the animal is still visible and tappable.
        ctx.fillStyle = def.temperament === 'aggressive' ? '#c83c3c' : '#e8b923';
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      // A hurt animal shows its health as a thin bar.
      if (an.hp < def.hp) {
        const w = 22;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.fillRect(cx - w / 2, top - 6, w, 3);
        ctx.fillStyle = '#e74c3c';
        ctx.fillRect(cx - w / 2, top - 6, (w * an.hp) / def.hp, 3);
      }
    }
  }

  /** Standing still recovers a little energy (1 per 2 ticks). */
  private restNpc(npc: { energy: number }): void {
    if (this.clock.tick % 2 === 0) npc.energy = Math.min(100, npc.energy + 1);
  }

  /** Pin an NPC's render anchor to its tile when it does not step
   * this tick, so it stands still instead of re-gliding from the
   * tile it came from every tick. */
  private pinNpc(npc: { tile: Vec; prevTile: Vec; lastRenderTile: Vec }): void {
    npc.prevTile = { ...npc.tile };
    npc.lastRenderTile = { ...npc.tile };
  }

  /** How many of an item are in the bag. */
  private itemCount(id: string): number {
    return this.items.find((s) => s.id === id)?.count ?? 0;
  }

  /** Grant XP to one skill from a real action (levels up as
   * thresholds are passed). */
  private gainSkillXp(skillName: string, n: number): void {
    const s = this.skills.find((x) => x.name === skillName);
    if (!s || n <= 0) return;
    s.xp += n;
    while (s.xp >= Game.xpForLevel(s.level)) {
      s.xp -= Game.xpForLevel(s.level);
      s.level += 1;
    }
  }

  /** Your level in a skill (1 if the skill is not tracked). */
  private skillLevel(skillName: string): number {
    return this.skills.find((x) => x.name === skillName)?.level ?? 1;
  }

  /** Level requirements. Levels are gates, not speed: a level
   * unlocks the use of a tool or a recipe, it never makes the
   * same action faster. */
  private static readonly TOOL_REQUIREMENTS: Record<string, { skill: string; level: number }> = {
    woodAxe: { skill: 'Woodcutting', level: 1 },
    woodPickaxe: { skill: 'Mining', level: 1 },
    woodSword: { skill: 'Attack', level: 2 },
  };
  private static readonly RECIPE_REQUIREMENTS: Record<string, { skill: string; level: number }> = {
    bread: { skill: 'Cooking', level: 1 },
    mushroomSoup: { skill: 'Cooking', level: 2 },
    woodSword: { skill: 'Attack', level: 2 },
  };

  /** Does the player meet a level requirement? Shows a toast
   * naming the missing level when not. */
  private meetsRequirement(req: { skill: string; level: number } | undefined, what: string): boolean {
    if (!req) return true;
    if (this.skillLevel(req.skill) >= req.level) return true;
    this.showToast(`Requires ${req.skill} level ${req.level} to ${what}`, false);
    return false;
  }

  /** Equip a whole bag stack to a hand, swapping whatever was there
   * back into the bag. Returns false if the item is not in the bag. */
  equipHand(hand: 'left' | 'right', itemId: string): boolean {
    const i = this.items.findIndex((s) => s.id === itemId);
    if (i < 0) return false;
    // Tools have a level requirement — you cannot wield one
    // below its level.
    const req = Game.TOOL_REQUIREMENTS[itemId];
    if (req && !this.meetsRequirement(req, `wield ${ITEM_DEFS[itemId]?.name ?? itemId}`)) return false;
    const stack = this.items[i];
    this.items.splice(i, 1);
    const old = this.hands[hand];
    this.hands[hand] = stack;
    if (old) this.addItem(old.id, old.name, old.count);
    this.renderHands();
    return true;
  }

  /** Unequip a hand back into the bag. Returns false if empty. */
  unequipHand(hand: 'left' | 'right'): boolean {
    const stack = this.hands[hand];
    if (!stack) return false;
    this.hands[hand] = null;
    this.addItem(stack.id, stack.name, stack.count);
    this.renderHands();
    return true;
  }

  /** The weight of one unit of an item (0 if unknown). */
  private static itemWeight(id: string): number {
    return ITEM_DEFS[id]?.weight ?? 0;
  }

  /** How much hunger one unit of an item restores (0 if not food). */
  private static itemHunger(id: string): number {
    return ITEM_DEFS[id]?.hunger ?? 0;
  }

  /** The weight of a whole stack. */
  private static stackWeight(s: ItemStack): number {
    return Game.itemWeight(s.id) * s.count;
  }

  /** The weight of everything in the bag. */
  private bagWeight(): number {
    return this.items.reduce((n, s) => n + Game.stackWeight(s), 0);
  }

  /** The weight of what both hands hold. */
  private handsWeight(): number {
    return (this.hands.left ? Game.stackWeight(this.hands.left) : 0)
      + (this.hands.right ? Game.stackWeight(this.hands.right) : 0);
  }

  /** Everything you carry (bag + hands). A backpack lightens the
   * load: while you carry one, everything except the backpack
   * itself weighs half, so you can haul twice as much before you
   * are overencumbered. */
  private carriedWeight(): number {
    const raw = this.bagWeight() + this.handsWeight();
    if (!this.hasBackpack()) return raw;
    const packWeight = (this.countOf('backpack')) * (ITEM_DEFS['backpack']?.weight ?? 1);
    return packWeight + (raw - packWeight) * 0.5;
  }

  /** True when a backpack is in your bag or a hand. */
  private hasBackpack(): boolean {
    return this.countOf('backpack') > 0;
  }

  /** How much you can carry: 20 + 5 per Strength. Strength finally
   * does something — a strong character hauls more wood. */
  private maxCarry(): number {
    return 20 + this.stats.str * 5;
  }

  /** True when you carry more than your Strength allows. */
  private isOverencumbered(): boolean {
    return this.carriedWeight() > this.maxCarry();
  }

  /** Eat one unit of a food item from the bag. Restores hunger.
   * Returns false if it is not in the bag or is not food. */
  eatItem(itemId: string): boolean {
    if (Game.itemHunger(itemId) <= 0) return false;
    // Eat from the bag first, then a hand — food you just picked
    // up lands in a hand (gainItem fills a hand first), so it has
    // to be eatable from there too.
    const stack = this.items.find((s) => s.id === itemId);
    if (stack && stack.count > 0) {
      stack.count -= 1;
      if (stack.count <= 0) this.items.splice(this.items.indexOf(stack), 1);
    } else {
      const hand = this.hands.left?.id === itemId ? 'left' : this.hands.right?.id === itemId ? 'right' : null;
      if (!hand) return false;
      this.hands[hand]!.count -= 1;
      if (this.hands[hand]!.count <= 0) this.hands[hand] = null;
      this.renderHands();
    }
    // Food fills hunger first; whatever would overflow a full
    // belly heals you instead — so eating at full hunger still
    // helps, and you never waste a meal.
    const gain = Game.itemHunger(itemId);
    const room = 100 - this.hunger;
    const toHunger = Math.min(room, gain);
    const toHp = gain - toHunger;
    this.hunger = Math.min(100, this.hunger + toHunger);
    if (toHp > 0) this.hp = Math.min(this.maxHp, this.hp + toHp);
    // Food also restores a little stamina.
    this.stamina = Math.min(100, this.stamina + 5);
    // Finishing a mushroom soup gives the wooden bowl back, so the
    // bowl is a container you keep, not something you eat.
    if (itemId === 'mushroomSoup') this.gainItem('woodBowl', ITEM_DEFS.woodBowl?.name ?? 'Wooden Bowl', 1);
    this.updateHud();
    return true;
  }

  /** Drink from water at (tx, ty): you must be within 2 tiles.
   * Restores 20 thirst. Returns false if it is not water or is
   * out of reach. */
  drinkAt(tx: number, ty: number): boolean {
    if (Math.max(Math.abs(tx - this.tile.x), Math.abs(ty - this.tile.y)) > 2) return false;
    if (!World.isWater(tx, ty)) return false;
    this.thirst = Math.min(100, this.thirst + 20);
    // Water also restores a little stamina.
    this.stamina = Math.min(100, this.stamina + 5);
    this.updateHud();
    return true;
  }

  /** Gather a berry from a bush at (tx, ty): you must be within 2
   * tiles. A bush gives 1 berry (a berry restores 15 hunger when
   * eaten). Returns false if it is not a bush or is out of reach. */
  gatherBerry(tx: number, ty: number): boolean {
    if (Math.max(Math.abs(tx - this.tile.x), Math.abs(ty - this.tile.y)) > 2) return false;
    if (!World.isBush(tx, ty)) return false;
    this.gainItem('berry', 'Berry', 1);
    return true;
  }

  /** What is wrong with your body, by body part. Computed from real
   * state: starving (hunger 0) hurts the torso, dehydrated
   * (thirst 0) hurts the head, and carrying too much strains both
   * legs. Empty when you are healthy. */
  private ailments(): { part: string; ailment: string }[] {
    const out: { part: string; ailment: string }[] = [];
    if (this.hunger <= 0) out.push({ part: 'Torso', ailment: 'Starving — eat something' });
    if (this.thirst <= 0) out.push({ part: 'Head', ailment: 'Dehydrated — drink some water' });
    if (this.isOverencumbered()) {
      out.push({ part: 'Left Leg', ailment: 'Overencumbered — moving slowly' });
      out.push({ part: 'Right Leg', ailment: 'Overencumbered — moving slowly' });
    }
    return out;
  }

  /** Chop the tree at (tx, ty): the player must be within 2 tiles.
   * Each hit takes 1 HP off the tree and 10 Woodcutting XP; the
   * tree falls on the 3rd hit and only then gives you 1 log
   * (1 wood). Returns false if there is no tree there or it is
   * out of reach. */
  /** Spend stamina and hunger on an action. Returns false (and
   * spends nothing) when there is not enough stamina left — the
   * action does not happen. */
  private spendAction(staminaCost: number, hungerCost: number): boolean {
    if (this.stamina < staminaCost) return false;
    this.stamina = Math.max(0, this.stamina - staminaCost);
    this.hunger = Math.max(0, this.hunger - hungerCost);
    this.updateHud();
    return true;
  }

  /** Chop the tree at (tx, ty): 1 HP + 10 Woodcutting XP. When it
   * falls you get 1 wood, and sometimes a sapling in your bag.
   * Each hit also has a chance to drop a sapling that plants
   * itself on a free tile near the tree and grows into a new one.
   * With a wood axe in either hand, each hit does 2 damage, so a
   * tree falls in 3 hits instead of 6 bare-handed. */
  chopAt(tx: number, ty: number): boolean {
    if (Math.max(Math.abs(tx - this.tile.x), Math.abs(ty - this.tile.y)) > 2) return false;
    if (!this.spendAction(5, 2)) return false;
    const dmg = (this.hands.left?.id === 'woodAxe' || this.hands.right?.id === 'woodAxe') ? 2 : 1;
    if (!World.chopTree(tx, ty, dmg)) return false;
    this.gainSkillXp('Woodcutting', 10);
    // A hit can drop a sapling that plants itself nearby (25%).
    if (Math.random() < 0.25) this.dropSaplingNear(tx, ty);
    if (World.treeHpAt(tx, ty) <= 0) {
      this.gainItem('wood', 'Wood', 1);
      // A fallen tree sometimes gives you a sapling to plant (30%).
      if (Math.random() < 0.3) this.gainItem('sapling', 'Sapling', 1);
    }
    return true;
  }

  /** Mine the boulder at (tx, ty) — 3 hits breaks it and gives 1
   * stone, which goes into a hand if one is free, else the bag.
   * You can only break stone with a wooden pickaxe equipped (in
   * either hand) — bare hands just bounce off. */
  mineAt(tx: number, ty: number): boolean {
    if (Math.max(Math.abs(tx - this.tile.x), Math.abs(ty - this.tile.y)) > 2) return false;
    if (this.hands.left?.id !== 'woodPickaxe' && this.hands.right?.id !== 'woodPickaxe') return false;
    if (!this.spendAction(5, 2)) return false;
    if (!World.mineBoulder(tx, ty)) return false;
    this.gainSkillXp('Mining', 10);
    if (World.boulderHpAt(tx, ty) <= 0) {
      this.gainItem('stone', 'Stone', 1);
    }
    return true;
  }

  /** Plant a sapling on a free tile near (x, y) — the drop from a
   * chop. Tries up to 8 random tiles within 2 of the tree. */
  private dropSaplingNear(x: number, y: number): void {
    for (let i = 0; i < 8; i++) {
      const tx = x + Math.floor(Math.random() * 5) - 2;
      const ty = y + Math.floor(Math.random() * 5) - 2;
      if (this.canPlantSaplingAt(tx, ty)) {
        World.plantSapling(tx, ty, this.clock.tick);
        return;
      }
    }
  }

  /** Can a sapling be planted on this tile? Grass only — not water,
   * a tree, a boulder, a placed bed, a sapling, Eve, your child,
   * you, or the golden apple. */
  canPlantSaplingAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y) || this.isPlacedBed(x, y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedPlank(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Which hand holds a sapling, if any. */
  heldSaplingHand(): 'left' | 'right' | null {
    if (this.hands.left?.id === 'sapling') return 'left';
    if (this.hands.right?.id === 'sapling') return 'right';
    return null;
  }

  /** Plant a sapling from a hand onto a tile (tap the tile while
   * holding a sapling). Returns false if you hold no sapling or
   * the tile cannot take one. */
  plantSaplingAt(x: number, y: number): boolean {
    if (Math.max(Math.abs(x - this.tile.x), Math.abs(y - this.tile.y)) > 2) return false;
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'sapling') return false;
    if (!this.canPlantSaplingAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count <= 0) this.hands[h.hand] = null;
    World.plantSapling(x, y, this.clock.tick);
    this.renderHands();
    this.renderMenuTab();
    return true;
  }

  /** Attack the tree or boulder in front of you (the tile your
   * facing points at) with a hand. Trees give wood, boulders give
   * stone. Returns false if neither is in front of you. */
  attackTreeInFront(): boolean {
    const tx = this.tile.x + this.facing.x;
    const ty = this.tile.y + this.facing.y;
    if (World.isTree(tx, ty)) return this.chopAt(tx, ty);
    if (World.isBoulder(tx, ty)) return this.mineAt(tx, ty);
    return false;
  }

  /** Drink from the water in front of you: tap an empty hand
   * while facing water and you cup a drink (+20 thirst, +5
   * stamina). Returns false when the tile ahead is not water. */
  drinkWaterInFront(): boolean {
    const tx = this.tile.x + this.facing.x;
    const ty = this.tile.y + this.facing.y;
    if (!World.isWater(tx, ty)) return false;
    return this.drinkAt(tx, ty);
  }

  /** Pick up the golden apple (from the ground tile it lies on, or
   * by tapping it within 2 tiles). It goes into your bag. Returns
   * false if it is already taken or out of reach. */
  pickUpGoldenApple(): boolean {
    if (this.goldenAppleTaken) return false;
    const a = Game.GOLDEN_APPLE_TILE;
    if (Math.max(Math.abs(a.x - this.tile.x), Math.abs(a.y - this.tile.y)) > 2) return false;
    this.goldenAppleTaken = true;
    this.gainItem('goldenApple', 'Golden Apple', 1);
    return true;
  }

  /** The Talk button: it pops up while you are next to Eve (within
   * 2 tiles — the same range as the Pickup button) so her dialogue
   * opens with one tap even if tapping her sprite misses. It hides
   * while a panel is open. (The Eve panel lives inside the overlay,
   * so the overlay check alone covers "her dialogue is open" —
   * hideOverlayPanel never resets the panel's own hidden flag.) */
  private syncEveTalkButton(): void {
    const btn = document.getElementById('eve-talk') as HTMLButtonElement | null;
    if (!btn) return;
    const overlayOpen = !(document.getElementById('overlay') as HTMLElement | null)?.hidden;
    // Only when you are standing on a tile right beside her
    // (Chebyshev distance 1 — directly adjacent, not two away).
    const near = !overlayOpen
      && Math.max(Math.abs(this.eve.tile.x - this.tile.x), Math.abs(this.eve.tile.y - this.tile.y)) <= 1;
    if (btn.hidden === near) btn.hidden = !near;
  }

  /** The Pickup button: it pops up only while you are standing ON
   * the golden apple's tile and the apple is still there. It hides
   * while a menu or dialogue panel is open, so it never sits on
   * top of a button. Walking onto the apple does NOT pick it up on
   * its own — you tap Pickup, or tap the apple. */
  private syncApplePickupButton(): void {
    const btn = document.getElementById('apple-pickup') as HTMLButtonElement | null;
    if (!btn) return;
    const overlayOpen = !(document.getElementById('overlay') as HTMLElement | null)?.hidden;
    const a = Game.GOLDEN_APPLE_TILE;
    const near = !overlayOpen && !this.goldenAppleTaken
      && this.tile.x === a.x && this.tile.y === a.y;
    if (btn.hidden === near) btn.hidden = !near;
  }

  /** Give Eve the golden apple (from your bag or a hand). Her favor
   * maxes to 10. Returns false if you do not have one. */
  giveEveGoldenApple(): boolean {
    const inBag = this.items.find((s) => s.id === 'goldenApple');
    if (inBag) {
      inBag.count -= 1;
      if (inBag.count <= 0) this.items.splice(this.items.indexOf(inBag), 1);
    } else if (this.hands.left?.id === 'goldenApple') {
      this.hands.left = null;
    } else if (this.hands.right?.id === 'goldenApple') {
      this.hands.right = null;
    } else {
      return false;
    }
    this.eve.favor = NPC_FAVOR_MAX;
    this.npcs = this.npcs.map((n) => (n.id === 'eve' ? { ...n, favor: this.eve.favor } : n));
    this.renderHands();
    this.renderMenuTab();
    return true;
  }

  /** True when you carry a golden apple (in the bag or a hand). */
  private hasGoldenApple(): boolean {
    return this.itemCount('goldenApple') > 0
      || this.hands.left?.id === 'goldenApple'
      || this.hands.right?.id === 'goldenApple';
  }

  /** True when you carry a berry (in the bag or a hand). */
  private hasBerry(): boolean {
    return this.itemCount('berry') > 0
      || this.hands.left?.id === 'berry'
      || this.hands.right?.id === 'berry';
  }

  /** Take one berry from your bag (first) or a hand. Returns false
   * if you do not have one. */
  private takeBerry(): boolean {
    const inBag = this.items.find((s) => s.id === 'berry');
    if (inBag) {
      inBag.count -= 1;
      if (inBag.count <= 0) this.items.splice(this.items.indexOf(inBag), 1);
    } else if (this.hands.left?.id === 'berry') {
      this.hands.left = null;
    } else if (this.hands.right?.id === 'berry') {
      this.hands.right = null;
    } else {
      return false;
    }
    this.renderHands();
    this.renderMenuTab();
    return true;
  }

  /** Give Eve a berry from her dialogue. Her hunger rises 15.
   * Returns false if you do not have one. */
  giveBerryToEve(): boolean {
    if (!this.takeBerry()) return false;
    this.eve.hunger = Math.min(100, this.eve.hunger + 15);
    setText('eve-greeting', 'A berry! Thank you — I was getting hungry.');
    this.syncNpcNeeds();
    const berryBtn = document.getElementById('eve-berry') as HTMLButtonElement | null;
    if (berryBtn) berryBtn.hidden = !this.hasBerry();
    return true;
  }

  /** Give your child a berry from their dialogue. Their hunger
   * rises 15. Returns false if you do not have one. */
  giveBerryToKid(): boolean {
    const kid = this.activeKid ?? this.kids[0];
    if (!kid || !this.takeBerry()) return false;
    kid.hunger = Math.min(100, kid.hunger + 15);
    setText('kid-greeting', 'A berry! Yummy. Thank you, Dad!');
    this.syncNpcNeeds();
    const berryBtn = document.getElementById('kid-berry') as HTMLButtonElement | null;
    if (berryBtn) berryBtn.hidden = !this.hasBerry();
    return true;
  }

  /** Take exactly one unit of an item from one place — the bag,
   * or one hand. Used by the give picker, so what you tap is
   * what leaves your inventory. Returns false if it is not there. */
  private takeOneFrom(source: 'bag' | 'left' | 'right', id: string): boolean {
    if (source === 'bag') {
      const stack = this.items.find((s) => s.id === id);
      if (!stack || stack.count < 1) return false;
      stack.count -= 1;
      if (stack.count <= 0) this.items = this.items.filter((s) => s !== stack);
      return true;
    }
    const h = this.hands[source];
    if (!h || h.id !== id || h.count < 1) return false;
    h.count -= 1;
    if (h.count <= 0) this.hands[source] = null;
    this.renderHands();
    return true;
  }

  /** Open the give picker for an NPC (Eve, or the kid whose
   * dialogue is open). Pick from your bag or a hand, then confirm. */
  private openGive(target: 'eve' | 'kid'): void {
    this.giveTarget = target;
    this.giveSelected = null;
    const npc = target === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    const name = target === 'eve' ? 'Eve' : (npc as Kid | undefined)?.name ?? 'your child';
    setText('give-title', `Give to ${name}`);
    this.renderGivePanel();
    this.showOverlayPanel('give');
  }

  /** Render the give picker: your two hands (tap one to give
   * from it) and your bag (tap a slot to give from it). */
  private renderGivePanel(): void {
    const handRow = (hand: 'left' | 'right', label: string) => {
      const s = this.hands[hand];
      const sel = this.giveSelected?.source === hand ? ' selected' : '';
      const inner = s ? `${Game.itemIcon(s.id)}<span class="bag-count">×${s.count}</span>` : 'Empty';
      return `<div class="bag-slot${sel}" data-give-hand="${hand}">${inner}</div>`;
    };
    const handsHtml = `<div class="tab-note">${this.giveTarget === 'eve' ? 'Eve' : 'Your child'} — tap a hand or a bag item, then Give.</div><div class="bag-grid">${handRow('left', 'Left')}${handRow('right', 'Right')}</div>`;
    const bagHtml = this.items.length === 0
      ? '<div class="tab-note">Your bag is empty.</div>'
      : `<div class="bag-grid">${this.items.map((it) => {
          const sel = this.giveSelected?.source === 'bag' && this.giveSelected.id === it.id ? ' selected' : '';
          return `<div class="bag-slot${sel}" data-give-bag="${it.id}">${Game.itemIcon(it.id)}<span class="bag-count">×${it.count}</span></div>`;
        }).join('')}</div>`;
    const selText = this.giveSelected
      ? `Giving: ${ITEM_DEFS[this.giveSelected.id]?.name ?? this.giveSelected.id} ×1`
      : 'Nothing selected.';
    const el = document.getElementById('give-hands-text');
    if (el) el.innerHTML = handsHtml;
    const bagEl = document.getElementById('give-bag');
    if (bagEl) bagEl.innerHTML = bagHtml;
    setText('give-selected-text', selText);
    const confirm = document.getElementById('give-confirm') as HTMLButtonElement | null;
    if (confirm) confirm.disabled = !this.giveSelected;
  }

  /** Give the picked item to the NPC: one unit, from the picked
   * source. Food is eaten on the spot, a full bottle is drunk
   * (the empty bottle comes back to you), a tool is held, and
   * anything else goes into what they carry. Returns false if
   * nothing is picked or the item is gone. */
  private confirmGive(): boolean {
    const target = this.giveTarget;
    const sel = this.giveSelected;
    if (!target || !sel) return false;
    const npc = target === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (!npc) return false;
    const id = sel.id;
    if (!this.takeOneFrom(sel.source, id)) return false;
    this.giveItemEffect(npc, target, id);
    this.syncNpcNeeds();
    this.syncWorkButtons();
    this.renderMenuTab();
    this.giveSelected = null;
    this.closeGive();
    return true;
  }

  /** What happens when an NPC receives one unit of an item.
   * Food is eaten on the spot, a full bottle is drunk (the empty
   * bottle comes back to you), a tool is held, and anything else
   * goes into what they carry. */
  private giveItemEffect(npc: { hunger: number; thirst: number; bottle?: 'empty' | 'full' | null; tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null; carried: ItemStack[] }, who: 'eve' | 'kid', id: string): void {
    const name = ITEM_DEFS[id]?.name ?? id;
    // Food: eaten right away. Soup gives the bowl back to you.
    const hungerGain = Game.itemHunger(id);
    if (hungerGain > 0) {
      npc.hunger = Math.min(100, npc.hunger + hungerGain);
      if (id === 'mushroomSoup') this.gainItem('woodBowl', 'Wooden Bowl', 1);
      this.giveThanks(who, `Thank you! That ${name.toLowerCase()} was just what I needed.`);
    } else if (id === 'waterBottleFull') {
      // Water: drunk right away (+20 thirst), and the empty
      // bottle comes back to your bag.
      npc.thirst = Math.min(100, npc.thirst + 20);
      this.gainItem('waterBottle', 'Wooden Water Bottle', 1);
      this.giveThanks(who, 'Ahh — water! Thank you, that helps a lot.');
    } else if (id === 'waterBottle') {
      // An empty bottle: they keep it and fill it themselves.
      npc.bottle = 'empty';
      this.giveThanks(who, 'A bottle — I can fill this at the river. Thank you!');
    } else if (id === 'woodAxe' || id === 'woodPickaxe' || id === 'scythe' || id === 'stoneHoe') {
      // A tool: they hold it (handing back the old one, if any).
      if (npc.tool) this.gainItem(npc.tool, ITEM_DEFS[npc.tool]?.name ?? npc.tool, 1);
      npc.tool = id;
      this.giveThanks(who, `A ${name.toLowerCase()}! I'll put it to work. Thank you!`);
    } else {
      // Anything else: into what they carry — they will deliver
      // it with the rest of their load.
      this.npcAddCarried(npc, id, name, 1);
      this.giveThanks(who, `Thank you! I'll carry this ${name.toLowerCase()} with me.`);
    }
  }

  /** After a gift, the NPC says thanks in their dialogue. */
  private giveThanks(target: 'eve' | 'kid', line: string): void {
    setText(target === 'eve' ? 'eve-greeting' : 'kid-greeting', line);
    const npc = target === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (npc) this.showToast(`${target === 'eve' ? 'Eve' : (npc as Kid).name} received it.`, false);
  }

  /** Close the give picker and go back to the NPC's dialogue. */
  private closeGive(): void {
    const target = this.giveTarget;
    this.giveTarget = null;
    this.giveSelected = null;
    if (target === 'kid' && (this.activeKid ?? this.kids[0])) this.showOverlayPanel('kid');
    else if (target === 'eve') this.showOverlayPanel('eve');
    else this.showOverlayPanel('menu');
  }

  /** Refresh the hunger / thirst / energy bars in the Eve and kid
   * dialogue panels from current state. */
  private syncNpcNeeds(): void {
    const setBar = (id: string, v: number) => {
      const el = document.getElementById(id) as HTMLElement | null;
      if (el) el.style.width = `${Math.max(0, Math.min(100, v))}%`;
    };
    const setTextById = (id: string, t: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = t;
    };
    setBar('eve-hunger-fill', this.eve.hunger);
    setBar('eve-thirst-fill', this.eve.thirst);
    setBar('eve-energy-fill', this.eve.energy);
    setTextById('eve-needs-text', this.npcNeedsText(this.eve));
    setTextById('eve-food-text', this.npcFoodText(this.eve));
    setTextById('eve-carried-text', this.npcCarriedText(this.eve));
    const kid = this.activeKid ?? this.kids[0];
    if (kid) {
      setBar('kid-hunger-fill', kid.hunger);
      setBar('kid-thirst-fill', kid.thirst);
      setBar('kid-energy-fill', kid.energy);
      setTextById('kid-needs-text', this.npcNeedsText(kid));
      setTextById('kid-food-text', this.npcFoodText(kid));
      setTextById('kid-carried-text', this.npcCarriedText(kid));
    }
  }

  /** One-line needs status for an NPC: what they need most right
   * now, or that they are content. */
  private npcNeedsText(npc: { hunger: number; thirst: number; energy: number; seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null }): string {
    // A mother on her way to feed a crying baby.
    if (npc.seekKind === 'baby') return 'Going to feed my crying baby. 🍼';
    // A crying baby — hungry and too young to find food itself.
    const asKid = npc as unknown as Kid;
    if (typeof asKid.bornTick === 'number' && this.kidStage(asKid) === 'Child' && npc.hunger < BABY_CRY_HUNGER) return 'Crying for food — Mom needs to come feed me! 😭';
    if (npc.seekKind === 'water') return 'Thirsty — off to find water.';
    if (npc.seekKind === 'bush') return 'Hungry — off to find a berry bush.';
    if (npc.seekKind === 'rest') return 'Tired — resting a while.';
    if (npc.thirst < NPC_NEED_LOW) return 'Thirsty.';
    if (npc.hunger < NPC_NEED_LOW) return 'Hungry.';
    if (npc.energy < NPC_REST_LOW) return 'Tired.';
    return 'Content.';
  }

  /** One-line work status for an NPC, for their dialogue panel. */
  private npcWorkText(npc: { work: 'wood' | 'berries' | 'stone' | null }): string {
    if (npc.work === 'wood') return 'Working: chopping wood for you. 🪓';
    if (npc.work === 'berries') return 'Working: gathering berries for you. 🫐';
    if (npc.work === 'stone') return 'Working: mining stone for you. ⛏️';
    return 'No work assigned.';
  }

  /** What an NPC is thinking, from what they are doing or need
   * right now — the text for their thought bubble. `warn` marks
   * a low-need warning (a red bubble). A baby babbles. */
  private npcThought(npc: { hunger: number; thirst: number; energy: number; seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null; work: 'wood' | 'berries' | 'stone' | null }, self: 'eve' | 'kid'): { text: string; warn: boolean } {
    if (self === 'kid' && this.isBaby(npc as Kid)) {
      const babbles = ['Goo!', 'Baba!', '*giggles*', 'Gaga!', 'Mama!'];
      return { text: babbles[Math.floor(Math.random() * babbles.length)], warn: false };
    }
    if (npc.seekKind === 'baby') return { text: 'My baby needs me! 🍼', warn: false };
    if (npc.seekKind === 'water') return { text: 'So thirsty… 💧', warn: true };
    if (npc.seekKind === 'well') return { text: 'Off to the well 💧', warn: true };
    if (npc.seekKind === 'bush') return { text: 'Hungry… berries? 🫐', warn: true };
    if (npc.seekKind === 'mushroom') return { text: 'Hungry… mushrooms? 🍄', warn: true };
    if (npc.seekKind === 'rest') return { text: 'So tired… 😴', warn: false };
    if (npc.work === 'wood') return { text: 'Chopping wood 🪓', warn: false };
    if (npc.work === 'berries') return { text: 'Gathering berries 🫐', warn: false };
    if (npc.work === 'stone') return { text: 'Mining stone ⛏️', warn: false };
    if (npc.hunger < NPC_NEED_LOW) return { text: 'Hungry…', warn: true };
    if (npc.thirst < NPC_NEED_LOW) return { text: 'Thirsty…', warn: true };
    if (npc.energy < NPC_REST_LOW) return { text: 'Tired…', warn: false };
    const idle = ['Nice day ☀️', 'The valley is quiet…', 'I love it here', 'What a day!', 'Hmm…', 'La la la…'];
    return { text: idle[Math.floor(Math.random() * idle.length)], warn: false };
  }

  /** Now and then an NPC thinks out loud: a bubble above their
   * head for a few seconds, showing what they are doing or need.
   * About an 8% chance per tick per NPC when nothing is showing. */
  private tickThoughts(): void {
    const now = performance.now();
    const maybe = (npc: { thoughtUntil?: number; thoughtText?: string; thoughtWarn?: boolean; hunger: number; thirst: number; energy: number; seekKind: 'water' | 'bush' | 'mushroom' | 'well' | 'rest' | 'baby' | 'sleep' | null; work: 'wood' | 'berries' | 'stone' | null }, self: 'eve' | 'kid') => {
      if ((npc.thoughtUntil ?? 0) > now) return;
      if (Math.random() >= 0.08) return;
      const t = this.npcThought(npc, self);
      npc.thoughtUntil = now + 3000;
      npc.thoughtText = t.text;
      npc.thoughtWarn = t.warn;
    };
    maybe(this.eve, 'eve');
    for (const k of this.kids) maybe(k, 'kid');
  }

  /** Low food and water warnings, once per dip: yours (a toast
   * and the red HUD line), and each NPC's (a toast — their head
   * icon and red thought bubble carry the visual side). The
   * warning resets once the need recovers, so it can fire again
   * next time they run low. */
  private tickNeedsWarnings(): void {
    if (this.hunger < PLAYER_NEED_LOW && !this.playerWarnedHunger) {
      this.playerWarnedHunger = true;
      this.showToast('You are hungry — eat something!', true);
    } else if (this.hunger >= PLAYER_NEED_LOW + 10) this.playerWarnedHunger = false;
    if (this.thirst < PLAYER_NEED_LOW && !this.playerWarnedThirst) {
      this.playerWarnedThirst = true;
      this.showToast('You are thirsty — drink something!', true);
    } else if (this.thirst >= PLAYER_NEED_LOW + 10) this.playerWarnedThirst = false;
    const warnNpc = (npc: { hunger: number; thirst: number; warnedHunger?: boolean; warnedThirst?: boolean }, name: string) => {
      if (npc.hunger < NPC_NEED_LOW && !npc.warnedHunger) {
        npc.warnedHunger = true;
        this.showToast(`${name} is hungry!`, true);
      } else if (npc.hunger >= NPC_NEED_LOW + 10) npc.warnedHunger = false;
      if (npc.thirst < NPC_NEED_LOW && !npc.warnedThirst) {
        npc.warnedThirst = true;
        this.showToast(`${name} is thirsty!`, true);
      } else if (npc.thirst >= NPC_NEED_LOW + 10) npc.warnedThirst = false;
    };
    warnNpc(this.eve, 'Eve');
    for (const k of this.kids) warnNpc(k, k.name);
  }

  /** A thought bubble over an NPC's head: a rounded bubble with
   * their thought in it, red-tinted when it is a low-need
   * warning. (cx, top) is the centre/top of their figure. */
  private drawThoughtBubble(ctx: CanvasRenderingContext2D, cx: number, top: number, text: string, warn: boolean): void {
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    // The bubble is sized from the measured text — but iOS
    // under-measures emoji (a sun or a mushroom renders wider
    // than measureText says), so the padding is generous: 11px
    // a side plus a few extra for the emoji, or the tail of the
    // thought clips out of the bubble.
    const w = Math.ceil(ctx.measureText(text).width) + 26;
    const h = 18;
    const x = cx - w / 2;
    const y = top - 46;
    ctx.fillStyle = warn ? 'rgba(255, 220, 210, 0.95)' : 'rgba(255, 255, 255, 0.95)';
    ctx.strokeStyle = warn ? '#c83c3c' : '#888';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 8);
    ctx.fill();
    ctx.stroke();
    // The little tail pointing down at their head.
    ctx.beginPath();
    ctx.moveTo(cx - 4, y + h - 1);
    ctx.lineTo(cx + 4, y + h - 1);
    ctx.lineTo(cx, y + h + 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = warn ? '#a02020' : '#222';
    ctx.fillText(text, cx, y + 13);
  }

  /** Everything that floats above an NPC's head: their thought
   * bubble (when one is showing), and a low-need icon — 🍖 when
   * hungry, 💧 when thirsty — so you can see at a glance who
   * needs food or water. `crying` is set for a baby already
   * showing its 😭 (the cry face IS the hunger icon there). */
  private drawNpcOverhead(ctx: CanvasRenderingContext2D, cx: number, top: number, npc: { hunger: number; thirst: number; thoughtUntil?: number; thoughtText?: string; thoughtWarn?: boolean }, crying = false): void {
    const now = performance.now();
    if ((npc.thoughtUntil ?? 0) > now && npc.thoughtText) {
      this.drawThoughtBubble(ctx, cx, top, npc.thoughtText, npc.thoughtWarn ?? false);
    }
    const hungry = npc.hunger < NPC_NEED_LOW && !crying;
    const thirsty = npc.thirst < NPC_NEED_LOW;
    if (!hungry && !thirsty) return;
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    if (hungry && thirsty) {
      ctx.fillText('🍖', cx - 9, top - 20);
      ctx.fillText('💧', cx + 9, top - 20);
    } else if (hungry) {
      ctx.fillText('🍖', cx, top - 20);
    } else {
      ctx.fillText('💧', crying ? cx + 12 : cx, top - 20);
    }
  }

  /** How much weight an NPC is carrying right now. */
  private npcCarriedWeight(npc: { carried: ItemStack[] }): number {
    return npc.carried.reduce((n, s) => n + Game.stackWeight(s), 0);
  }

  /** Add gathered items to what an NPC is carrying. */
  private npcAddCarried(npc: { carried: ItemStack[] }, id: string, name: string, n: number): void {
    if (n <= 0) return;
    const stack = npc.carried.find((s) => s.id === id);
    if (stack) stack.count += n;
    else npc.carried.push({ id, name, count: n });
  }

  /** An NPC makes a tool: if they hold no tool and have gathered
   * 5 wood, they turn it into a wood axe (4 wood for the axe, 1
   * wood cut into 2 sticks) and hold it — then they chop twice as
   * fast. Returns true if they made one. They do not make one
   * when they are already carrying enough to store (at the
   * deposit threshold) — storing comes first then. */
  private npcMaybeMakeTool(npc: { carried: ItemStack[]; tool?: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null }): boolean {
    if (npc.tool) return false;
    if (this.npcCarriedWeight(npc) >= NPC_DEPOSIT_AT) return false;
    const wood = npc.carried.find((s) => s.id === 'wood');
    if (!wood || wood.count < 5) return false;
    wood.count -= 5;
    if (wood.count === 0) npc.carried = npc.carried.filter((s) => s.id !== 'wood');
    npc.tool = 'woodAxe';
    return true;
  }

  /** Take `n` of an item out of what an NPC is carrying. Returns
   * false if they do not have that many. */
  private npcTakeCarried(npc: { carried: ItemStack[] }, id: string, n: number): boolean {
    const stack = npc.carried.find((s) => s.id === id);
    if (!stack || stack.count < n) return false;
    stack.count -= n;
    if (stack.count === 0) npc.carried = npc.carried.filter((s) => s.id !== id);
    return true;
  }

  /** Take `n` sticks out of what an NPC is carrying, cutting wood
   * into sticks (1 wood = 2 sticks) when they are short. Returns
   * false if they cannot make that many. */
  private npcTakeSticks(npc: { carried: ItemStack[] }, n: number): boolean {
    let have = npc.carried.find((s) => s.id === 'stick')?.count ?? 0;
    if (have >= n) return this.npcTakeCarried(npc, 'stick', n);
    const need = n - have;
    const woodNeeded = Math.ceil(need / 2);
    const wood = npc.carried.find((s) => s.id === 'wood');
    if (!wood || wood.count < woodNeeded) return false;
    if (have > 0) this.npcTakeCarried(npc, 'stick', have);
    this.npcTakeCarried(npc, 'wood', woodNeeded);
    return true;
  }

  /** An NPC crafts a specific tool from what they are carrying and
   * holds it — the old tool, if any, goes back into what they
   * carry (so it is not lost, and gets delivered like the rest).
   * Returns false if they do not have the materials. */
  private npcCraftTool(npc: { carried: ItemStack[]; tool?: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null }, tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe'): boolean {
    if (npc.tool === tool) return true;
    const needs = tool === 'woodAxe' ? { wood: 4, stick: 2 }
      : tool === 'woodPickaxe' ? { wood: 3, stick: 2 }
      : tool === 'scythe' ? { stone: 3, stick: 3 }
      : { stone: 2, stick: 3 };
    // Check materials first (so a half-made tool never happens).
    const wood = npc.carried.find((s) => s.id === 'wood')?.count ?? 0;
    const sticks = npc.carried.find((s) => s.id === 'stick')?.count ?? 0;
    const stone = npc.carried.find((s) => s.id === 'stone')?.count ?? 0;
    const stickNeed = needs.stick;
    const woodForSticks = Math.max(0, Math.ceil((stickNeed - sticks) / 2));
    const woodNeed = (needs.wood ?? 0) + woodForSticks;
    if (wood < woodNeed || stone < (needs.stone ?? 0)) return false;
    if (needs.wood) this.npcTakeCarried(npc, 'wood', needs.wood);
    if (needs.stone) this.npcTakeCarried(npc, 'stone', needs.stone);
    this.npcTakeSticks(npc, stickNeed);
    if (npc.tool) this.npcAddCarried(npc, npc.tool, ITEM_DEFS[npc.tool]?.name ?? npc.tool, 1);
    npc.tool = tool;
    return true;
  }

  /** An NPC makes a wooden water bottle from 2 carried wood, if
   * they do not already have one. Returns true if they made one. */
  private npcMaybeMakeBottle(npc: { carried: ItemStack[]; bottle?: 'empty' | 'full' | null }): boolean {
    if (npc.bottle) return false;
    // A full load goes to the chest first — a bottle is made from
    // spare wood, never by eating into a load that is about to be
    // delivered (same guard as the tool-maker).
    if (this.npcCarriedWeight(npc) >= NPC_DEPOSIT_AT) return false;
    if (!this.npcTakeCarried(npc, 'wood', 2)) return false;
    npc.bottle = 'empty';
    return true;
  }

  /** An NPC gathers something while working. It goes into what they
   * are carrying. If there is a chest in the world, they will store
   * it there when they get near their weight limit (see
   * wanderNpc). If there is no chest at all, it goes straight to
   * you instead, so work still pays without a chest. */
  /** What an NPC gathers goes into their own inventory (what they
   * carry) and stays there until they bring it to you, store it in
   * a chest, or set it down on the ground near home. It never
   * jumps straight into your bag. */
  private npcGather(npc: { carried: ItemStack[] }, id: string, name: string, n: number): void {
    this.npcAddCarried(npc, id, name, n);
  }

  /** Move everything an NPC is carrying into a chest. */
  private npcDepositInto(npc: { carried: ItemStack[] }, chest: { items: ItemStack[] }): void {
    for (const s of npc.carried) this.storeInChest(chest, s.id, s.name, s.count);
    npc.carried = [];
  }

  /** The nearest chest to an NPC, and a walkable tile beside it to
   * stand on while storing. Null if there is no chest, or no way
   * to stand by one. */
  private npcChestSpot(npc: { tile: Vec }, self: 'eve' | 'kid'): { chest: { x: number; y: number; items: ItemStack[] }; spot: Vec } | null {
    // Only a chest near their own home counts — a settler does
    // not walk forty tiles back to Hollowvale to store wood.
    const home = this.homeCenterFor(npc, self);
    let best: { x: number; y: number; items: ItemStack[] } | null = null;
    let bestDist = Infinity;
    for (const c of this.placedChests) {
      if (Math.max(Math.abs(c.x - home.x), Math.abs(c.y - home.y)) > NPC_HOME_RADIUS) continue;
      const d = Math.abs(c.x - npc.tile.x) + Math.abs(c.y - npc.tile.y);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    const chest = best;
    if (!chest) return null;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = chest.x + dx, y = chest.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { chest, spot: { x, y } };
    }
    return null;
  }

  /** The pile of items lying on this tile, if any. */
  private groundItemAt(x: number, y: number): { id: string; name: string; count: number; x: number; y: number } | null {
    return this.groundItems.find((g) => g.x === x && g.y === y) ?? null;
  }

  /** Set items down on the ground on a tile. Piles of the same
   * thing on the same tile stack together. */
  private dropGroundItem(id: string, name: string, count: number, x: number, y: number): void {
    const pile = this.groundItemAt(x, y);
    if (pile && pile.id === id) pile.count += count;
    else this.groundItems.push({ id, name, count, x, y });
  }

  /** Drop a bag stack on the ground beside you — the whole stack,
   * as a ground pile you can tap to pick back up (within 2 tiles),
   * like any pile. Returns false if the bag does not hold it. */
  private dropBagItem(id: string): boolean {
    const it = this.items.find((s) => s.id === id);
    if (!it) return false;
    this.items = this.items.filter((s) => s !== it);
    if (this.selectedBagItem === id) this.selectedBagItem = null;
    const spot = this.findFreeTileNear(this.tile) ?? { ...this.tile };
    this.dropGroundItem(it.id, it.name, it.count, spot.x, spot.y);
    return true;
  }

  /** Pick up the pile lying on this tile. Returns true if there
   * was one. */
  private pickUpGroundItem(x: number, y: number): boolean {
    const pile = this.groundItemAt(x, y);
    if (!pile) return false;
    this.gainItem(pile.id, pile.name, pile.count);
    this.groundItems = this.groundItems.filter((g) => g !== pile);
    return true;
  }

  /** A walkable tile beside you, so an NPC can walk up and hand
   * you what they carry. Null if there is no way to stand by you. */
  private npcPlayerSpot(npc: { tile: Vec }, self: 'eve' | 'kid'): Vec | null {
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const x = this.tile.x + dx, y = this.tile.y + dy;
      if (this.isWalkableForNpc(x, y, self, npc)) return { x, y };
    }
    return null;
  }

  /** Hand everything an NPC is carrying to you. */
  private npcHandToPlayer(npc: { carried: ItemStack[] }): void {
    for (const s of npc.carried) this.gainItem(s.id, s.name, s.count);
    npc.carried = [];
  }

  /** Set everything an NPC is carrying down on the ground near
   * home, one pile per kind, on free tiles by the family centre —
   * so you find it when you come back. */
  private npcDropGround(npc: { carried: ItemStack[] }, self: 'eve' | 'kid' = 'eve'): void {
    const home = this.homeCenterFor(npc, self);
    for (const s of npc.carried) {
      const spot = this.findFreeTileNear(home) ?? home;
      this.dropGroundItem(s.id, s.name, s.count, spot.x, spot.y);
    }
    npc.carried = [];
  }

  /** One line for the dialogue: what this NPC is carrying. */
  private npcCarriedText(npc: { carried: ItemStack[] }): string {
    if (npc.carried.length === 0) return 'Carrying nothing.';
    return 'Carrying: ' + npc.carried.map((s) => `${s.count} ${s.name}`).join(', ') + '.';
  }

  /** What food an NPC is carrying, so you can see at a glance
   * whether they have anything to eat — "Food: 2 Berry, 1 Bread"
   * or "Food: none." (Their hunger bar is above; this is what
   * is in their pockets.) */
  private npcFoodText(npc: { carried: ItemStack[] }): string {
    const food = npc.carried.filter((s) => (Game.itemHunger(s.id) ?? 0) > 0);
    if (food.length === 0) return 'Food: none.';
    return 'Food: ' + food.map((s) => `${s.count} ${s.name}`).join(', ') + '.';
  }

  // ---- Farming: mushrooms, grass, dirt patches, wheat, water ----

  /** The dirt patch on this tile, if any. */
  private dirtPatchAt(x: number, y: number): { x: number; y: number; crop: { plantedTick: number } | null } | null {
    return this.dirtPatches.find((d) => d.x === x && d.y === y) ?? null;
  }

  /** Can this grass tile be tilled into a dirt patch? It must be
   * plain grass (not water, tree, boulder, bush, tuft, flower,
   * mushroom, or already a patch, bed, table, chest, wall, plank,
   * well or building) and nobody may be standing on it. */
  private canTillAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y) || World.isBush(x, y) || World.isTuft(x, y) || World.isFlower(x, y) || World.isMushroom(x, y)) return false;
    if (this.dirtPatchAt(x, y) || this.isPlacedBed(x, y) || this.isPlacedTable(x, y) || this.isPlacedChest(x, y) || this.isPlacedWall(x, y) || this.isPlacedPlank(x, y) || this.isPlacedWell(x, y) || this.isBuildingTile(x, y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    return true;
  }

  /** Till this grass tile into a lumpy brown dirt patch. Returns
   * false if it cannot be tilled. */
  private tillAt(x: number, y: number): boolean {
    if (!this.canTillAt(x, y)) return false;
    this.dirtPatches.push({ x, y, crop: null });
    return true;
  }

  /** Growth stage of the wheat on a dirt patch: 0 = a small green
   * sprout, 1 = growing tall, 2 = ripe and yellow. Null when there
   * is no crop. */
  private wheatStageAt(patch: { crop: { plantedTick: number } | null }): 0 | 1 | 2 | null {
    if (!patch.crop) return null;
    const age = this.clock.tick - patch.crop.plantedTick;
    if (age < WHEAT_GROW_TICKS / 2) return 0;
    if (age < WHEAT_GROW_TICKS) return 1;
    return 2;
  }

  /** Plant a wheat seed on an empty dirt patch. Consumes one wheat
   * seed from your bag or hands. Returns false if there is no
   * empty patch or no seed. */
  private plantWheatAt(x: number, y: number): boolean {
    const patch = this.dirtPatchAt(x, y);
    if (!patch || patch.crop) return false;
    if (!this.takeItem('wheatSeed', 1)) return false;
    patch.crop = { plantedTick: this.clock.tick };
    return true;
  }

  /** Harvest the ripe wheat on a dirt patch with a scythe: 2 wheat,
   * and the patch is empty again for the next planting. Returns
   * false if the wheat is not ripe yet. */
  private harvestWheatAt(x: number, y: number): boolean {
    const patch = this.dirtPatchAt(x, y);
    if (!patch || this.wheatStageAt(patch) !== 2) return false;
    patch.crop = null;
    this.gainItem('wheat', 'Wheat', 2);
    return true;
  }

  /** Cut a grass tuft with a scythe: the tuft disappears and you
   * get 1 grass seed and 1 wheat seed. Returns false if there is
   * no tuft there. */
  private cutGrassAt(x: number, y: number): boolean {
    if (!World.cutTuft(x, y)) return false;
    this.gainItem('grassSeed', 'Grass Seed', 1);
    this.gainItem('wheatSeed', 'Wheat Seed', 1);
    return true;
  }

  /** Pick the mushroom on this tile — but only into an empty
   * hand. Tap a mushroom with a free hand and it goes into that
   * hand; with both hands full it stays where it is. Returns
   * false if there is no mushroom there, or no empty hand. */
  private gatherMushroom(x: number, y: number, intoHand?: 'left' | 'right'): boolean {
    if (!World.isMushroom(x, y)) return false;
    // Mushrooms stack in a hand — one tap adds one more to the
    // stack, never two at a time. A named hand (tapping its slot)
    // stacks there when it already holds mushrooms, or takes the
    // first one when it is empty. Otherwise the mushroom stacks
    // onto a hand that already has some, then an empty hand, then
    // the bag — a tap should pick it up, not silently do nothing.
    let hand: 'left' | 'right' | null = null;
    if (intoHand) {
      if (this.hands[intoHand]?.id === 'mushroom') hand = intoHand;
      else if (!this.hands[intoHand]) hand = intoHand;
    }
    if (!hand) {
      if (this.hands.left?.id === 'mushroom') hand = 'left';
      else if (this.hands.right?.id === 'mushroom') hand = 'right';
      else if (!this.hands.left) hand = 'left';
      else if (!this.hands.right) hand = 'right';
    }
    if (!World.pickMushroom(x, y)) return false;
    if (hand) {
      const cur = this.hands[hand];
      if (cur?.id === 'mushroom') cur.count += 1;
      else this.hands[hand] = { id: 'mushroom', name: 'Mushroom', count: 1 };
      this.renderHands();
    } else {
      this.addItem('mushroom', 'Mushroom', 1);
      this.showToast('Mushroom went to your bag — both hands were full.', false);
    }
    return true;
  }

  /** The nearest mushroom to the player (own tile first, then
   * the ring around it, out to 2 tiles — the same reach as
   * tapping one on the canvas). Null when there is none near. */
  private mushroomNearPlayer(): { x: number; y: number } | null {
    for (let r = 0; r <= 2; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = this.tile.x + dx, y = this.tile.y + dy;
          if (World.isMushroom(x, y)) return { x, y };
        }
      }
    }
    return null;
  }

  /** A mushroom pile you dropped, near the player (own tile
   * first, out to 2 tiles). A dropped mushroom is a ground pile,
   * not a wild one, so the hand button has to look for it too. */
  private mushroomPileNearPlayer(): { id: string; name: string; count: number; x: number; y: number } | null {
    for (let r = 0; r <= 2; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const pile = this.groundItemAt(this.tile.x + dx, this.tile.y + dy);
          if (pile && pile.id === 'mushroom') return pile;
        }
      }
    }
    return null;
  }

  /** Pick up a mushroom near the player into a hand — a wild
   * one first, then a pile you dropped. One tap, one pickup. */
  private pickUpMushroomNear(hand: 'left' | 'right'): boolean {
    const near = this.mushroomNearPlayer();
    if (near && this.gatherMushroom(near.x, near.y, hand)) return true;
    const pile = this.mushroomPileNearPlayer();
    if (pile && this.gatherMushroomPile(pile, hand)) return true;
    return false;
  }

  /** Pick up a dropped mushroom pile into a hand — it stacks
   * onto mushrooms already there, or fills an empty hand. One
   * tap takes the whole pile. */
  private gatherMushroomPile(pile: { id: string; name: string; count: number; x: number; y: number }, intoHand: 'left' | 'right'): boolean {
    let hand: 'left' | 'right' | null = null;
    if (this.hands[intoHand]?.id === 'mushroom') hand = intoHand;
    else if (!this.hands[intoHand]) hand = intoHand;
    if (!hand) {
      if (this.hands.left?.id === 'mushroom') hand = 'left';
      else if (this.hands.right?.id === 'mushroom') hand = 'right';
      else if (!this.hands.left) hand = 'left';
      else if (!this.hands.right) hand = 'right';
    }
    if (!hand) return false;
    const cur = this.hands[hand];
    if (cur?.id === 'mushroom') cur.count += pile.count;
    else this.hands[hand] = { id: 'mushroom', name: 'Mushroom', count: pile.count };
    this.groundItems = this.groundItems.filter((g) => g !== pile);
    this.renderHands();
    return true;
  }

  /** The nearest mushroom to a tile, within the given range
   * (Chebyshev). Null if there is none. */
  private findNearestMushroom(x: number, y: number, range = 20): Vec | null {
    let best: Vec | null = null;
    let bestD = Infinity;
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const tx = x + dx, ty = y + dy;
        if (!World.isMushroom(tx, ty)) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (d < bestD) { bestD = d; best = { x: tx, y: ty }; }
      }
    }
    return best;
  }

  /** The nearest dirt patch to a tile that is empty (no crop), or
   * ripe (ready to harvest), within the given range. */
  private findNearestDirtPatch(x: number, y: number, ripe: boolean, range = 20): { x: number; y: number; crop: { plantedTick: number } | null } | null {
    let best: { x: number; y: number; crop: { plantedTick: number } | null } | null = null;
    let bestD = Infinity;
    for (const d of this.dirtPatches) {
      const isRipe = this.wheatStageAt(d) === 2;
      if (ripe !== isRipe) continue;
      if (!ripe && d.crop) continue;
      const dist = Math.max(Math.abs(d.x - x), Math.abs(d.y - y));
      if (dist <= range && dist < bestD) { bestD = dist; best = d; }
    }
    return best;
  }

  /** Is there a well on this tile? */
  private isPlacedWell(x: number, y: number): boolean {
    return this.placedWells.some((w) => w.x === x && w.y === y);
  }

  /** Can a well go on this tile? Same rules as a chest or table.
   * A well can stand on a plank floor, like any object. */
  private canPlaceWellAt(x: number, y: number): boolean {
    if (World.isWater(x, y) || World.isTree(x, y) || World.isBoulder(x, y)) return false;
    if (World.isSapling(x, y)) return false;
    if (this.isGroundClutter(x, y)) return false;
    if (x === this.eve.tile.x && y === this.eve.tile.y) return false;
    if (this.kids.some((k) => x === k.tile.x && y === k.tile.y)) return false;
    if (x === this.tile.x && y === this.tile.y) return false;
    if (!this.goldenAppleTaken && x === Game.GOLDEN_APPLE_TILE.x && y === Game.GOLDEN_APPLE_TILE.y) return false;
    if (this.isPlacedBed(x, y)) return false;
    if (this.isPlacedTable(x, y)) return false;
    if (this.isPlacedChest(x, y)) return false;
    if (this.isPlacedWall(x, y)) return false;
    if (this.isPlacedWell(x, y)) return false;
    if (this.dirtPatchAt(x, y)) return false;
    if (this.isBuildingTile(x, y)) return false;
    return true;
  }

  /** Place a well on this tile (from a hand holding one). */
  private placeWellAt(x: number, y: number): boolean {
    const h = this.heldPlaceableHand();
    if (!h || h.item !== 'waterWell') return false;
    if (!this.canPlaceWellAt(x, y)) return false;
    const stack = this.hands[h.hand];
    if (!stack) return false;
    stack.count -= 1;
    if (stack.count === 0) this.hands[h.hand] = null;
    this.placedWells.push({ x, y });
    this.renderHands();
    return true;
  }

  /** Remove the placed object on this tile with a hammer, and put
   * it back in your inventory — a bed, a table, a chest, a wall,
   * a well, a plank, or a building (which comes back as its
   * blueprint). A chest spills what is inside onto the ground
   * first, so nothing is lost. Returns false when there is
   * nothing on the tile to remove. */
  private removePlacedAt(tx: number, ty: number): boolean {
    const found = this.buildingAt(tx, ty);
    if (found) {
      this.placedBuildings = this.placedBuildings.filter((x) => x !== found.b);
      this.gainItem(blueprintId(found.b.id), `${found.def.name} Blueprint`, 1);
      return true;
    }
    const bed = this.placedBeds.findIndex((p) => p.x === tx && p.y === ty);
    if (bed >= 0) { this.placedBeds.splice(bed, 1); this.gainItem('bed', ITEM_DEFS.bed?.name ?? 'Bed', 1); return true; }
    const table = this.placedTables.findIndex((p) => p.x === tx && p.y === ty);
    if (table >= 0) { this.placedTables.splice(table, 1); this.gainItem('craftingTable', ITEM_DEFS.craftingTable?.name ?? 'Crafting Table', 1); return true; }
    const chest = this.placedChests.findIndex((c) => c.x === tx && c.y === ty);
    if (chest >= 0) {
      const c = this.placedChests[chest];
      for (const s of c.items) this.dropGroundItem(s.id, s.name, s.count, tx, ty);
      this.placedChests.splice(chest, 1);
      this.gainItem('chest', ITEM_DEFS.chest?.name ?? 'Chest', 1);
      return true;
    }
    const wall = this.placedWalls.findIndex((p) => p.x === tx && p.y === ty);
    if (wall >= 0) { this.placedWalls.splice(wall, 1); this.gainItem('wall', ITEM_DEFS.wall?.name ?? 'Wall', 1); return true; }
    const well = this.placedWells.findIndex((p) => p.x === tx && p.y === ty);
    if (well >= 0) { this.placedWells.splice(well, 1); this.gainItem('waterWell', ITEM_DEFS.waterWell?.name ?? 'Well', 1); return true; }
    const plank = this.placedPlanks.findIndex((p) => p.x === tx && p.y === ty);
    if (plank >= 0) { this.placedPlanks.splice(plank, 1); this.gainItem('plank', ITEM_DEFS.plank?.name ?? 'Wood Plank', 1); return true; }
    return false;
  }

  /** Fill an empty wooden water bottle from a river tile or a well.
   * The bottle must be in a hand; it becomes a full bottle. */
  private fillBottleAt(x: number, y: number): boolean {
    const isWaterHere = World.isWater(x, y) || this.isPlacedWell(x, y);
    if (!isWaterHere) return false;
    for (const hand of ['left', 'right'] as const) {
      if (this.hands[hand]?.id === 'waterBottle') {
        this.hands[hand] = { id: 'waterBottleFull', name: 'Wooden Water Bottle (Full)', count: this.hands[hand]!.count };
        this.renderHands();
        return true;
      }
    }
    return false;
  }

  /** Drink from a full wooden water bottle in a hand: +20 thirst,
   * and the bottle is empty again. */
  private drinkBottle(): boolean {
    for (const hand of ['left', 'right'] as const) {
      if (this.hands[hand]?.id === 'waterBottleFull') {
        this.thirst = Math.min(100, this.thirst + 20);
        this.hands[hand] = { id: 'waterBottle', name: 'Wooden Water Bottle', count: this.hands[hand]!.count };
        this.renderHands();
        this.updateHud();
        return true;
      }
    }
    return false;
  }

  /** Drink straight from a well: +20 thirst. */
  private drinkFromWell(x: number, y: number): boolean {
    if (!this.isPlacedWell(x, y)) return false;
    this.thirst = Math.min(100, this.thirst + 20);
    this.updateHud();
    return true;
  }

  /** Assign work to Eve or your child: 'wood' (chop the nearest
   * tree, the log goes to you) or 'berries' (gather from the
   * nearest bush, the berry goes to you). They keep the assignment
   * until you stop it; needs still come first. */
  assignWork(who: 'eve' | 'kid', work: 'wood' | 'berries' | 'stone'): boolean {
    const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (!npc) return false;
    // Young kids do not work — only a grown kid (an Adult) takes
    // a job, like Eve.
    if (who === 'kid' && !this.npcCanWork(npc, 'kid')) return false;
    npc.work = work;
    npc.workTarget = null;
    npc.wanderTarget = null;
    this.syncWorkButtons();
    return true;
  }

  /** Stop an NPC's assigned work. They drop what they were doing
   * and resume their regular behavior (wandering, eating, drinking,
   * resting). */
  stopWork(who: 'eve' | 'kid'): boolean {
    const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (!npc) return false;
    npc.work = null;
    npc.workTarget = null;
    npc.wanderTarget = null;
    this.syncWorkButtons();
    return true;
  }

  /** Give a wooden tool to Eve or your child. The tool comes out of
   * your own inventory (bag first, then hands) and becomes theirs —
   * they visibly hold it from then on, and they work twice as fast
   * with it (an axe fells a tree in 2 chops, a pickaxe breaks a
   * boulder in 2 hits). If they already hold a tool, it comes back
   * to you first. Returns false if you do not have that tool. */
  giveTool(who: 'eve' | 'kid', tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe'): boolean {
    const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (!npc) return false;
    if (this.countOf(tool) < 1) return false;
    // Take the new tool out of your inventory.
    this.takeItem(tool, 1);
    // Hand back whatever they were holding.
    if (npc.tool) this.gainItem(npc.tool, ITEM_DEFS[npc.tool]?.name ?? npc.tool, 1);
    npc.tool = tool;
    this.syncWorkButtons();
    return true;
  }

  /** Take a tool back from Eve or your child. It goes into your
   * inventory and they stop holding it. Returns false if they hold
   * nothing. */
  takeTool(who: 'eve' | 'kid'): boolean {
    const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
    if (!npc || !npc.tool) return false;
    this.gainItem(npc.tool, ITEM_DEFS[npc.tool]?.name ?? npc.tool, 1);
    npc.tool = null;
    this.syncWorkButtons();
    return true;
  }

  /** Remove `n` of an item from your inventory (bag first, then
   * hands). Returns false if you do not have enough. */
  private takeItem(id: string, n: number): boolean {
    if (this.countOf(id) < n) return false;
    let left = n;
    const bag = this.items.find((s) => s.id === id);
    if (bag) {
      const take = Math.min(bag.count, left);
      bag.count -= take; left -= take;
      if (bag.count === 0) this.items = this.items.filter((s) => s !== bag);
    }
    for (const hand of ['left', 'right'] as const) {
      if (left === 0) break;
      const h = this.hands[hand];
      if (h?.id === id) {
        const take = Math.min(h.count, left);
        h.count -= take; left -= take;
        if (h.count === 0) this.hands[hand] = null;
      }
    }
    this.renderHands();
    return left === 0;
  }

  /** Refresh the work buttons and status lines in both dialogue
   * panels, plus your child's growth line. The Stop button only
   * shows while that NPC has work assigned. */
  private syncWorkButtons(): void {
    const setTextById = (id: string, t: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = t;
    };
    const setHidden = (id: string, hidden: boolean) => {
      const el = document.getElementById(id) as HTMLButtonElement | null;
      if (el) el.hidden = hidden;
    };
    setTextById('eve-work-text', this.npcWorkText(this.eve));
    setHidden('eve-work-stop', !this.eve.work);
    // Tools: what Eve holds, and which of yours you can give her.
    // A tool is only shown (and only works) once it is really hers.
    setTextById('eve-tool-text', this.npcToolText(this.eve, 'She'));
    setHidden('eve-give-axe', this.eve.tool === 'woodAxe' || this.countOf('woodAxe') < 1);
    setHidden('eve-give-pickaxe', this.eve.tool === 'woodPickaxe' || this.countOf('woodPickaxe') < 1);
    setHidden('eve-give-scythe', this.eve.tool === 'scythe' || this.countOf('scythe') < 1);
    setHidden('eve-give-hoe', this.eve.tool === 'stoneHoe' || this.countOf('stoneHoe') < 1);
    setHidden('eve-take-tool', !this.eve.tool);
    const kid = this.activeKid ?? this.kids[0];
    if (kid) {
      // Work and tools are for grown kids only. A young kid does
      // not work — they stay close to Mom — so the buttons hide
      // and the line says so.
      const canWork = this.npcCanWork(kid, 'kid');
      setTextById('kid-work-text', canWork ? this.npcWorkText(kid) : 'Too young to work — they stay close to Mom.');
      setHidden('kid-work-wood', !canWork);
      setHidden('kid-work-berries', !canWork);
      setHidden('kid-work-stone', !canWork);
      setHidden('kid-work-stop', !kid.work);
      setTextById('kid-tool-text', this.npcToolText(kid, 'They'));
      setHidden('kid-give-axe', !canWork || kid.tool === 'woodAxe' || this.countOf('woodAxe') < 1);
      setHidden('kid-give-pickaxe', !canWork || kid.tool === 'woodPickaxe' || this.countOf('woodPickaxe') < 1);
      setHidden('kid-give-scythe', !canWork || kid.tool === 'scythe' || this.countOf('scythe') < 1);
      setHidden('kid-give-hoe', !canWork || kid.tool === 'stoneHoe' || this.countOf('stoneHoe') < 1);
      setHidden('kid-take-tool', !kid.tool);
      // Growth: which stage they are in, and how far through it.
      const stage = this.kidStage(kid) ?? 'Child';
      const age = this.clock.tick - kid.bornTick;
      if (stage === 'Adult') setTextById('kid-growth-text', 'Growth: Adult — fully grown.');
      else {
        const next = stage === 'Child' ? 'Teen' : 'Adult';
        const pct = Math.floor(((age % KID_GROW_TICKS) / KID_GROW_TICKS) * 100);
        setTextById('kid-growth-text', `Growth: ${stage} — ${pct}% to ${next}.`);
      }
      // Partner: who they are with, once they are grown. Children
      // have no partner — the line stays hidden for them.
      setHidden('kid-partner-text', stage !== 'Adult');
      if (stage === 'Adult') setTextById('kid-partner-text', kid.partner ? `Partner: ${kid.partner} 💕` : 'Partner: none yet.');
    }
  }

  /** What an NPC holds, in words: "She holds a Wood Axe." or
   * "They hold no tool." */
  private npcToolText(npc: { tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null }, pronoun: 'She' | 'They'): string {
    if (!npc.tool) return `${pronoun} hold${pronoun === 'She' ? 's' : ''} no tool.`;
    const name = npc.tool === 'woodAxe' ? 'a Wood Axe' : npc.tool === 'woodPickaxe' ? 'a Wood Pickaxe' : npc.tool === 'scythe' ? 'a Scythe' : 'a Stone Hoe';
    const verb = npc.tool === 'woodAxe' ? 'chops twice as fast' : npc.tool === 'woodPickaxe' ? 'mines twice as fast' : npc.tool === 'scythe' ? 'cuts grass and harvests wheat' : 'tills the soil';
    return `${pronoun} hold${pronoun === 'She' ? 's' : ''} ${name} — ${pronoun === 'She' ? 'she' : 'they'} ${verb}.`;
  }

  /** Place Eve beside the player: the nearest walkable tile next to
   * spawn (not water, tree or boulder). */
  private placeEve(): void {
    // Eve spawns beside you — diagonally southeast first, so she
    // does not stand in the way of the eastward path out of the
    // spawn (she has collision now, and a person standing directly
    // east of you would block every step out of the spawn).
    const spots = [
      { x: SPAWN.x + 1, y: SPAWN.y + 1 }, { x: SPAWN.x - 1, y: SPAWN.y + 1 },
      { x: SPAWN.x + 1, y: SPAWN.y - 1 }, { x: SPAWN.x - 1, y: SPAWN.y - 1 },
      { x: SPAWN.x, y: SPAWN.y + 1 }, { x: SPAWN.x, y: SPAWN.y - 1 },
      { x: SPAWN.x + 1, y: SPAWN.y }, { x: SPAWN.x - 1, y: SPAWN.y },
    ];
    for (const s of spots) {
      if (!World.isWater(s.x, s.y) && !World.isTree(s.x, s.y) && !World.isBoulder(s.x, s.y)) {
        this.eve.tile = { ...s };
        this.eve.prevTile = { ...s };
        this.eve.lastRenderTile = { ...s };
        return;
      }
    }
    this.eve.tile = { ...SPAWN };
    this.eve.prevTile = { ...SPAWN };
    this.eve.lastRenderTile = { ...SPAWN };
  }

  /** Talk to Eve (she must be within 2 tiles): she waves, her favor
   * rises by 1 (cap 10), and her dialogue opens. Returns false if
   * she is out of reach. */
  talkToEve(): boolean {
    if (Math.max(Math.abs(this.eve.tile.x - this.tile.x), Math.abs(this.eve.tile.y - this.tile.y)) > 2) return false;
    this.eve.favor = Math.min(NPC_FAVOR_MAX, this.eve.favor + 1);
    const entry = this.npcs.find((n) => n.id === 'eve');
    if (entry) entry.favor = this.eve.favor;
    this.eve.waveUntil = performance.now() + 1500;
    const lines = [
      'The valley is beautiful today, isn\u2019t it? I\u2019m glad we\u2019re walking it together.',
      'I found a wildflower earlier. It reminded me of home — I pressed it into my pocket.',
      'Stay close — the rivers are deep out here, and the current is stronger than it looks.',
      'You chop, I\u2019ll carry. That\u2019s how it works, right?',
      'I like walking with you. The valley feels less empty when someone else is in it.',
    ];
    // A placed bed changes what she says: she notices it, and at
    // 10 hearts she is ready to share it.
    const bedLines = [
      'You placed a bed... It\u2019s soft. I could sleep there. Maybe... we could share it one night.',
      'A bed of our own. I like the sound of that.',
      'That bed looks comfortable. Come find me when your heart is full — all ten of them.',
    ];
    const line = this.placedBeds.length > 0
      ? bedLines[this.eveLine % bedLines.length]
      : lines[this.eveLine % lines.length];
    this.eveLine++;
    setText('eve-name', 'Eve · Companion');
    setText('eve-greeting', line);
    setText('eve-favor-text', `Favor ${this.eve.favor}/${NPC_FAVOR_MAX}`);
    setText('eve-favor-badge', `♥ ${this.eve.favor}/${NPC_FAVOR_MAX}`);
    const fill = document.getElementById('eve-favor-fill') as HTMLElement | null;
    if (fill) fill.style.width = `${(this.eve.favor / NPC_FAVOR_MAX) * 100}%`;
    // The gift option: only when you carry the golden apple. Giving
    // it maxes her favor to 10.
    const giveBtn = document.getElementById('eve-give') as HTMLButtonElement | null;
    if (giveBtn) giveBtn.hidden = !this.hasGoldenApple();
    // The berry option: only when you carry a berry. Giving it
    // feeds her (+15 hunger).
    const berryBtn = document.getElementById('eve-berry') as HTMLButtonElement | null;
    if (berryBtn) berryBtn.hidden = !this.hasBerry();
    // Her needs (hunger / thirst / energy) as bars, refreshed now.
    this.syncNpcNeeds();
    // Her work assignment and the work buttons, refreshed now.
    this.syncWorkButtons();
    // The night option: only at 10 hearts, with a bed placed, and
    // no child yet. Spending the night together makes a baby.
    const nightBtn = document.getElementById('eve-night') as HTMLButtonElement | null;
    if (nightBtn) nightBtn.hidden = !(this.eve.favor >= NPC_FAVOR_MAX && this.placedBeds.length > 0);
    // The quest line: your current quest and its progress, or the
    // offer of the next one.
    this.syncQuestButtons();
    this.showOverlayPanel('eve');
    this.renderMenuTab();
    return true;
  }

  /** Refresh Eve's quest line and buttons: the current quest and
   * its progress, the turn-in button when it is done, or the offer
   * of the next quest when you have none. */
  private syncQuestButtons(): void {
    const text = document.getElementById('eve-quest-text');
    const takeBtn = document.getElementById('eve-quest-take') as HTMLButtonElement | null;
    const doneBtn = document.getElementById('eve-quest-complete') as HTMLButtonElement | null;
    const p = this.questProgress();
    if (p) {
      if (text) text.textContent = `Quest: ${p.def.title} — ${p.def.desc} (${p.have}/${p.def.need})`;
      if (takeBtn) takeBtn.hidden = true;
      if (doneBtn) doneBtn.hidden = p.have < p.def.need;
    } else if (this.nextQuestDef()) {
      if (text) text.textContent = 'Eve has work for you.';
      if (takeBtn) takeBtn.hidden = false;
      if (doneBtn) doneBtn.hidden = true;
    } else {
      if (text) text.textContent = 'No quests left — you have done them all.';
      if (takeBtn) takeBtn.hidden = true;
      if (doneBtn) doneBtn.hidden = true;
    }
  }

  /** Give Eve the golden apple from her dialogue. Her favor maxes
   * to 10 and she says so. Returns false if you do not have one. */
  giveEveAppleFromDialogue(): boolean {
    if (!this.giveEveGoldenApple()) return false;
    setText('eve-greeting', 'A golden apple! For me? Oh — thank you. I\u2019ll keep it safe, always.');
    setText('eve-favor-text', `Favor ${this.eve.favor}/${NPC_FAVOR_MAX}`);
    setText('eve-favor-badge', `♥ ${this.eve.favor}/${NPC_FAVOR_MAX}`);
    const fill = document.getElementById('eve-favor-fill') as HTMLElement | null;
    if (fill) fill.style.width = `${(this.eve.favor / NPC_FAVOR_MAX) * 100}%`;
    const giveBtn = document.getElementById('eve-give') as HTMLButtonElement | null;
    if (giveBtn) giveBtn.hidden = true;
    return true;
  }

  /** Refresh the two hand slots beside the D-pad from current state. */
  private renderHands(): void {
    // A selected hand whose item is gone (placed the last one, or
    // unequipped) stops being selected.
    if (this.selectedHand && !this.hands[this.selectedHand]) this.selectedHand = null;
    for (const hand of ['left', 'right'] as const) {
      const el = document.getElementById(`hand-${hand}`);
      if (!el) continue;
      const stack = this.hands[hand];
      const icon = el.querySelector('.hand-icon') as HTMLElement | null;
      const count = el.querySelector('.hand-count') as HTMLElement | null;
      if (icon) icon.innerHTML = stack ? Game.itemIcon(stack.id) : '';
      if (count) count.textContent = stack ? `×${stack.count}` : '';
      el.setAttribute('aria-label', stack ? `${hand} hand: ${stack.name} ×${stack.count}` : `${hand} hand: empty`);
      el.classList.toggle('filled', !!stack);
      el.classList.toggle('selected', this.selectedHand === hand);
    }
  }

  /** An item's icon — a Pixel Village Pack image, not an emoji.
   * Returns an <img> tag (the Bag, hand slots and Crafting tab all
   * render HTML). Falls back to a plain glyph for unknown ids. */
  private static itemIcon(id: string): string {
    const src = ITEM_ICON_SRC[id];
    if (!src) return '▣';
    return `<img class="item-icon" src="${src}" alt="${id}">`;
  }

  /** Heal (future systems). Clamped at max HP. */
  private heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
    this.updateHud();
  }

  /** A short in-game message under the HUD (a warning, a
   * thank-you). It fades after a few seconds; a new one replaces
   * the old. `warn` tints it red. */
  private showToast(text: string, warn = false): void {
    const el = document.getElementById('toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('warn', warn);
    el.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      el.hidden = true;
      this.toastTimer = null;
    }, 3500);
  }

  /** Show one overlay panel (menu / world map / Eve / kid), hiding
   * the others. Opening the menu re-renders its tabs; opening the
   * map centres it on the player at the default zoom. Options is a
   * tab inside the menu now, not its own panel. */
  private showOverlayPanel(panel: 'menu' | 'worldmap' | 'eve' | 'kid' | 'chest' | 'devtools' | 'give'): void {
    const overlay = document.getElementById('overlay');
    const menuPanel = document.getElementById('menu-panel');
    const worldmapPanel = document.getElementById('worldmap-panel');
    const evePanel = document.getElementById('eve-panel');
    const kidPanel = document.getElementById('kid-panel');
    const chestPanel = document.getElementById('chest-panel');
    const devtoolsPanel = document.getElementById('devtools-panel');
    const givePanel = document.getElementById('give-panel');
    if (!overlay || !menuPanel || !worldmapPanel || !evePanel || !kidPanel || !chestPanel || !devtoolsPanel || !givePanel) return;
    overlay.hidden = false;
    menuPanel.hidden = panel !== 'menu';
    worldmapPanel.hidden = panel !== 'worldmap';
    evePanel.hidden = panel !== 'eve';
    kidPanel.hidden = panel !== 'kid';
    chestPanel.hidden = panel !== 'chest';
    devtoolsPanel.hidden = panel !== 'devtools';
    givePanel.hidden = panel !== 'give';
    if (panel === 'menu') {
      // The menu always opens on the Bag tab by default, so the bag
      // grid is what you see first — not whatever tab you left it on.
      this.menuTab = 'bag';
      document.querySelectorAll<HTMLButtonElement>('#menu-tabs button').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === 'bag');
      });
      document.querySelectorAll<HTMLElement>('#menu-tab-content > div').forEach((d) => {
        d.hidden = d.getAttribute('data-content') !== 'bag';
      });
      this.renderMenuTab();
    }
    // The map always opens centred on the player at the default
    // zoom, showing the discovered land around you.
    if (panel === 'worldmap') {
      this.mapCenter = { ...this.tile };
      this.mapScale = MAP_SCALE_DEFAULT;
      this.renderWorldMap();
    }
  }

  /** Hide every overlay panel (back to the world). */
  private hideOverlayPanel(): void {
    const overlay = document.getElementById('overlay');
    if (overlay) overlay.hidden = true;
  }

  /** Save the game to localStorage (seed, character, position, dirt
   * paths, explored chunks, tick). Returns false if it could not be
   * written (e.g. storage full or blocked). */
  save(): boolean {
    const data: SaveData = {
      version: 1,
      seed: World.seed,
      tick: this.clock.tick,
      gameMinutes: this.gameMinutes,
      timeScale: this.timeScale,
      npcLastBirthTick: this.npcLastBirthTick,
      player: {
        name: this.name,
        tile: { ...this.tile },
        facing: { ...this.facing },
        level: this.level,
        xp: this.xp,
        kills: this.kills,
        gold: this.gold,
        hp: this.hp,
        maxHp: this.maxHp,
        stats: { ...this.stats },
        pointsLeft: this.pointsLeft,
        skills: this.skills.map((s) => ({ ...s })),
        items: this.items.map((s) => ({ ...s })),
        hands: {
          left: this.hands.left ? { ...this.hands.left } : null,
          right: this.hands.right ? { ...this.hands.right } : null,
        },
        eve: { tile: { ...this.eve.tile }, facing: { ...this.eve.facing }, favor: this.eve.favor, hunger: this.eve.hunger, thirst: this.eve.thirst, energy: this.eve.energy, work: this.eve.work, tool: this.eve.tool, bottle: this.eve.bottle ?? null },
        goldenAppleTaken: this.goldenAppleTaken,
        hunger: this.hunger,
        thirst: this.thirst,
        stamina: this.stamina,
        equipment: { ...this.equipment },
        runMode: this.runMode,
        showMinimap: this.showMinimap,
        showReadout: this.showReadout,
      },
      wear: this.world.wearEntries(),
      chunks: this.world.chunkKeys(),
      trees: World.treeHpEntries(),
      saplings: World.saplingEntries(),
      plantedTrees: World.plantedTreeEntries(),
      placedBeds: this.placedBeds.map((b) => [b.x, b.y] as [number, number]),
      placedTables: this.placedTables.map((t) => [t.x, t.y] as [number, number]),
      placedPlanks: this.placedPlanks.map((p) => [p.x, p.y] as [number, number]),
      placedChests: this.placedChests.map((c) => ({ x: c.x, y: c.y, items: c.items.map((s) => ({ ...s })) })),
      placedWalls: this.placedWalls.map((w) => [w.x, w.y] as [number, number]),
      placedBuildings: this.placedBuildings.map((b) => ({ id: b.id, x: b.x, y: b.y })),
      groundItems: this.groundItems.map((g) => ({ id: g.id, name: g.name, count: g.count, x: g.x, y: g.y })),
      bones: this.bones.map((b) => ({ x: b.x, y: b.y, name: b.name, day: b.day })),
      dirtPatches: this.dirtPatches.map((d) => ({ x: d.x, y: d.y, crop: d.crop ? { plantedTick: d.crop.plantedTick } : null })),
      placedWells: this.placedWells.map((w) => [w.x, w.y] as [number, number]),
      pickedMushrooms: World.pickedMushroomEntries(),
      cutTufts: World.cutTuftEntries(),
      boulders: World.boulderHpEntries(),
      kids: this.kids.map((k) => ({ name: k.name, lastName: k.lastName ?? null, gender: k.gender, tile: { ...k.tile }, bornTick: k.bornTick, hunger: k.hunger, thirst: k.thirst, energy: k.energy, work: k.work, tool: k.tool, bottle: k.bottle ?? null, partner: k.partner ?? null, mother: k.mother ?? null, gen: k.gen ?? 1, settlement: k.settlement ?? null })),
      settlements: this.settlements.map((s) => ({ ...s })),
      homeSettlement: this.homeSettlement ? { ...this.homeSettlement } : null,
      roads: this.world.roadKeys(),
      animals: this.animals.map((a) => ({ kind: a.kind, x: a.tile.x, y: a.tile.y, hp: a.hp, dungeon: !!a.dungeon })),
      dungeonStairs: { ...this.dungeonStairs },
      insideDungeon: this.insideDungeon,
      dungeonTile: { ...this.dungeonTile },
      dungeonLoot: this.dungeonLoot.map((g) => ({ id: g.id, name: g.name, count: g.count, x: g.x, y: g.y })),
      seenAnimalKinds: [...this.seenAnimalKinds],
      activeQuest: this.activeQuest ? { ...this.activeQuest } : null,
      completedQuests: [...this.completedQuests],
      huntKills: { ...this.huntKills },
    };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  /** Refresh the HUD bars from current state. */
  private updateHud(): void {
    const nameEl = document.getElementById('hud-name-text');
    const levelEl = document.getElementById('hud-level');
    const hpFill = document.getElementById('hp-fill') as HTMLElement | null;
    const hpText = document.getElementById('hp-text');
    const xpFill = document.getElementById('xp-fill') as HTMLElement | null;
    const xpText = document.getElementById('xp-text');
    if (nameEl) nameEl.textContent = this.name;
    if (levelEl) levelEl.textContent = `Lv ${this.level}`;
    const goldEl = document.getElementById('hud-gold');
    if (goldEl) goldEl.textContent = `🪙 ${this.gold}g`;
    if (hpFill) hpFill.style.width = `${(this.hp / this.maxHp) * 100}%`;
    if (hpText) hpText.textContent = `${this.hp}/${this.maxHp}`;
    const need = Game.xpForLevel(this.level);
    if (xpFill) xpFill.style.width = `${(this.xp / need) * 100}%`;
    if (xpText) xpText.textContent = `${this.xp}/${need} XP`;
    // Needs, always visible — hunger, thirst and stamina, so you
    // see them draining before the warning fires.
    const hungerFill = document.getElementById('hunger-fill') as HTMLElement | null;
    const hungerText = document.getElementById('hunger-text');
    const thirstFill = document.getElementById('thirst-fill') as HTMLElement | null;
    const thirstText = document.getElementById('thirst-text');
    const staminaFill = document.getElementById('stamina-fill') as HTMLElement | null;
    const staminaText = document.getElementById('stamina-text');
    if (hungerFill) hungerFill.style.width = `${this.hunger}%`;
    if (hungerText) hungerText.textContent = `🍖 ${this.hunger}`;
    if (thirstFill) thirstFill.style.width = `${this.thirst}%`;
    if (thirstText) thirstText.textContent = `💧 ${this.thirst}`;
    if (staminaFill) staminaFill.style.width = `${this.stamina}%`;
    if (staminaText) staminaText.textContent = `⚡ ${this.stamina}`;
    // The HUD is only the health bar and the experience bar — but
    // a low hunger or thirst gets a red warning line under them,
    // so you see it without opening the menu.
    const warnEl = document.getElementById('hud-warn') as HTMLElement | null;
    if (warnEl) {
      const low: string[] = [];
      if (this.hunger < PLAYER_NEED_LOW) low.push('Hungry!');
      if (this.thirst < PLAYER_NEED_LOW) low.push('Thirsty!');
      warnEl.hidden = low.length === 0;
      if (low.length > 0) warnEl.textContent = '⚠️ ' + low.join(' ');
    }
    // The HUD is only the health bar and the experience bar.
    // Hunger and thirst live in the Body tab, not up here.
  }

  /** Render the four menu tabs from real state. Nothing here is faked:
   * the bag is empty, the equipment slots are empty, the skills are all
   * level 1 with 0 XP, and the stats are base 10 — until the world
   * gives the player something to gain or wear. */
  private renderMenuTab(): void {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const set = (tab: string, html: string) => {
      const el = document.querySelector(`#menu-tab-content > div[data-content="${tab}"]`);
      if (el) el.innerHTML = html;
    };
    // Bag: real items with counts and weights. Tapping Left / Right
    // puts the whole stack into that hand (swapping what was there
    // back). Food has an Eat button (one unit, restores hunger).
    // Rows are draggable: press and drag a row onto a hand slot
    // (the L / R squares stay visible above the menu) to put the
    // stack in that hand.
    const fmtW = (w: number) => (Math.round(w * 10) / 10).toFixed(1);
    // Bag: a grid of slots (5 columns). Each stack is one slot
    // with its icon and count; the rest are empty slots. Tap a slot
    // to select it (an action row appears below the grid with Left
    // / Right / Eat), or drag it onto a hand slot to put the stack
    // in that hand.
    if (this.selectedBagItem && !this.items.some((s) => s.id === this.selectedBagItem)) this.selectedBagItem = null;
    const BAG_GRID_SLOTS = 20;
    const bagSlots = this.items.map((it) => {
      const sel = this.selectedBagItem === it.id ? ' selected' : '';
      return `<div class="bag-slot${sel}" data-drag-item="${it.id}" data-bag-select="${it.id}">${Game.itemIcon(it.id)}<span class="bag-count">×${it.count}</span></div>`;
    }).join('');
    const emptySlots = Array.from({ length: Math.max(0, BAG_GRID_SLOTS - this.items.length) }, () => '<div class="bag-slot empty"></div>').join('');
    const bagAction = this.selectedBagItem && this.items.find((s) => s.id === this.selectedBagItem)
      ? (() => {
          const it = this.items.find((s) => s.id === this.selectedBagItem)!;
          const eat = Game.itemHunger(it.id) > 0 ? `<button data-eat="${it.id}">Eat +${Game.itemHunger(it.id)}</button>` : '';
          return `<div class="bag-action"><span>${esc(it.name)} ×${it.count} <span class="muted">${fmtW(Game.stackWeight(it))}</span></span><button data-equip="${it.id}" data-hand="left">Left</button><button data-equip="${it.id}" data-hand="right">Right</button>${eat}<button data-drop="${it.id}">Drop</button></div>`;
        })()
      : '';
    // The grid always renders — even with an empty bag, so you see
    // the empty slots (and can drag a hand onto them). The note
    // below it says how many items you carry.
    set('bag', `<div class="bag-grid">${bagSlots}${emptySlots}</div>${bagAction}`
      + (this.items.length === 0
        ? '<div class="tab-note">Your bag is empty.<br>0 items</div>'
        : `<div class="tab-note">${this.items.reduce((n, s) => n + s.count, 0)} item${this.items.reduce((n, s) => n + s.count, 0) === 1 ? '' : 's'} · ${fmtW(this.carriedWeight())} / ${this.maxCarry()} carried${this.isOverencumbered() ? ' · <span class="warn">Overencumbered</span>' : ''}${this.hasBackpack() ? ' · 🎒 Backpack: everything weighs half' : ''}<br>Tap a slot to select it, or drag a slot onto a hand. Drag a hand back onto the bag to put it away.</div>`)
      + `<div class="tab-row"><span>Wait — fast-forward time</span><span class="bag-equip"><button data-wait="60">1 hour</button> <button data-wait="360">6 hours</button> <button data-wait="morning">Until morning</button></span></div><div class="tab-note">The world keeps living while you wait — Eve and your kids wander, hunger and thirst drain, saplings grow. It is Day ${this.day}, ${this.timeString} (${this.season}).</div>`);
    // Equipment: the 8 slots (all empty for now) + the two hands,
    // each with its weight, and the equipped total.
    const slotLabel: Record<string, string> = {
      head: 'Head', body: 'Body', legs: 'Legs', feet: 'Feet',
      weapon: 'Weapon', shield: 'Shield', amulet: 'Amulet', ring: 'Ring',
    };
    const equipRows = Object.entries(this.equipment).map(([slot, item]) =>
      `<div class="tab-row"><span>${slotLabel[slot] ?? slot}</span><span>${item ? esc(item) : '<span class="muted">Empty</span>'}</span></div>`,
    ).join('');
    const handRow = (hand: 'left' | 'right', label: string) => {
      const s = this.hands[hand];
      return `<div class="tab-row"><span>${label} hand</span><span>${s ? `${esc(s.name)} ×${s.count} <span class="muted">${fmtW(Game.stackWeight(s))}</span> <button data-unequip="${hand}">Unequip</button>` : '<span class="muted">Empty</span>'}</span></div>`;
    };
    set('equipment', equipRows + handRow('left', 'Left') + handRow('right', 'Right')
      + `<div class="tab-note">Equipped: ${fmtW(this.handsWeight())} · carried: ${fmtW(this.carriedWeight())} / ${this.maxCarry()}</div>`);
    // Skills.
    set('skills', this.skills.map((s) => {
      const need = Game.xpForLevel(s.level);
      const pct = Math.min(100, (s.xp / need) * 100);
      return `<div class="tab-row"><span>${s.name}</span><span class="skill-right">Lv ${s.level}<span class="mini-bar"><span class="fill" style="width: ${pct}%"></span></span><span class="muted">${s.xp}/${need} XP</span></span></div>`;
    }).join('') + '<div class="tab-note">Levels are requirements, not speed — a level unlocks a tool or a recipe, it never makes the same action faster. Woodcutting 1: wield a wood axe. Mining 1: wield a wood pickaxe. Attack 2: wield a wood sword. Cooking 1: bake bread. Cooking 2: cook mushroom soup. Woodcutting and Mining rise from chopping trees and mining stone, Attack rises when you slay animals, Cooking when you bake bread or cook soup. Strength, Defence, Magic and Fishing do not train yet.</div>');
    // Stats.
    const statLabel: Record<string, string> = {
      str: 'Strength', dex: 'Dexterity', con: 'Constitution',
      int: 'Intelligence', wis: 'Wisdom', luck: 'Luck',
    };
    set('stats', Object.entries(this.stats).map(([key, val]) =>
      `<div class="tab-row"><span>${statLabel[key] ?? key}</span><span>${val}</span></div>`,
    ).join('') + `<div class="tab-note">${this.pointsLeft} point${this.pointsLeft === 1 ? '' : 's'} left to spend.<br>Strength sets how much you can carry (${this.maxCarry()}).</div>`);
    // Body: hunger and thirst, then every body part and what ails
    // it (if anything). Healthy parts say so; a part with an
    // ailment says what is wrong and what fixes it.
    const ailByPart = new Map(this.ailments().map((a) => [a.part, a.ailment]));
    const parts = ['Head', 'Torso', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'];
    const bar = (label: string, v: number, cls: string) => {
      const pct = Math.min(100, Math.max(0, v));
      return `<div class="tab-row"><span>${label}</span><span class="skill-right">${v}/100<span class="mini-bar"><span class="fill ${cls}" style="width: ${pct}%"></span></span></span></div>`;
    };
    set('body',
      bar('Hunger', this.hunger, 'hunger-fill') + bar('Thirst', this.thirst, 'thirst-fill') + bar('Stamina', this.stamina, 'energy-fill')
      + parts.map((p) => {
          const a = ailByPart.get(p);
          return `<div class="tab-row"><span>${p}</span><span>${a ? `<span class="warn">${esc(a)}</span>` : '<span class="muted">Healthy</span>'}</span></div>`;
        }).join('')
      + `<div class="tab-note">Carried: ${fmtW(this.carriedWeight())} / ${this.maxCarry()}${this.isOverencumbered() ? ' · <span class="warn">Overencumbered</span>' : ''}<br>Hunger and thirst drain as you walk. At 0 you lose 1 HP per tick. Eat berries from bushes; drink from rivers and the sea. Actions cost stamina and a little hunger — too tired and the action won't happen. Food, water and sleeping in a bed bring stamina back.</div>`);
    // Logbook.
    const qp = this.questProgress();
    const questHtml = qp
      ? `<div class="tab-note" style="margin-bottom: 10px;"><b>Quest: ${esc(qp.def.title)}</b> — ${esc(qp.def.desc)}<br>Progress: ${qp.have}/${qp.def.need} · Reward: +${qp.def.rewardXp} XP${qp.def.rewardItem ? ` + ${esc(ITEM_DEFS[qp.def.rewardItem.id]?.name ?? qp.def.rewardItem.id)} ×${qp.def.rewardItem.count}` : ''}<br><span class="muted">Talk to Eve to turn it in.</span></div>`
      : this.nextQuestDef()
        ? '<div class="tab-note" style="margin-bottom: 10px;">No quest yet — talk to Eve and ask for one.</div>'
        : (this.completedQuests.length > 0 ? '<div class="tab-note" style="margin-bottom: 10px;">All quests done.</div>' : '');
    set('logbook', questHtml + (this.npcs.filter((n) => n.met).length === 0
      ? '<div class="tab-note">No one met yet.<br>Explore the valley and talk to the people you find.</div>'
      : this.npcs.filter((n) => n.met).map((n) => {
          const pct = (n.favor / NPC_FAVOR_MAX) * 100;
          return `<div class="log-entry"><div class="tab-row"><span>${esc(n.name)} <span class="muted">· ${esc(n.title)}</span></span><span class="skill-right">Favor ${n.favor}/${NPC_FAVOR_MAX}<span class="mini-bar"><span class="fill" style="width: ${pct}%"></span></span></span></div><div class="log-detail">${esc(n.detail)}</div></div>`;
        }).join(''))
      + (this.seenAnimalKinds.length === 0
        ? ''
        : '<div class="tab-note" style="margin-top: 10px;">Animals you have seen:</div>'
          + this.seenAnimalKinds.map((kind) => {
              const def = ANIMAL_DEFS[kind];
              const temper = def.temperament === 'aggressive' ? 'Aggressive — it will come for you' : def.temperament === 'passive' ? 'Timid — it runs from you' : 'Calm — it leaves you alone';
              const drops = def.drops.map((d) => `${ITEM_DEFS[d.id]?.name ?? d.id} ×${d.count}`).join(', ');
              return `<div class="log-entry"><div class="tab-row"><span>${esc(def.name)} <span class="muted">· ${def.hp} HP</span></span><span class="skill-right">${esc(temper)}</span></div><div class="log-detail">Drops: ${esc(drops)}</div></div>`;
            }).join('')));
    // Crafting: the basics (plank, wall, stick, crafting table,
    // water bottle, wood bowl) are always here. Everything else
    // only shows when you are standing within 2 tiles of a placed
    // crafting table — that is what the table is for. Basic
    // recipes first, then the rest. The Craft button is disabled
    // until you have enough of every ingredient AND the 2 stamina
    // a craft costs, so a tap on it always works — it never looks
    // ready and then silently does nothing.
    const nearTable = this.nearCraftingTable();
    const visibleRecipes = [...RECIPES]
      .filter((r) => nearTable || BASIC_RECIPES.has(r.id))
      .sort((a, b) => Number(BASIC_RECIPES.has(b.id)) - Number(BASIC_RECIPES.has(a.id)));
    set('crafting', visibleRecipes.map((r) => {
      const req = Game.RECIPE_REQUIREMENTS[r.id];
      const meets = !req || this.skillLevel(req.skill) >= req.level;
      const have = r.needs.every((need) => this.countOf(need.id) >= need.count) && this.stamina >= 2 && meets;
      const needs = r.needs.map((need) => {
        const name = ITEM_DEFS[need.id]?.name ?? need.id;
        // The cost, always the same — never your current count, and
        // never red. The Craft button is disabled when you cannot
        // afford it, so the cost line stays calm and readable.
        return `<span>${name} ${need.count}</span>`;
      }).join(' · ') + (req ? ` · <span>Requires ${req.skill} ${req.level}</span>` : '');
      return `<div class="tab-row"><span>${Game.itemIcon(r.makes.id)} ${esc(r.name)} ×${r.makes.count}</span><span class="bag-equip"><button data-craft="${r.id}" ${have ? '' : 'disabled'}>Craft</button></span></div><div class="tab-note">${needs}</div>`;
    }).join('') + (nearTable
      ? '<div class="tab-note">Near a crafting table — every recipe is here. Crafting costs 2 stamina.</div>'
      : '<div class="tab-note">Only the basics here — stand near a crafting table to see every recipe. Crafting costs 2 stamina.</div>')
      + '<div class="tab-note">Chop trees for wood, then craft here.</div>');
    // Shop: the traveling trader. Buy what he carries, sell what
    // you carry. Buy costs more than sell pays, so there is no
    // free gold. Your gold is shown at the top.
    const buyRows = SHOP_CATALOG.filter((g) => g.buy > 0).map((g) => {
      const name = ITEM_DEFS[g.id]?.name ?? g.id;
      const afford = this.gold >= g.buy;
      return `<div class="tab-row"><span>${Game.itemIcon(g.id)} ${esc(name)}</span><span class="bag-equip"><button data-buy="${g.id}" ${afford ? '' : 'disabled'}>Buy ${g.buy}g</button></span></div>`;
    }).join('');
    const sellRows = SHOP_CATALOG.filter((g) => g.sell > 0 && this.countOf(g.id) > 0).map((g) => {
      const name = ITEM_DEFS[g.id]?.name ?? g.id;
      return `<div class="tab-row"><span>${Game.itemIcon(g.id)} ${esc(name)} ×${this.countOf(g.id)}</span><span class="bag-equip"><button data-sell="${g.id}">Sell ${g.sell}g</button></span></div>`;
    }).join('');
    set('shop', `<div class="tab-note">Gold: <b>${this.gold}g</b> — the traveling trader camps by your home.</div>`
      + '<div class="tab-note" style="margin-top: 8px;">Buy:</div>' + buyRows
      + '<div class="tab-note" style="margin-top: 8px;">Sell (what you carry):</div>'
      + (sellRows || '<div class="tab-note">Nothing to sell yet — animal drops and surplus sell here.</div>'));
  }

  /** Run (2 tiles/tick) vs walk (1 tile/tick). Default run. */
  /** True only while a fresh press is stepping (onPress -> fireNow
   * -> onTick): that step is always exactly 1 tile, even in Run
   * mode, so a tap never overshoots. */
  private pressStep = false;
  private runMode = true;
  /** Options toggles. */
  private showMinimap = true;
  private showReadout = true;
  /** Minimap: the DOM canvas + its context + the pre-rendered grass. */
  private minimap: HTMLCanvasElement;
  private minimapCtx: CanvasRenderingContext2D;
  private minimapGrass: HTMLCanvasElement;
  /** The world map canvas (inside the worldmap panel). */
  private worldmapCanvas: HTMLCanvasElement;
  /** World map view: the tile at the canvas centre + px per tile.
   * Dragging pans the centre; the +/− buttons change the scale.
   * Reset to the player + default scale every time the map opens. */
  private mapCenter: Vec = { ...SPAWN };
  private mapScale = MAP_SCALE_DEFAULT;
  /** Tile coords of the minimap window's top-left (Infinity = not drawn yet). */
  private minimapOrigin = { x: Infinity, y: Infinity };
  /** Current camera view in world pixels (for the minimap viewport rect). */
  private viewRect = { x: 0, y: 0, w: 0, h: 0 };

  private viewW = 0;
  private viewH = 0;
  private dpr = 1;

  /** Options a new game boots with: the world seed, and either a
   * fresh character (name/stats) or a save to continue from. */
  constructor(opts: { seed: number; name?: string; stats?: Stats; pointsLeft?: number; save?: SaveData }) {
    World.setSeed(opts.seed);
    const save = opts.save;
    if (save) {
      // Continue: restore the saved character and world state.
      const p = save.player;
      this.name = p.name;
      this.tile = { ...p.tile };
      this.prevTile = { ...p.tile };
      this.lastRenderTile = { ...p.tile };
      this.facing = { ...p.facing };
      this.level = p.level;
      this.xp = p.xp;
      this.kills = typeof (p as { kills?: unknown }).kills === 'number' ? (p as { kills: number }).kills : 0;
      this.gold = typeof (p as { gold?: unknown }).gold === 'number' ? (p as { gold: number }).gold : 0;
      this.hp = p.hp;
      this.maxHp = p.maxHp;
      this.stats = { ...p.stats };
      this.pointsLeft = p.pointsLeft;
      this.skills = p.skills.map((s) => ({ ...s }));
      // Items are stacks now; an old save's plain strings (there were
      // never any items before wood) become count-1 stacks.
      const rawItems = p.items as unknown as (ItemStack | string)[];
      this.items = rawItems.map((it) => typeof it === 'string'
        ? { id: it.toLowerCase(), name: it, count: 1 }
        : { ...it });
      this.hands = {
        left: p.hands?.left ? { ...p.hands.left } : null,
        right: p.hands?.right ? { ...p.hands.right } : null,
      };
      if (p.eve) {
        this.eve.tile = { ...p.eve.tile };
        this.eve.prevTile = { ...p.eve.tile };
        this.eve.lastRenderTile = { ...p.eve.tile };
        this.eve.facing = { ...p.eve.facing };
        this.eve.favor = p.eve.favor;
        this.eve.hunger = typeof p.eve.hunger === 'number' ? p.eve.hunger : 100;
        this.eve.thirst = typeof p.eve.thirst === 'number' ? p.eve.thirst : 100;
        this.eve.energy = typeof p.eve.energy === 'number' ? p.eve.energy : 100;
        this.eve.seekKind = null;
        this.eve.work = p.eve.work === 'wood' || p.eve.work === 'berries' || p.eve.work === 'stone' ? p.eve.work : null;
        this.eve.tool = p.eve.tool === 'woodAxe' || p.eve.tool === 'woodPickaxe' || p.eve.tool === 'scythe' || p.eve.tool === 'stoneHoe' ? p.eve.tool : null;
        this.eve.bottle = p.eve.bottle === 'empty' || p.eve.bottle === 'full' ? p.eve.bottle : null;
        this.eve.workTarget = null;
        this.eve.carried = [];
      } else {
        this.placeEve();
      }
      this.hunger = typeof p.hunger === 'number' ? p.hunger : 100;
      this.thirst = typeof p.thirst === 'number' ? p.thirst : 100;
      this.stamina = typeof p.stamina === 'number' ? p.stamina : 100;
      this.goldenAppleTaken = p.goldenAppleTaken === true;
      this.placedBeds = Array.isArray(save.placedBeds)
        ? save.placedBeds.map(([x, y]) => ({ x, y }))
        : [];
      this.placedTables = Array.isArray(save.placedTables)
        ? save.placedTables.map(([x, y]) => ({ x, y }))
        : [];
      this.placedPlanks = Array.isArray(save.placedPlanks)
        ? save.placedPlanks.map(([x, y]) => ({ x, y }))
        : [];
      this.placedChests = Array.isArray(save.placedChests)
        ? save.placedChests.map((c) => ({ x: c.x, y: c.y, items: Array.isArray(c.items) ? c.items.map((s) => ({ ...s })) : [] }))
        : [];
      this.placedWalls = Array.isArray(save.placedWalls)
        ? save.placedWalls.map(([x, y]) => ({ x, y }))
        : [];
      this.placedBuildings = Array.isArray(save.placedBuildings)
        ? save.placedBuildings.filter((b) => buildingById(b.id)).map((b) => ({ id: b.id, x: b.x, y: b.y }))
        : [];
      this.groundItems = Array.isArray(save.groundItems)
        ? save.groundItems.filter((g) => ITEM_DEFS[g.id]).map((g) => ({ id: g.id, name: g.name, count: g.count, x: g.x, y: g.y }))
        : [];
      this.bones = Array.isArray(save.bones)
        ? save.bones.map((b) => ({ x: b.x, y: b.y, name: b.name, day: b.day }))
        : [];
      this.dirtPatches = Array.isArray(save.dirtPatches)
        ? save.dirtPatches.map((d) => ({ x: d.x, y: d.y, crop: d.crop ? { plantedTick: d.crop.plantedTick } : null }))
        : [];
      this.placedWells = Array.isArray(save.placedWells)
        ? save.placedWells.map(([x, y]) => ({ x, y }))
        : [];
      if (Array.isArray(save.pickedMushrooms)) World.setPickedMushrooms(save.pickedMushrooms);
      if (Array.isArray(save.cutTufts)) World.setCutTufts(save.cutTufts);
      // Planks placed before the flower rule (v86) could sit on a
      // flower, bush, tuft or mushroom and cover it up. A load
      // drops those planks, so the flower comes back.
      this.placedPlanks = this.placedPlanks.filter((p) => !this.isGroundClutter(p.x, p.y));
      // If the save was made while inside a building, the stored
      // tile is its door — step out to the tile just south of it
      // instead of standing in the doorway (which would re-enter).
      if (this.isBuildingDoor(this.tile.x, this.tile.y)) {
        const at = this.buildingAt(this.tile.x, this.tile.y);
        if (at) {
          const d = this.buildingDoor(at.b, at.def);
          this.tile = { x: d.x, y: d.y + 1 };
          this.prevTile = { ...this.tile };
          this.lastRenderTile = { ...this.tile };
        }
      }
      // Children save as an array. A save from before v73 kept one
      // child in `kid` — migrate it into a one-child array.
      const oldKid = (save as unknown as { kid?: { name: string; tile: { x: number; y: number }; bornTick: number; hunger: number; thirst: number; energy: number; work: string } | null }).kid;
      const kidRows = Array.isArray(save.kids) ? save.kids : oldKid ? [{
        name: oldKid.name, gender: 'female' as const, tile: oldKid.tile, bornTick: oldKid.bornTick,
        hunger: oldKid.hunger, thirst: oldKid.thirst, energy: oldKid.energy, work: oldKid.work,
        tool: null as 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null,
        bottle: null as 'empty' | 'full' | null,
        partner: null as string | null,
        mother: 'Eve' as string | null,
      }] : [];
      this.kids = kidRows.map((sk) => ({
        name: sk.name, lastName: typeof (sk as { lastName?: unknown }).lastName === 'string' ? (sk as { lastName: string }).lastName : null, gender: sk.gender === 'male' ? 'male' as const : 'female' as const,
        tile: { ...sk.tile }, bornTick: sk.bornTick,
        prevTile: { ...sk.tile }, lastRenderTile: { ...sk.tile },
        facing: { x: 0, y: 1 }, wanderTarget: null, wanderPauseUntil: 0,
        hunger: sk.hunger ?? 100, thirst: sk.thirst ?? 100,
        energy: sk.energy ?? 100, seekKind: null,
        work: sk.work === 'wood' || sk.work === 'berries' || sk.work === 'stone' ? sk.work : null,
        workTarget: null, carried: [],
        tool: sk.tool === 'woodAxe' || sk.tool === 'woodPickaxe' || sk.tool === 'scythe' || sk.tool === 'stoneHoe' ? sk.tool : null,
        bottle: sk.bottle === 'empty' || sk.bottle === 'full' ? sk.bottle : null,
        partner: typeof sk.partner === 'string' ? sk.partner : null,
        mother: typeof sk.mother === 'string' ? sk.mother : null,
        gen: typeof (sk as { gen?: unknown }).gen === 'number' ? (sk as { gen: number }).gen : 1,
        settlement: typeof (sk as { settlement?: unknown }).settlement === 'string' ? (sk as { settlement: string }).settlement : null,
      }));
      // Old saves have no lastName: give each kid one. A name that
      // already carries a surname keeps it; otherwise they get a
      // fresh one no other kid has, and their name becomes
      // "First Last". Partner and mother fields still hold the old
      // first name — the lookups match by first name too, so
      // couples and mothers stay linked.
      {
        const usedLast = new Set(this.kids.map((k) => k.lastName).filter(Boolean));
        for (const k of this.kids) {
          if (k.lastName) continue;
          const fromName = k.name.includes(' ') ? k.name.split(' ').slice(-1)[0] : null;
          if (fromName && !usedLast.has(fromName)) { k.lastName = fromName; usedLast.add(fromName); continue; }
          const free = KID_LAST_NAMES.filter((n) => !usedLast.has(n));
          const pool = free.length > 0 ? free : KID_LAST_NAMES;
          k.lastName = pool[Math.floor(Math.random() * pool.length)];
          usedLast.add(k.lastName);
          if (!k.name.includes(' ')) k.name = `${k.name} ${k.lastName}`;
        }
      }
      // Settlements founded by a grown couple save too; a save
      // from before settlements simply starts with none. Old saves
      // have no population or kind — a founded place starts at the
      // couple who founded it (2, hamlet), and home counts its
      // family.
      this.settlements = Array.isArray(save.settlements)
        ? save.settlements.map((s) => ({
            id: s.id, name: s.name, x: s.x, y: s.y, foundedTick: s.foundedTick,
            population: typeof s.population === 'number' ? s.population : 2,
            kind: (s.kind === 'village' || s.kind === 'town' || s.kind === 'city' ? s.kind : 'hamlet') as SettlementKind,
          }))
        : [];
      this.homeSettlement = save.homeSettlement
        ? {
            id: 'home', name: 'Hollowvale', x: save.homeSettlement.x, y: save.homeSettlement.y, foundedTick: save.homeSettlement.foundedTick ?? 0,
            population: typeof save.homeSettlement.population === 'number' ? save.homeSettlement.population : 2,
            kind: (save.homeSettlement.kind === 'village' || save.homeSettlement.kind === 'town' || save.homeSettlement.kind === 'city' ? save.homeSettlement.kind : 'hamlet') as SettlementKind,
          }
        : null;
      if (Array.isArray(save.roads)) this.world.setRoads(save.roads);
      // Animals: restore the saved ones (kind, tile, hp). An old
      // save has none — the constructor spawns a first set below.
      this.animals = Array.isArray((save as { animals?: { kind: AnimalKind; x: number; y: number; hp: number; dungeon?: boolean }[] }).animals)
        ? ((save as { animals?: { kind: AnimalKind; x: number; y: number; hp: number; dungeon?: boolean }[] }).animals as { kind: AnimalKind; x: number; y: number; hp: number; dungeon?: boolean }[])
            .filter((a) => ANIMAL_DEFS[a.kind])
            .map((a) => {
              const an = this.spawnAnimal(a.kind, a.x, a.y, !!a.dungeon);
              an.hp = Math.max(1, Math.min(ANIMAL_DEFS[a.kind].hp, a.hp));
              return an;
            })
        : [];
      // The dungeon: where the staircase is, whether you were
      // down there, and the loot on its floors. An old save has
      // none of it — the staircase is found and the dungeon
      // filled the first time such a save loads.
      const sd = save as { dungeonStairs?: { x: number; y: number }; insideDungeon?: boolean; dungeonTile?: { x: number; y: number }; dungeonLoot?: { id: string; name: string; count: number; x: number; y: number }[] };
      if (sd.dungeonStairs && typeof sd.dungeonStairs.x === 'number' && typeof sd.dungeonStairs.y === 'number') {
        this.dungeonStairs = { ...sd.dungeonStairs };
      } else {
        this.dungeonStairs = this.findDungeonStairsSpot();
        this.spawnDungeonContents();
      }
      this.insideDungeon = sd.insideDungeon === true;
      this.dungeonTile = sd.dungeonTile && typeof sd.dungeonTile.x === 'number' && typeof sd.dungeonTile.y === 'number'
        ? { ...sd.dungeonTile }
        : { ...this.dungeonLayout().stairs };
      this.dungeonLoot = Array.isArray(sd.dungeonLoot)
        ? sd.dungeonLoot.filter((g) => typeof g.id === 'string' && typeof g.x === 'number' && typeof g.y === 'number')
        : [];
      this.seenAnimalKinds = Array.isArray((save as { seenAnimalKinds?: AnimalKind[] }).seenAnimalKinds)
        ? ((save as { seenAnimalKinds?: AnimalKind[] }).seenAnimalKinds as AnimalKind[]).filter((k) => ANIMAL_DEFS[k])
        : [];
      const sq = save as { activeQuest?: { id: string } | null; completedQuests?: string[]; huntKills?: Record<string, number> };
      this.activeQuest = sq.activeQuest && QUEST_DEFS.some((q) => q.id === sq.activeQuest!.id) ? { id: sq.activeQuest.id } : null;
      this.completedQuests = Array.isArray(sq.completedQuests) ? sq.completedQuests.filter((id) => QUEST_DEFS.some((q) => q.id === id)) : [];
      this.huntKills = sq.huntKills && typeof sq.huntKills === 'object' ? { ...sq.huntKills } : {};
      this.equipment = { ...p.equipment };
      this.runMode = p.runMode;
      this.showMinimap = p.showMinimap;
      this.showReadout = p.showReadout;
      this.clock.tick = save.tick;
      this.gameMinutes = typeof save.gameMinutes === 'number' ? save.gameMinutes : 360;
      this.timeScale = typeof save.timeScale === 'number' ? save.timeScale : 1;
      this.npcLastBirthTick = typeof save.npcLastBirthTick === 'number' ? save.npcLastBirthTick : 0;
      this.world.setWear(save.wear);
      this.world.restoreChunks(save.chunks);
      World.setTreeHp(save.trees ?? []);
      World.setBoulderHp(save.boulders ?? []);
      World.setSaplings(save.saplings ?? []);
      World.setPlantedTrees(save.plantedTrees ?? []);
      this.mapCenter = { ...p.tile };
    } else {
      if (opts.name) this.name = opts.name;
      if (opts.stats) this.stats = { ...opts.stats };
      if (typeof opts.pointsLeft === 'number') this.pointsLeft = opts.pointsLeft;
      // A new game starts with Eve beside you.
      this.placeEve();
    }
    // Animals: a new world starts with them, and an old save
    // (from before animals existed) gets its first animals now.
    if (this.animals.length === 0) this.spawnAnimals();
    // A new game (not a load — a load restores its own dungeon
    // state above): find the staircase by the spawn and fill
    // Stone Soup with its monsters and gold.
    if (!save) {
      this.dungeonStairs = this.findDungeonStairsSpot();
      this.spawnDungeonContents();
    }
    // Eve is your companion from the start, so she is already in the
    // logbook (met, favor 5) — she is the first person in it.
    this.npcs = [{
      id: 'eve', name: 'Eve', title: 'Companion',
      detail: 'Your companion. She walks the starting area — she likes the golden apple.',
      favor: this.eve.favor, met: true,
    }];
    // Children born in a saved game are in the logbook too.
    for (const k of this.kids) {
      this.npcs.push({
        id: `kid-${this.kids.indexOf(k) + 1}`, name: k.name, title: 'Your child',
        detail: `Your ${k.gender === 'male' ? 'son' : 'daughter'} with Eve. Born by the bed you placed.`,
        favor: 5, met: true,
      });
    }
    const canvas = document.getElementById('game') as HTMLCanvasElement | null;
    const readout = document.getElementById('tick-readout');
    const minimap = document.getElementById('minimap') as HTMLCanvasElement | null;
    const worldmap = document.getElementById('worldmap-canvas') as HTMLCanvasElement | null;
    if (!canvas || !readout || !minimap || !worldmap) throw new Error('missing game DOM');
    const ctx = canvas.getContext('2d');
    const minimapCtx = minimap.getContext('2d');
    if (!ctx || !minimapCtx) throw new Error('no 2d context');
    // Crisp pixel art: the pack's 16px tiles scale to the 32px grid
    // with no blurring.
    ctx.imageSmoothingEnabled = false;
    // Load the Pixel Village Pack ground/water tiles in the
    // background; the world draws its procedural fill until they
    // arrive, then swaps to the art on the next frame. Same for the
    // player's own sprite — the procedural player draws until it
    // arrives.
    loadTiles().catch(() => undefined);
    loadPlayerSprites().catch(() => undefined);
    loadEveSprites().catch(() => undefined);
    loadAnimalSprites(Object.values(ANIMAL_DEFS)).catch(() => undefined);
    this.canvas = canvas;
    this.ctx = ctx;
    this.readout = readout;
    this.minimap = minimap;
    this.minimapCtx = minimapCtx;
    this.minimapGrass = this.buildMinimapGrass();
    this.worldmapCanvas = worldmap;

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.updateReadout();
    this.updateHud();
    this.renderHands();
    this.wireControls();

    // A fresh direction press steps at once: fire a tick immediately
    // instead of waiting up to 600ms for the next tick boundary.
    // Holding still steps on the 600ms tick cadence.
    this.input.onPress = () => {
      // A fresh press (a tap) steps exactly ONE tile, even in Run
      // mode — so you can line up with a tree or step onto the
      // golden apple without overshooting it. Holding the button
      // still runs at 2 tiles per tick; rapid taps still step once
      // per tap, so tapping fast is still the sprint.
      this.pressStep = true;
      this.clock.fireNow(() => this.onTick());
      this.pressStep = false;
    };

    (window as unknown as { __hv: unknown }).__hv = {
      tick: () => this.clock.tick,
      setTick: (n: number) => { this.clock.tick = n; },
      cycle: () => this.clock.cycle,
      alpha: () => this.clock.alpha,
      tile: () => ({ ...this.tile }),
      facing: () => ({ ...this.facing }),
      pixel: () => this.playerPixel(),
      zoom: () => this.zoom,
      setZoom: (z: number) => this.setZoom(z),
      speed: () => (this.runMode ? RUN_TILES_PER_TICK : 1),
      runMode: () => this.runMode,
      tilesLoaded: () => tileImages() !== null,
      playerLoaded: () => playerSprites() !== null,
      eveLoaded: () => eveSprites() !== null,
      eveWalkFrame: () => this.eve.walkFrame,
      tickIntervalMs: () => this.clock.intervalMs,
      walkFrame: () => this.walkFrame,
      chunkCount: () => this.world.chunkCount,
      hasChunk: (cx: number, cy: number) => this.world.hasChunk(cx, cy),
      isWater: (x: number, y: number) => World.isWater(x, y),
      isOcean: (x: number, y: number) => World.isOcean(x, y),
      isTree: (x: number, y: number) => World.isTree(x, y),
      isPine: (x: number, y: number) => World.isPine(x, y),
      isForest: (x: number, y: number) => World.isForest(x, y),
      isDry: (x: number, y: number) => World.isDry(x, y),
      isMarsh: (x: number, y: number) => World.isMarsh(x, y),
      regionNameAt: (x: number, y: number) => World.regionNameAt(x, y),
      regionBiomeAt: (x: number, y: number) => World.regionBiomeAt(x, y),
      regionFor: (x: number, y: number) => World.regionFor(x, y),
      isTributary: (x: number, y: number) => World.isTributary(x, y),
      riverOffset: () => World.riverOffset(),
      isBush: (x: number, y: number) => World.isBush(x, y),
      isTuft: (x: number, y: number) => World.isTuft(x, y),
      isBoulder: (x: number, y: number) => World.isBoulder(x, y),
      isRock: (x: number, y: number) => World.isRock(x, y),
      isFlower: (x: number, y: number) => World.isFlower(x, y),
      flowerColor: (x: number, y: number) => World.flowerColor(x, y),
      wearAt: (x: number, y: number) => this.world.wearAt(x, y),
      wearFraction: (x: number, y: number) => this.world.wearFraction(x, y),
      setWear: (x: number, y: number, n: number) => this.world.setWearAt(x, y, n),
      decayWear: () => this.world.decayWear(),
      mapView: () => ({ scale: this.mapScale, centerX: this.mapCenter.x, centerY: this.mapCenter.y }),
      name: () => this.name,
      hp: () => this.hp,
      maxHp: () => this.maxHp,
      xp: () => this.xp,
      level: () => this.level,
      stats: () => ({ ...this.stats }),
      pointsLeft: () => this.pointsLeft,
      seed: () => World.seed,
      save: () => this.save(),
      bag: () => this.items.map((s) => ({ ...s })),
      giveItem: (id: string, n = 1) => { this.addItem(id, ITEM_DEFS[id]?.name ?? id, n); return this.countOf(id); },
      hands: () => ({
        left: this.hands.left ? { ...this.hands.left } : null,
        right: this.hands.right ? { ...this.hands.right } : null,
      }),
      equipHand: (hand: 'left' | 'right', itemId: string) => this.equipHand(hand, itemId),
      unequipHand: (hand: 'left' | 'right') => this.unequipHand(hand),
      wood: () => this.itemCount('wood'),
      goldenAppleTaken: () => this.goldenAppleTaken,
      goldenAppleTile: () => ({ ...Game.GOLDEN_APPLE_TILE }),
      pickUpGoldenApple: () => this.pickUpGoldenApple(),
      attackTreeInFront: () => this.attackTreeInFront(),
      giveEveGoldenApple: () => this.giveEveAppleFromDialogue(),
      craft: (id: string) => this.craft(id),
      dropBagItem: (id: string) => this.dropBagItem(id),
      recipes: () => RECIPES.map((r) => ({ id: r.id, name: r.name, needs: r.needs, makes: r.makes })),
      countOf: (id: string) => this.countOf(id),
      placedBeds: () => this.placedBeds.map((b) => ({ ...b })),
      placedBuildings: () => this.placedBuildings.map((b) => ({ ...b })),
      isPlacedBed: (x: number, y: number) => this.isPlacedBed(x, y),
      heldBedHand: () => this.heldBedHand(),
      canPlaceBedAt: (x: number, y: number) => this.canPlaceBedAt(x, y),
      placeBedAt: (x: number, y: number) => this.placeBedAt(x, y),
      placingBed: () => this.placingItem === 'bed',
      placingItem: () => this.placingItem,
      droppingItem: () => this.droppingItem,
      dropTarget: () => (this.dropTarget ? { ...this.dropTarget } : null),
      dropHandItem: (hand: 'left' | 'right', x: number, y: number) => this.dropHandItem(hand, x, y),
      heldPlaceableHand: () => this.heldPlaceableHand(),
      selectedHand: () => this.selectedHand,
      selectedBagItem: () => this.selectedBagItem,
      bagSlots: () => this.items.map((s) => ({ ...s })),
      canPlaceItemAt: (item: string, x: number, y: number) => this.canPlaceItemAt(item, x, y),
      placeItemAt: (item: string, x: number, y: number) => this.placeItemAt(item, x, y),
      placedTables: () => this.placedTables.map((t) => ({ ...t })),
      isPlacedTable: (x: number, y: number) => this.isPlacedTable(x, y),
      canPlaceTableAt: (x: number, y: number) => this.canPlaceTableAt(x, y),
      placeTableAt: (x: number, y: number) => this.placeTableAt(x, y),
      placedPlanks: () => this.placedPlanks.map((p) => ({ ...p })),
      isPlacedPlank: (x: number, y: number) => this.isPlacedPlank(x, y),
      canPlacePlankAt: (x: number, y: number) => this.canPlacePlankAt(x, y),
      placePlankAt: (x: number, y: number) => this.placePlankAt(x, y),
      placeTarget: () => (this.placeTarget ? { ...this.placeTarget } : null),
      kid: () => { const k = this.kids[0]; return k ? { ...k, tile: { ...k.tile } } : null; },
      kids: () => this.kids.map((k) => ({ ...k, tile: { ...k.tile } })),
      kidStage: () => this.kidStage(this.kids[0] ?? null),
      kidStageAt: (i: number) => this.kidStage(this.kids[i] ?? null),
      // Quests (from Eve).
      questProgress: () => { const p = this.questProgress(); return p ? { id: p.def.id, title: p.def.title, have: p.have, need: p.def.need } : null; },
      takeQuest: () => this.takeQuest(),
      completeQuest: () => this.completeQuest(),
      completedQuests: () => [...this.completedQuests],
      huntKills: () => ({ ...this.huntKills }),
      // Skills: level and damage bonus.
      skillLevel: (name: string) => this.skillLevel(name),
      setSkillLevel: (name: string, level: number) => { const s = this.skills.find((x) => x.name === name); if (s) { s.level = level; s.xp = 0; } return this.skillLevel(name); },
      playerWeaponDamage: () => this.playerWeaponDamage(),
      // Shop + gold.
      gold: () => this.gold,
      setGold: (n: number) => { this.gold = n; this.updateHud(); return this.gold; },
      buyFromShop: (id: string) => this.buyFromShop(id),
      sellToShop: (id: string) => this.sellToShop(id),
      // Fast travel.
      travelToSettlement: (id: string) => { const s = this.allSettlements().find((x) => x.id === id); return s ? this.travelToSettlement(s) : false; },
      openWorldMap: () => this.showOverlayPanel('worldmap'),
      // Death: old age, bones, and the game-over screen.
      bones: () => this.bones.map((b) => ({ ...b })),
      killNpc: (i: number, cause: 'old age' | 'hunger' = 'old age') => { const k = this.kids[i]; if (k) this.killNpc(k, cause); return this.kids.length; },
      tickOldAge: () => this.tickOldAge(),
      kidAgeDays: (i: number) => { const k = this.kids[i]; return k ? (this.clock.tick - k.bornTick) / TICKS_PER_DAY : null; },
      isDead: () => this.dead,
      lastRun: () => this.lastRun ? { ...this.lastRun } : null,
      gameOverVisible: () => { const el = document.getElementById('game-over'); return el ? !el.hidden : false; },
      respawn: () => this.respawn(),
      kills: () => this.kills,
      setKidBornTick: (i: number, tick: number) => { const k = this.kids[i]; if (k) k.bornTick = tick; },
      setKidGender: (i: number, g: 'male' | 'female') => { const k = this.kids[i]; if (k) k.gender = g; },
      // Generations, settlements and trade. setKidGen(i, n) marks a
      // kid's generation (1 = your child with Eve); kidSettlement
      // says which settlement a kid lives in (null = home);
      // checkSettlements runs the split-off and trade checks now
      // instead of waiting for the hourly beat; forceTrade starts
      // a trade trip now (granting the goods if needed).
      setKidGen: (i: number, n: number) => { const k = this.kids[i]; if (k) k.gen = n; },
      kidGen: (i = 0) => this.kids[i]?.gen ?? null,
      kidSettlement: (i = 0) => this.kids[i]?.settlement ?? null,
      kidJourney: (i = 0) => { const j = this.kids[i]?.journey; return j ? { kind: j.kind, dest: { ...j.dest } } : null; },
      kidJourneyFull: (i = 0) => { const j = this.kids[i]?.journey; return j ? { kind: j.kind, dest: { ...j.dest }, i: j.i, pathLen: j.path.length, next: j.path[j.i] ? { ...j.path[j.i] } : null, path: j.path.slice(0, 6).map((t) => ({ ...t })) } : null; },
      settlements: () => this.settlements.map((s) => ({ ...s })),
      allSettlements: () => this.allSettlements().map((s) => ({ ...s })),
      homeSettlement: () => (this.homeSettlement ? { ...this.homeSettlement } : null),
      skipYears: (n: number) => this.skipYears(n),
      roads: () => this.world.roadKeys(),
      roadCount: () => this.world.roadKeys().length,
      isRoad: (x: number, y: number) => this.world.isRoad(x, y),
      animals: () => this.animals.map((a) => ({ id: a.id, kind: a.kind, x: a.tile.x, y: a.tile.y, hp: a.hp, maxHp: ANIMAL_DEFS[a.kind].hp, state: a.state })),
      windSwayAt: (x: number, y: number) => windSwayAt(performance.now(), x, y),
      grassPressAt: (x: number, y: number) => this.grassPressAt(x, y),
      grassTrailSize: () => this.grassTrail.size,
      findTuftNear: (x: number, y: number, r: number) => {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (World.isTuft(x + dx, y + dy)) return { x: x + dx, y: y + dy };
          }
        }
        return null;
      },
      animalCount: () => this.animals.length,
      spawnAnimal: (kind: AnimalKind, x: number, y: number) => { const a = this.spawnAnimal(kind, x, y); return { id: a.id, kind: a.kind, x: a.tile.x, y: a.tile.y, hp: a.hp }; },
      removeAnimal: (id: number) => { const before = this.animals.length; this.animals = this.animals.filter((a) => a.id !== id); return this.animals.length < before; },
      removeAnimalsOfKind: (kind: AnimalKind) => { const before = this.animals.length; this.animals = this.animals.filter((a) => a.kind !== kind); return before - this.animals.length; },
      animalAt: (x: number, y: number) => { const a = this.animalAt(x, y); return a ? { id: a.id, kind: a.kind, hp: a.hp } : null; },
      attackAnimal: (x: number, y: number) => this.playerAttackAnimal(x, y),
      setAnimalHp: (id: number, hp: number) => { const a = this.animals.find((x) => x.id === id); if (a) { a.hp = hp; return true; } return false; },
      setEveHunger: (n: number) => { this.eve.hunger = n; return this.eve.hunger; },
      checkSettlements: () => this.checkSettlements(),
      forceTrade: () => {
        this.lastTradeTick = -1000000;
        this.startTrade();
        return this.kids.some((k) => k.journey?.kind === 'trade');
      },
      setKidCarried: (i: number, id: string, n: number) => {
        const k = this.kids[i];
        if (!k) return false;
        const ex = k.carried.find((c) => c.id === id);
        if (ex) ex.count = n;
        else k.carried.push({ id, name: id, count: n });
        return true;
      },
      // Idle stillness: the top edge of Eve / a kid as last drawn.
      // Two samples while idle must be identical — no bob.
      eveDrawTop: () => this.eveLastDrawTop,
      kidDrawTop: (i = 0) => this.kids[i]?.lastDrawTop ?? null,
      spendNightWithEve: () => this.spendNightWithEve(),
      showEveNightScene: () => this.showEveNightScene(),
      hideEveNightScene: () => this.hideEveNightScene(),
      eveNightSceneVisible: () => { const el = document.getElementById('eve-night-scene'); return el ? !el.hidden : false },
      talkToKid: (i = 0) => { const k = this.kids[i]; return k ? this.talkToKid(k) : false; },
      // Grown children having children, the family home, and
      // autonomous gathering / tool-making.
      npcReproduce: () => this.npcReproduce(),
      npcPairUp: () => this.npcPairUp(),
      // A crying baby and the mother feeding it. setKidHunger(i, n)
      // sets one kid's hunger; babyCrying(i) says whether that kid
      // is a baby crying for food; eveSeekKind/kidSeekKind say what
      // the mother is doing ('baby' = on her way to feed them).
      setKidHunger: (i: number, n: number) => { const k = this.kids[i]; if (k) k.hunger = Math.max(0, Math.min(100, n)); },
      setKidThirst: (i: number, n: number) => { const k = this.kids[i]; if (k) k.thirst = Math.max(0, Math.min(100, n)); },
      isBaby: (i = 0) => { const k = this.kids[i]; return k ? this.isBaby(k) : false; },
      kidGreeting: () => document.getElementById('kid-greeting')?.textContent ?? '',
      eveGreeting: () => document.getElementById('eve-greeting')?.textContent ?? '',
      kidFoodText: () => document.getElementById('kid-food-text')?.textContent ?? '',
      eveFoodText: () => document.getElementById('eve-food-text')?.textContent ?? '',
      // Giving items: open the picker, pick a source, confirm.
      openGive: (who: 'eve' | 'kid') => this.openGive(who),
      giveSelected: () => this.giveSelected ? { ...this.giveSelected } : null,
      confirmGive: () => this.confirmGive(),
      giveItemToNpc: (who: 'eve' | 'kid', id: string) => { const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]); if (!npc) return false; if (!this.takeItem(id, 1)) return false; this.giveItemEffect(npc, who, id); return true; },
      // Thought bubbles: force one now (the random timer is slow
      // for a probe) and read what is showing.
      forceThought: (who: 'eve' | 'kid') => { const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]); if (!npc) return null; const t = this.npcThought(npc, who); npc.thoughtUntil = performance.now() + 3000; npc.thoughtText = t.text; npc.thoughtWarn = t.warn; return t; },
      thoughtText: (who: 'eve' | 'kid') => { const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]); if (!npc) return null; return (npc.thoughtUntil ?? 0) > performance.now() ? { text: npc.thoughtText ?? '', warn: npc.thoughtWarn ?? false } : null; },
      // Warnings: the toast and the HUD warning line.
      toastText: () => { const el = document.getElementById('toast'); return el ? { text: el.textContent ?? '', hidden: el.hidden, warn: el.classList.contains('warn') } : null; },
      hudWarn: () => { const el = document.getElementById('hud-warn'); return el ? { text: el.textContent ?? '', hidden: el.hidden } : null; },
      babyCrying: (i: number) => { const k = this.kids[i]; return k ? this.kidStage(k) === 'Child' && k.hunger < BABY_CRY_HUNGER : false; },
      eveSeekKind: () => this.eve.seekKind,
      kidSeekKind: (i = 0) => this.kids[i]?.seekKind ?? null,
      kidMother: (i = 0) => this.kids[i]?.mother ?? null,
      kidStarveTicks: (i = 0) => this.kids[i]?.starveTicks ?? 0,
      npcLastBirthTick: () => this.npcLastBirthTick,
      setNpcLastBirthTick: (n: number) => { this.npcLastBirthTick = n; },
      familyCenter: () => ({ ...this.familyCenter() }),
      nearHomeForWork: (x: number, y: number) => this.nearHomeForWork(x, y),
      nearHome: (x: number, y: number) => this.nearHome(x, y),
      eveAutoWork: () => this.eve.autoWork ?? null,
      kidAutoWork: (i = 0) => this.kids[i]?.autoWork ?? null,
      npcMaybeMakeTool: (who: 'eve' | 'kid') => { const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]); return npc ? this.npcMaybeMakeTool(npc) : false; },
      // Buildings: blueprints, placement, interiors.
      buildings: () => this.placedBuildings.map((b) => ({ ...b })),
      buildingAt: (x: number, y: number) => { const at = this.buildingAt(x, y); return at ? { id: at.def.id, x: at.b.x, y: at.b.y, w: at.def.w, h: at.def.h } : null; },
      isBuildingDoor: (x: number, y: number) => this.isBuildingDoor(x, y),
      isBuildingBlocked: (x: number, y: number) => this.isBuildingBlocked(x, y),
      canPlaceBuildingAt: (id: string, x: number, y: number) => this.canPlaceBuildingAt(id, x, y),
      placeBuildingAt: (blueprint: string, x: number, y: number) => this.placeBuildingAt(blueprint, x, y),
      insideBuilding: () => this.insideBuilding ? { ...this.insideBuilding } : null,
      interiorTile: () => ({ ...this.interiorTile }),
      interiorSize: (id: string) => { const def = buildingById(id); return def ? this.interiorSize(def) : null; },
      enterBuildingAt: (x: number, y: number) => { const at = this.buildingAt(x, y); return at ? this.enterBuilding(at.b) : false; },
      exitBuilding: () => this.exitBuilding(),
      // Stone Soup: the dungeon below.
      dungeonStairs: () => ({ ...this.dungeonStairs }),
      insideDungeon: () => this.insideDungeon,
      dungeonTile: () => ({ ...this.dungeonTile }),
      dungeonLayout: () => { const l = this.dungeonLayout(); return { w: l.w, h: l.h, stairs: { ...l.stairs }, monsterSpawns: l.monsterSpawns.map((s) => ({ ...s })), lootSpawns: l.lootSpawns.map((s) => ({ ...s })) }; },
      dungeonWalkable: (x: number, y: number) => isDungeonWalkable(this.dungeonLayout(), x, y),
      enterDungeon: () => this.enterDungeon(),
      exitDungeon: () => this.exitDungeon(),
      dungeonLoot: () => this.dungeonLoot.map((g) => ({ ...g })),
      dungeonMonsters: () => this.animals.filter((a) => a.dungeon).map((a) => ({ id: a.id, kind: a.kind, x: a.tile.x, y: a.tile.y, hp: a.hp })),
      setDungeonTile: (x: number, y: number) => { this.dungeonTile = { x, y }; return { ...this.dungeonTile }; },
      nearCraftingTable: () => this.nearCraftingTable(),
      basicRecipes: () => RECIPES.filter((r) => BASIC_RECIPES.has(r.id)).map((r) => r.id),
      groundItems: () => this.groundItems.map((g) => ({ ...g })),
      groundItemAt: (x: number, y: number) => this.groundItemAt(x, y),
      pickUpGroundItem: (x: number, y: number) => this.pickUpGroundItem(x, y),
      dropGroundItem: (id: string, name: string, n: number, x: number, y: number) => this.dropGroundItem(id, name, n, x, y),
      // Farming (v85): mushrooms, grass, dirt patches, wheat, wells, water.
      isMushroom: (x: number, y: number) => World.isMushroom(x, y),
      gatherMushroom: (x: number, y: number) => this.gatherMushroom(x, y),
      findNearestMushroom: (x: number, y: number) => this.findNearestMushroom(x, y),
      cutGrassAt: (x: number, y: number) => this.cutGrassAt(x, y),
      canTillAt: (x: number, y: number) => this.canTillAt(x, y),
      tillAt: (x: number, y: number) => this.tillAt(x, y),
      dirtPatches: () => this.dirtPatches.map((d) => ({ x: d.x, y: d.y, crop: d.crop ? { ...d.crop } : null, stage: this.wheatStageAt(d) })),
      dirtPatchAt: (x: number, y: number) => { const d = this.dirtPatchAt(x, y); return d ? { x: d.x, y: d.y, crop: d.crop ? { ...d.crop } : null, stage: this.wheatStageAt(d) } : null; },
      plantWheatAt: (x: number, y: number) => this.plantWheatAt(x, y),
      harvestWheatAt: (x: number, y: number) => this.harvestWheatAt(x, y),
      isPlacedWell: (x: number, y: number) => this.isPlacedWell(x, y),
      canPlaceWellAt: (x: number, y: number) => this.canPlaceWellAt(x, y),
      placeWellAt: (x: number, y: number) => this.placeWellAt(x, y),
      placedWells: () => this.placedWells.map((w) => ({ ...w })),
      removePlacedAt: (x: number, y: number) => this.removePlacedAt(x, y),
      fillBottleAt: (x: number, y: number) => this.fillBottleAt(x, y),
      drinkBottle: () => this.drinkBottle(),
      drinkFromWell: (x: number, y: number) => this.drinkFromWell(x, y),
      nearCraftingTableAt: (x: number, y: number) => this.nearCraftingTableAt(x, y),
      npcCraftTool: (who: 'eve' | 'kid', tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe') => this.npcCraftTool(who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]), tool),
      npcMaybeMakeBottle: (who: 'eve' | 'kid') => this.npcMaybeMakeBottle(who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0])),
      eveBottle: () => this.eve.bottle ?? null,
      kidBottle: (i = 0) => this.kids[i]?.bottle ?? null,
      npcDropGround: (who: 'eve' | 'kid' = 'eve') => this.npcDropGround(who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]), who),
      hasGoldenApple: () => this.hasGoldenApple(),
      hunger: () => this.hunger,
      thirst: () => this.thirst,
      setHunger: (n: number) => { this.hunger = Math.max(0, Math.min(100, n)); this.updateHud(); },
      setThirst: (n: number) => { this.thirst = Math.max(0, Math.min(100, n)); this.updateHud(); },
      stamina: () => this.stamina,
      setStamina: (n: number) => { this.stamina = Math.max(0, Math.min(100, n)); this.updateHud(); },
      // The 24-hour clock: day, time, season, darkness, and the
      // dev-tools time control.
      day: () => this.day,
      hour: () => this.hour,
      minute: () => this.minute,
      timeString: () => this.timeString,
      season: () => this.season,
      darkness: () => this.darkness,
      isNight: () => this.isNight,
      // Who is asleep for the night: Eve and each kid, by name.
      sleeping: () => ({ eve: this.eve.sleeping === true, kids: this.kids.map((k) => ({ name: k.name, sleeping: k.sleeping === true })) }),
      gameMinutes: () => this.gameMinutes,
      setGameMinutes: (n: number) => { this.gameMinutes = n; this.updateReadout(); },
      timeScale: () => this.timeScale,
      setTimeScale: (s: number) => this.setTimeScale(s),
      sleepInBed: () => this.sleepInBed(),
      wait: (m: number | 'morning') => this.wait(m),
      // The sun's shadow (direction, length, strength) — null at night.
      sunShadow: () => this.sunShadow(),
      // Is the world point (px, py) in the shade of a tree?
      inTreeShade: (px: number, py: number) => this.inTreeShade(px, py),
      bagWeight: () => this.bagWeight(),
      carriedWeight: () => this.carriedWeight(),
      maxCarry: () => this.maxCarry(),
      isOverencumbered: () => this.isOverencumbered(),
      hasBackpack: () => this.hasBackpack(),
      ailments: () => this.ailments().map((a) => ({ ...a })),
      eatItem: (id: string) => this.eatItem(id),
      drinkAt: (x: number, y: number) => this.drinkAt(x, y),
      drinkWaterInFront: () => this.drinkWaterInFront(),
      gatherBerry: (x: number, y: number) => this.gatherBerry(x, y),
      treeHpAt: (x: number, y: number) => World.treeHpAt(x, y),
      chopAt: (x: number, y: number) => this.chopAt(x, y),
      saplings: () => World.saplingEntries(),
      isSapling: (x: number, y: number) => World.isSapling(x, y),
      saplingStageAt: (x: number, y: number) => World.saplingStageAt(x, y, this.clock.tick),
      plantedTrees: () => World.plantedTreeEntries(),
      isPlantedTree: (x: number, y: number) => World.isPlantedTree(x, y),
      canPlantSaplingAt: (x: number, y: number) => this.canPlantSaplingAt(x, y),
      plantSaplingAt: (x: number, y: number) => this.plantSaplingAt(x, y),
      heldSaplingHand: () => this.heldSaplingHand(),
      saplingCount: () => this.countOf('sapling'),
      eve: () => ({ tile: { ...this.eve.tile }, facing: { ...this.eve.facing }, favor: this.eve.favor }),
      eveNeeds: () => ({ hunger: this.eve.hunger, thirst: this.eve.thirst, energy: this.eve.energy, seekKind: this.eve.seekKind }),
      setEveNeeds: (h: number, t: number, e: number) => {
        this.eve.hunger = Math.max(0, Math.min(100, h));
        this.eve.thirst = Math.max(0, Math.min(100, t));
        this.eve.energy = Math.max(0, Math.min(100, e));
        this.eve.seekKind = null;
      },
      kidNeeds: () => { const k = this.kids[0]; return k ? { hunger: k.hunger, thirst: k.thirst, energy: k.energy, seekKind: k.seekKind } : null; },
      setKidNeeds: (h: number, t: number, e: number) => {
        const k = this.kids[0];
        if (!k) return false;
        k.hunger = Math.max(0, Math.min(100, h));
        k.thirst = Math.max(0, Math.min(100, t));
        k.energy = Math.max(0, Math.min(100, e));
        k.seekKind = null;
        return true;
      },
      giveBerryToEve: () => this.giveBerryToEve(),
      giveBerryToKid: () => this.giveBerryToKid(),
      hasBerry: () => this.hasBerry(),
      eveWork: () => this.eve.work,
      kidWork: () => (this.kids[0] ? this.kids[0].work : null),
      assignWork: (who: 'eve' | 'kid', work: 'wood' | 'berries' | 'stone') => this.assignWork(who, work),
      stopWork: (who: 'eve' | 'kid') => this.stopWork(who),
      // The tool an NPC actually carries — null until you give them one.
      eveTool: () => this.eve.tool,
      kidTool: () => (this.activeKid ?? this.kids[0])?.tool ?? null,
      giveTool: (who: 'eve' | 'kid', tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe') => this.giveTool(who, tool),
      takeTool: (who: 'eve' | 'kid') => this.takeTool(who),
      placedChests: () => this.placedChests.map((c) => ({ x: c.x, y: c.y, items: c.items.map((s) => ({ ...s })) })),
      isPlacedChest: (x: number, y: number) => this.isPlacedChest(x, y),
      canPlaceChestAt: (x: number, y: number) => this.canPlaceChestAt(x, y),
      placeChestAt: (x: number, y: number) => this.placeChestAt(x, y),
      openChest: (x: number, y: number) => this.openChest(x, y),
      takeFromChest: (id: string) => this.takeFromChest(id),
      storeToChest: (id: string) => this.storeToChest(id),
      placedWalls: () => this.placedWalls.map((w) => ({ ...w })),
      isPlacedWall: (x: number, y: number) => this.isPlacedWall(x, y),
      canPlaceWallAt: (x: number, y: number) => this.canPlaceWallAt(x, y),
      placeWallAt: (x: number, y: number) => this.placeWallAt(x, y),
      boulderHpAt: (x: number, y: number) => World.boulderHpAt(x, y),
      mineAt: (x: number, y: number) => this.mineAt(x, y),
      eveCarried: () => this.eve.carried.map((s) => ({ ...s })),
      kidCarried: () => (this.kids[0] ? this.kids[0].carried.map((s) => ({ ...s })) : []),
      setNpcCarried: (who: 'eve' | 'kid', id: string, n: number) => {
        const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
        if (!npc) return false;
        this.npcAddCarried(npc, id, ITEM_DEFS[id]?.name ?? id, n);
        return true;
      },
      npcCarriedWeight: (who: 'eve' | 'kid') => {
        const npc = who === 'eve' ? this.eve : (this.activeKid ?? this.kids[0]);
        return npc ? this.npcCarriedWeight(npc) : 0;
      },
      kidGrowth: () => {
        const k = this.kids[0];
        if (!k) return null;
        const stage = this.kidStage(k) ?? 'Child';
        const age = this.clock.tick - k.bornTick;
        return { stage, pct: stage === 'Adult' ? 100 : Math.floor(((age % KID_GROW_TICKS) / KID_GROW_TICKS) * 100) };
      },
      eveRender: () => ({ ...this.eve.lastRenderTile }),
      kidRender: () => { const k = this.kids[0]; return k ? { ...k.lastRenderTile } : null; },
      talkToEve: () => this.talkToEve(),
      equipment: () => ({ ...this.equipment }),
      skills: () => this.skills.map((s) => ({ ...s })),
      menuTab: () => this.menuTab,
      setName: (n: string) => this.setName(n),
      gainXp: (n: number) => this.gainXp(n),
      damage: (n: number) => this.damage(n),
      heal: (n: number) => this.heal(n),
      teleport: (x: number, y: number) => {
        if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000) return false;
        this.world.ensureTile(x, y);
        this.tile = { x, y };
        this.prevTile = { x, y };
        return true;
      },
    };

    // A brand-new player gets one line of guidance: what to do
    // first. It shows once, a few seconds after the world appears.
    if (!save) {
      window.setTimeout(() => {
        this.showToast('Chop a tree for wood, then talk to Eve. Tap the menu (top left) to save.', false);
      }, 2500);
    }

    requestAnimationFrame((t) => this.frame(t));
  }

  /** Wire the zoom, menu and options buttons + the overlay panels. */
  private wireControls(): void {
    // The build number and the latest update, top right of the menu.
    const verNum = document.getElementById('menu-version-num');
    if (verNum) verNum.textContent = `v${HOLLOWVALE_VERSION}`;
    const verNote = document.getElementById('menu-version-note');
    if (verNote) verNote.textContent = RECENT_UPDATE;
    // Zoom buttons (+ / -): tap steps the zoom x1.25, clamped 0.25x..5x.
    document.querySelectorAll<HTMLButtonElement>('#zoom button[data-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setZoom(this.zoom * (btn.dataset.zoom === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP));
      });
    });

    const overlay = document.getElementById('overlay') as HTMLElement | null;
    const menuPanel = document.getElementById('menu-panel') as HTMLElement | null;
    const worldmapPanel = document.getElementById('worldmap-panel') as HTMLElement | null;
    const evePanel = document.getElementById('eve-panel') as HTMLElement | null;
    if (!overlay || !menuPanel || !worldmapPanel || !evePanel) return;
    const showOverlay = (panel: 'menu' | 'worldmap' | 'eve' | 'devtools') => this.showOverlayPanel(panel);
    const hideOverlay = () => {
      overlay.hidden = true;
    };
    // Menu tabs (Bag / Equipment / Skills / Stats / Body / Logbook /
    // Crafting / Options) switch the content inside the menu panel.
    document.querySelectorAll<HTMLButtonElement>('#menu-tabs button[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.menuTab = btn.dataset.tab as 'bag' | 'equipment' | 'skills' | 'stats' | 'body' | 'logbook' | 'crafting' | 'options';
        document.querySelectorAll<HTMLButtonElement>('#menu-tabs button').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        document.querySelectorAll<HTMLElement>('#menu-tab-content > div').forEach((d) => {
          d.hidden = d.getAttribute('data-content') !== this.menuTab;
        });
        this.renderMenuTab();
      });
    });
    // Tapping the health UI (HUD) opens the menu — the HUD is the menu
    // button now; there is no separate menu button on screen.
    document.getElementById('hud')?.addEventListener('click', () => {
      showOverlay('menu');
    });
    // The Wait button under the health bars: one tap passes an
    // hour (the world lives on while you wait). It must not open
    // the menu, so the click stops here.
    document.getElementById('hud-wait')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.wait(60);
    });
    // The small button under the minimap opens the world map.
    document.getElementById('worldmap-btn')?.addEventListener('click', () => {
      showOverlay('worldmap');
    });
    document.getElementById('worldmap-close')?.addEventListener('click', hideOverlay);
    // World map zoom: +/− step the scale x1.5, clamped 1..16 px/tile.
    const zoomMap = (dir: 1 | -1) => {
      this.mapScale = Math.min(
        MAP_SCALE_MAX,
        Math.max(MAP_SCALE_MIN, this.mapScale * (dir > 0 ? MAP_ZOOM_STEP : 1 / MAP_ZOOM_STEP)),
      );
      this.renderWorldMap();
    };
    document.getElementById('map-zoom-in')?.addEventListener('click', () => zoomMap(1));
    document.getElementById('map-zoom-out')?.addEventListener('click', () => zoomMap(-1));
    // World map scroll: drag the canvas to pan. Dragging right pulls
    // the map right, so the view moves left (centre tile decreases).
    let drag: { startX: number; startY: number; center: Vec } | null = null;
    this.worldmapCanvas.addEventListener('pointerdown', (e) => {
      drag = { startX: e.clientX, startY: e.clientY, center: { ...this.mapCenter } };
      try {
        this.worldmapCanvas.setPointerCapture(e.pointerId);
      } catch {
        /* pointer capture is best-effort */
      }
    });
    this.worldmapCanvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.mapCenter = {
        x: drag.center.x - (e.clientX - drag.startX) / this.mapScale,
        y: drag.center.y - (e.clientY - drag.startY) / this.mapScale,
      };
      this.renderWorldMap();
    });
    const endDrag = (e?: PointerEvent) => {
      // A tap (not a drag) on a settlement dot travels there:
      // the trip costs 1 game minute per tile, and you arrive at
      // the settlement's edge. Tapping anywhere else does nothing.
      if (e && drag) {
        const moved = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
        if (moved < 8) {
          const rect = this.worldmapCanvas.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const S = this.worldmapCanvas.width;
          const scale = this.mapScale;
          const tx = Math.floor(this.mapCenter.x + (px - S / 2) / scale);
          const ty = Math.floor(this.mapCenter.y + (py - S / 2) / scale);
          const near = this.allSettlements().find((s) => Math.max(Math.abs(s.x - tx), Math.abs(s.y - ty)) <= 2);
          if (near) this.travelToSettlement(near);
        }
      }
      drag = null;
    };
    this.worldmapCanvas.addEventListener('pointerup', endDrag);
    this.worldmapCanvas.addEventListener('pointercancel', () => { drag = null; });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) hideOverlay();
    });
    document.getElementById('menu-resume')?.addEventListener('click', hideOverlay);
    // Dev tools: opened from the Options tab, it sits on the main
    // screen (its own panel) with the time control — 1x / 5x / 100x /
    // 1000x / Pause, like the Adventure game. Closing it returns to
    // the menu.
    document.getElementById('opt-devtools')?.addEventListener('click', () => showOverlay('devtools'));
    document.getElementById('devtools-close')?.addEventListener('click', () => showOverlay('menu'));
    document.querySelectorAll('#devtools-panel [data-timescale]').forEach((b) => {
      b.addEventListener('click', () => {
        this.setTimeScale(Number((b as HTMLElement).dataset.timescale));
      });
    });
    this.syncDevButtons();
    // Era skip: jump years ahead and report what grew.
    document.querySelectorAll('#devtools-panel [data-skip-years]').forEach((b) => {
      b.addEventListener('click', () => {
        const n = Number((b as HTMLElement).dataset.skipYears);
        if (!n) return;
        const r = this.skipYears(n);
        const status = document.getElementById('dev-skip-status');
        if (status) {
          const parts = [`${r.years} years passed`];
          if (r.cities) parts.push(`${r.cities} ${r.cities === 1 ? 'city' : 'cities'}`);
          if (r.towns) parts.push(`${r.towns} ${r.towns === 1 ? 'town' : 'towns'}`);
          if (r.villages) parts.push(`${r.villages} ${r.villages === 1 ? 'village' : 'villages'}`);
          if (r.hamlets) parts.push(`${r.hamlets} ${r.hamlets === 1 ? 'hamlet' : 'hamlets'}`);
          if (r.newSettlements.length) parts.push(`new: ${r.newSettlements.join(', ')}`);
          parts.push(`${r.roads} road tiles`);
          status.textContent = parts.join(' · ') + '.';
        }
        this.save();
        this.renderWorldMap();
      });
    });
    document.getElementById('eve-close')?.addEventListener('click', hideOverlay);
    document.getElementById('eve-give')?.addEventListener('click', () => this.giveEveAppleFromDialogue());
    document.getElementById('eve-berry')?.addEventListener('click', () => this.giveBerryToEve());
    document.getElementById('eve-give-item')?.addEventListener('click', () => this.openGive('eve'));
    // Quests: ask Eve for the next one, turn in the one you have.
    document.getElementById('eve-quest-take')?.addEventListener('click', () => { this.takeQuest(); this.syncQuestButtons(); });
    document.getElementById('eve-quest-complete')?.addEventListener('click', () => { this.completeQuest(); this.syncQuestButtons(); });
    document.getElementById('eve-night')?.addEventListener('click', () => this.spendNightWithEve());
    document.getElementById('eve-night-close')?.addEventListener('click', () => this.hideEveNightScene());
    // Game over: respawn at home, or save and back to the menu.
    document.getElementById('gameover-respawn')?.addEventListener('click', () => this.respawn());
    document.getElementById('gameover-menu')?.addEventListener('click', () => this.goToMainMenu());
    // Save on close: a closed tab or a crash never loses the run.
    // beforeunload covers desktop, pagehide covers iOS Safari.
    window.addEventListener('beforeunload', () => { if (!this.dead) this.save(); });
    window.addEventListener('pagehide', () => { if (!this.dead) this.save(); });
    // Work assignment: give Eve or your child a job, or stop it so
    // they go back to their regular behavior.
    document.getElementById('eve-work-wood')?.addEventListener('click', () => this.assignWork('eve', 'wood'));
    document.getElementById('eve-work-berries')?.addEventListener('click', () => this.assignWork('eve', 'berries'));
    document.getElementById('eve-work-stone')?.addEventListener('click', () => this.assignWork('eve', 'stone'));
    document.getElementById('eve-work-stop')?.addEventListener('click', () => this.stopWork('eve'));
    // Give Eve a tool — she only holds (and shows) one you gave her.
    document.getElementById('eve-give-axe')?.addEventListener('click', () => this.giveTool('eve', 'woodAxe'));
    document.getElementById('eve-give-pickaxe')?.addEventListener('click', () => this.giveTool('eve', 'woodPickaxe'));
    document.getElementById('eve-give-scythe')?.addEventListener('click', () => this.giveTool('eve', 'scythe'));
    document.getElementById('eve-give-hoe')?.addEventListener('click', () => this.giveTool('eve', 'stoneHoe'));
    document.getElementById('eve-take-tool')?.addEventListener('click', () => this.takeTool('eve'));
    document.getElementById('kid-close')?.addEventListener('click', () => { this.activeKid = null; hideOverlay(); });
    document.getElementById('kid-berry')?.addEventListener('click', () => this.giveBerryToKid());
    document.getElementById('kid-give-item')?.addEventListener('click', () => this.openGive('kid'));
    // The give picker: tap a hand or a bag item to pick it, then
    // confirm (or cancel and go back to the NPC's dialogue).
    document.getElementById('give-confirm')?.addEventListener('click', () => this.confirmGive());
    document.getElementById('give-cancel')?.addEventListener('click', () => this.closeGive());
    document.getElementById('give-panel')?.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('[data-give-bag], [data-give-hand]') as HTMLElement | null;
      if (!t) return;
      const bagId = t.getAttribute('data-give-bag');
      const hand = t.getAttribute('data-give-hand') as 'left' | 'right' | null;
      if (bagId) this.giveSelected = { source: 'bag', id: bagId };
      else if (hand) {
        const s = this.hands[hand];
        if (!s) return;
        this.giveSelected = { source: hand, id: s.id };
      }
      this.renderGivePanel();
    });
    document.getElementById('kid-work-wood')?.addEventListener('click', () => this.assignWork('kid', 'wood'));
    document.getElementById('kid-work-berries')?.addEventListener('click', () => this.assignWork('kid', 'berries'));
    document.getElementById('kid-work-stone')?.addEventListener('click', () => this.assignWork('kid', 'stone'));
    document.getElementById('kid-work-stop')?.addEventListener('click', () => this.stopWork('kid'));
    // Give your child a tool — they only hold (and show) one you gave them.
    document.getElementById('kid-give-axe')?.addEventListener('click', () => this.giveTool('kid', 'woodAxe'));
    document.getElementById('kid-give-pickaxe')?.addEventListener('click', () => this.giveTool('kid', 'woodPickaxe'));
    document.getElementById('kid-give-scythe')?.addEventListener('click', () => this.giveTool('kid', 'scythe'));
    document.getElementById('kid-give-hoe')?.addEventListener('click', () => this.giveTool('kid', 'stoneHoe'));
    document.getElementById('kid-take-tool')?.addEventListener('click', () => this.takeTool('kid'));
    document.getElementById('apple-pickup')?.addEventListener('click', () => {
      if (this.pickUpGoldenApple()) this.syncApplePickupButton();
    });
    document.getElementById('eve-talk')?.addEventListener('click', () => this.talkToEve());
    // Hand slots beside the D-pad: tapping one SELECTS that hand
    // for use — it highlights yellow and the item stays in the
    // slot (tapping never unequips it). A selected hand is the one
    // you place from (tap a tile) or swing with. A tool/weapon
    // swings at once on the tap that selects it, so one tap still
    // chops like it used to; tapping the selected hand again
    // swings again. A selected placeable toggles off instead,
    // since you place it by tapping a tile. To take an item out of
    // a hand, use Unequip on the Equipment tab.
    // This listens for pointerup (not click): on a real phone a
    // tap's click is flaky (iOS sometimes swallows it) — the same
    // reason the canvas tap uses pointerup. The downOnHand guard
    // keeps a bag drag that ends over the hand from firing it:
    // a drag starts on a bag row, so the press did not begin on
    // the hand.
    for (const hand of ['left', 'right'] as const) {
      const el = document.getElementById(`hand-${hand}`);
      if (!el) continue;
      let downOnHand = false;
      el.addEventListener('pointerdown', () => { downOnHand = true; });
      el.addEventListener('pointercancel', () => { downOnHand = false; });
      el.addEventListener('pointerup', () => {
        if (!downOnHand) return;
        downOnHand = false;
        const stack = this.hands[hand];
        if (this.insideDungeon) {
          // Down in the dungeon a hand tap is only ever a swing:
          // punch the monster in front of you (or select the hand
          // to swing the weapon in it). No drinking, chopping or
          // mushroom-picking — the surface is not here. Select
          // the hand first, so the weapon in it is the one that
          // swings.
          this.selectedHand = hand;
          this.renderHands();
          this.punchAnimalNearPlayer();
          return;
        }
        if (!stack) {
          // An empty hand is a fist. If an animal is within
          // reach (2 tiles), tapping the hand punches it — a
          // chicken takes two punches, then it dies and drops
          // its meat, which you can pick up and eat. That is the
          // tap you meant when something is close enough to hit.
          if (this.punchAnimalNearPlayer()) {
            this.selectedHand = hand;
            this.renderHands();
            return;
          }
          // Facing water with an empty hand: cup a drink from it.
          if (this.drinkWaterInFront()) {
            this.selectedHand = hand;
            this.renderHands();
            return;
          }
          // An empty hand still swings at the tree in front — you
          // do not need to be holding wood to chop a tree. Bare
          // hands work, the same as tapping the tree itself. But
          // first: if you are standing on (or right by) a mushroom,
          // tapping the empty hand picks it up into that hand —
          // that is the tap you meant.
          if (this.pickUpMushroomNear(hand)) {
            this.selectedHand = hand;
            this.renderHands();
            return;
          }
          this.selectedHand = null;
          this.renderHands();
          this.attackTreeInFront();
          return;
        }
        const id = stack.id;
        const isPlaceable = id === 'bed' || id === 'sapling' || id === 'craftingTable' || id === 'plank' || id === 'chest' || id === 'wall' || id === 'waterWell';
        // A hand holding mushrooms: tapping it while you are on
        // (or right by) a mushroom picks up one more into the
        // stack — one per tap, never two at a time — so you can
        // gather a handful by tapping the button. It also selects
        // the hand, so you can still eat from it after.
        if (id === 'mushroom') {
          if (this.pickUpMushroomNear(hand)) {
            this.selectedHand = hand;
            this.renderHands();
            return;
          }
        }
        // A full wooden water bottle: tapping the hand drinks from
        // it (+20 thirst) and leaves an empty bottle behind.
        if (id === 'waterBottleFull') {
          this.drinkBottle();
          return;
        }
        if (this.selectedHand !== hand) {
          this.selectedHand = hand;
          this.renderHands();
          if (!isPlaceable) this.attackTreeInFront();
          return;
        }
        if (isPlaceable) {
          this.selectedHand = null;
          this.renderHands();
          return;
        }
        this.attackTreeInFront();
      });
    }
    // Chest panel: Take moves a stack out of the chest, Store puts
    // one of yours in (delegated — the panel re-renders).
    document.getElementById('chest-panel')?.addEventListener('click', (e) => {
      const takeBtn = (e.target as HTMLElement).closest('button[data-chest-take]') as HTMLButtonElement | null;
      if (takeBtn && takeBtn.dataset.chestTake) {
        this.takeFromChest(takeBtn.dataset.chestTake);
        return;
      }
      const storeBtn = (e.target as HTMLElement).closest('button[data-chest-store]') as HTMLButtonElement | null;
      if (storeBtn && storeBtn.dataset.chestStore) {
        this.storeToChest(storeBtn.dataset.chestStore);
        return;
      }
    });
    document.getElementById('chest-close')?.addEventListener('click', hideOverlay);
    // Bag equip buttons: tap Left / Right on an item row to put that
    // stack in the hand, or Eat on a food item (delegated — the rows
    // re-render).
    document.getElementById('menu-tab-content')?.addEventListener('click', (e) => {
      const unequipBtn = (e.target as HTMLElement).closest('button[data-unequip]') as HTMLButtonElement | null;
      if (unequipBtn && unequipBtn.dataset.unequip) {
        if (this.unequipHand(unequipBtn.dataset.unequip as 'left' | 'right')) this.renderMenuTab();
        return;
      }
      const eatBtn = (e.target as HTMLElement).closest('button[data-eat]') as HTMLButtonElement | null;
      if (eatBtn && eatBtn.dataset.eat) {
        if (this.eatItem(eatBtn.dataset.eat)) this.renderMenuTab();
        return;
      }
      const dropBtn = (e.target as HTMLElement).closest('button[data-drop]') as HTMLButtonElement | null;
      if (dropBtn && dropBtn.dataset.drop) {
        if (this.dropBagItem(dropBtn.dataset.drop)) this.renderMenuTab();
        return;
      }
      const craftBtn = (e.target as HTMLElement).closest('button[data-craft]') as HTMLButtonElement | null;
      if (craftBtn && craftBtn.dataset.craft) {
        if (this.craft(craftBtn.dataset.craft)) this.renderMenuTab();
        return;
      }
      // Shop: buy from / sell to the traveling trader.
      const buyBtn = (e.target as HTMLElement).closest('button[data-buy]') as HTMLButtonElement | null;
      if (buyBtn && buyBtn.dataset.buy) {
        if (this.buyFromShop(buyBtn.dataset.buy)) this.renderMenuTab();
        return;
      }
      const sellBtn = (e.target as HTMLElement).closest('button[data-sell]') as HTMLButtonElement | null;
      if (sellBtn && sellBtn.dataset.sell) {
        if (this.sellToShop(sellBtn.dataset.sell)) this.renderMenuTab();
        return;
      }
      // Waiting: fast-forward time from the Bag tab. The world keeps
      // living while you wait; renderMenuTab refreshes the time shown.
      const waitBtn = (e.target as HTMLElement).closest('button[data-wait]') as HTMLButtonElement | null;
      if (waitBtn && waitBtn.dataset.wait) {
        const w = waitBtn.dataset.wait;
        this.wait(w === 'morning' ? 'morning' : Number(w));
        return;
      }
      // Tapping a bag grid slot selects it (an action row appears
      // below the grid); tapping it again deselects it.
      const slot = (e.target as HTMLElement).closest('[data-bag-select]') as HTMLElement | null;
      if (slot && slot.dataset.bagSelect) {
        const id = slot.dataset.bagSelect;
        this.selectedBagItem = this.selectedBagItem === id ? null : id;
        this.renderMenuTab();
        return;
      }
      const btn = (e.target as HTMLElement).closest('button[data-equip]') as HTMLButtonElement | null;
      if (!btn) return;
      const hand = btn.dataset.hand as 'left' | 'right';
      const itemId = btn.dataset.equip;
      if (!hand || !itemId) return;
      if (this.equipHand(hand, itemId)) this.renderMenuTab();
    });
    // Tapping the world: a tree within 2 tiles gets chopped (1 wood
    // + Woodcutting XP per hit), Eve within 2 tiles gets talked to,
    // water within 2 tiles gets drunk from (+20 thirst), and a bush
    // within 2 tiles gives a berry. The tap's screen point converts
    // back to a world tile (inverse of the render transform).
    // Hold-to-place a bed: with a bed in a hand, press and hold the
    // canvas for 250ms and the tile under your finger highlights
    // yellow (red if it cannot take a bed); drag to move the
    // highlight, and release to place the bed there. A quick tap
    // (under 250ms) is a normal tap instead, so you can still chop
    // trees and talk to Eve while holding a bed.
    const tileAt = (e: PointerEvent): { x: number; y: number } => {
      const p = this.playerPixel();
      const visW = this.viewW / this.zoom;
      const visH = this.viewH / this.zoom;
      const camX = p.x - visW / 2;
      const camY = p.y - visH / 2;
      return {
        x: Math.floor((camX + e.clientX / this.zoom) / TILE),
        y: Math.floor((camY + e.clientY / this.zoom) / TILE),
      };
    };
    // No iOS double-tap zoom, no pinch zoom: the game is a
    // full-screen touch surface and a double-tap must stay a tap,
    // not a browser zoom. The viewport meta and touch-action: none
    // already say this; these two listeners are the backstop for
    // the gestures Safari still fires (dblclick on a fast double
    // tap, gesturestart on a pinch).
    this.canvas.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('gesturechange', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      // Hold-to-place only when a placeable hand is SELECTED.
      // Merely carrying a table (or bed, or plank) in a hand must
      // NOT turn every press-and-hold on a tree into a failed
      // placement that swallows the chop — that is how crafting a
      // table took away your ability to cut trees by hand: the
      // hold timer fired, the placement failed on the tree tile,
      // and the tap returned early without ever chopping.
      const sel = this.selectedHand ? this.hands[this.selectedHand] : null;
      const held = sel && (sel.id === 'bed' || sel.id === 'sapling' || sel.id === 'craftingTable' || sel.id === 'plank' || sel.id === 'chest' || sel.id === 'wall' || sel.id === 'waterWell' || isBlueprintId(sel.id))
        ? { hand: this.selectedHand, item: sel.id } : null;
      if (held) {
        this.placeTarget = tileAt(e);
        this.placeHoldTimer = window.setTimeout(() => {
          this.placeHoldTimer = null;
          this.placingItem = held.item;
        }, 250);
        return;
      }
      // Hold-to-till: a stone hoe in a hand, held down on grass.
      // After 250ms the tile under the finger is selected (it
      // highlights yellow) until you let go, when it is tilled.
      const hoeHand = this.selectedHand ?? (this.hands.left?.id === 'stoneHoe' ? 'left' : this.hands.right?.id === 'stoneHoe' ? 'right' : null);
      if (hoeHand && this.hands[hoeHand]?.id === 'stoneHoe') {
        const t = tileAt(e);
        this.tillHoldTimer = window.setTimeout(() => {
          this.tillHoldTimer = null;
          this.tillingTile = t;
        }, 250);
      }
      // Hold-to-drop: a non-placeable item (raw wood, a tool, food)
      // in the SELECTED hand, held down. After 250ms a yellow drop
      // square appears under the finger; drag it near you (never
      // further than 2 tiles) and let go to drop the stack there.
      // Placeables keep their hold-to-place above, and the hoe
      // keeps its hold-to-till — only the rest drop. Never on a
      // tile you are trying to interact with (a mushroom, a pile,
      // a well, a person, the apple) — a tap there should pick it
      // up or talk, not drop what you are holding.
      if (sel && sel.id !== 'stoneHoe') {
        const t0 = tileAt(e);
        const interactive = World.isMushroom(t0.x, t0.y)
          || !!this.groundItemAt(t0.x, t0.y)
          || this.isPlacedWell(t0.x, t0.y)
          || !!this.dirtPatchAt(t0.x, t0.y)
          || this.isBuildingDoor(t0.x, t0.y)
          || (!this.goldenAppleTaken && t0.x === Game.GOLDEN_APPLE_TILE.x && t0.y === Game.GOLDEN_APPLE_TILE.y)
          || Math.max(Math.abs(t0.x - this.eve.tile.x), Math.abs(t0.y - this.eve.tile.y)) <= 1
          || this.kids.some((k) => Math.max(Math.abs(t0.x - k.tile.x), Math.abs(t0.y - k.tile.y)) <= 1);
        if (!interactive) {
          const t = this.clampDropTarget(t0);
          this.dropTarget = t;
          this.dropHoldTimer = window.setTimeout(() => {
            this.dropHoldTimer = null;
            this.droppingItem = sel.id;
          }, 250);
        }
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.placingItem) this.placeTarget = tileAt(e);
      if (this.tillingTile) this.tillingTile = tileAt(e);
      if (this.droppingItem) this.dropTarget = this.clampDropTarget(tileAt(e));
    });
    this.canvas.addEventListener('pointercancel', () => {
      if (this.placeHoldTimer !== null) { window.clearTimeout(this.placeHoldTimer); this.placeHoldTimer = null; }
      this.placingItem = null;
      this.placeTarget = null;
      if (this.tillHoldTimer !== null) { window.clearTimeout(this.tillHoldTimer); this.tillHoldTimer = null; }
      this.tillingTile = null;
      if (this.dropHoldTimer !== null) { window.clearTimeout(this.dropHoldTimer); this.dropHoldTimer = null; }
      this.droppingItem = null;
      this.dropTarget = null;
    });
    // Tap to interact. This listens for pointerup (not click): on a
    // real phone a tap's click is flaky (iOS sometimes swallows it),
    // while pointerup fires every time the finger lifts. Eve and the
    // golden apple use a forgiving radius around their sprite centre
    // (20px — a bit more than half a tile) instead of an exact tile,
    // because a finger rarely lands on the exact tile centre, and at
    // low zoom a tile is only a few pixels wide. The radius stays
    // under 32px so a tap on the apple (one tile from Eve) does not
    // open her dialogue instead.
    this.canvas.addEventListener('pointerup', (e) => {
      if (this.placeHoldTimer !== null) { window.clearTimeout(this.placeHoldTimer); this.placeHoldTimer = null; }
      if (this.tillHoldTimer !== null) { window.clearTimeout(this.tillHoldTimer); this.tillHoldTimer = null; }
      if (this.dropHoldTimer !== null) { window.clearTimeout(this.dropHoldTimer); this.dropHoldTimer = null; }
      // Letting go after a hold with a hoe tills the tile it was
      // held on — the grass turns into a lumpy brown dirt patch.
      // A quick tap never sets tillingTile (the 250ms timer never
      // fires), so a tap falls through to the normal interactions.
      if (this.tillingTile) {
        const t = this.tillingTile;
        this.tillingTile = null;
        this.tillAt(t.x, t.y);
        return;
      }
      // In the dungeon: a tap on the stairs climbs back up.
      // The dungeon has its own zoom and camera (see
      // renderDungeon), so the tap is converted with those.
      if (this.insideDungeon) {
        const { z, camX, camY } = this.dungeonView();
        const wx = camX + e.clientX / z;
        const wy = camY + e.clientY / z;
        const tx = Math.floor(wx / TILE);
        const ty = Math.floor(wy / TILE);
        const layout = this.dungeonLayout();
        if (tx === layout.stairs.x && ty === layout.stairs.y) this.exitDungeon();
        return;
      }
      // Inside a building: a tap on the exit door leaves. The
      // interior has its own zoom and camera (see renderInterior),
      // so the tap is converted with those, not the overworld's.
      if (this.insideBuilding) {
        const def = buildingById(this.insideBuilding.id);
        if (def) {
          const size = this.interiorSize(def);
          const roomW = size.w * TILE, roomH = size.h * TILE;
          const z = Math.max(0.5, Math.min(5, Math.min(this.viewW / (roomW + 48), this.viewH / (roomH + 48))));
          const camX = roomW / 2 - this.viewW / (2 * z);
          const camY = roomH / 2 - this.viewH / (2 * z);
          const wx = camX + e.clientX / z;
          const wy = camY + e.clientY / z;
          const tx = Math.floor(wx / TILE);
          const ty = Math.floor(wy / TILE);
          const exit = this.interiorExit(size);
          if (tx === exit.x && ty === exit.y) this.exitBuilding();
        }
        return;
      }
      // Releasing after a hold places the item on the highlighted
      // tile (or nowhere, if it cannot take one) — it is not a tap.
      if (this.placingItem) {
        const item = this.placingItem;
        this.placingItem = null;
        if (this.placeTarget) this.placeItemAt(item, this.placeTarget.x, this.placeTarget.y);
        this.placeTarget = null;
        return;
      }
      // Releasing after a hold with a droppable item drops the
      // stack from the selected hand onto the highlighted tile (or
      // nowhere, if the tile cannot take a pile) — it is not a tap.
      if (this.droppingItem) {
        const hand = this.selectedHand;
        this.droppingItem = null;
        if (hand && this.dropTarget) this.dropHandItem(hand, this.dropTarget.x, this.dropTarget.y);
        this.dropTarget = null;
        return;
      }
      this.placeTarget = null;
      this.dropTarget = null;
      const p = this.playerPixel();
      const visW = this.viewW / this.zoom;
      const visH = this.viewH / this.zoom;
      const camX = p.x - visW / 2;
      const camY = p.y - visH / 2;
      const wx = camX + e.clientX / this.zoom;
      const wy = camY + e.clientY / this.zoom;
      const tx = Math.floor(wx / TILE);
      const ty = Math.floor(wy / TILE);
      const near = (tile: { x: number; y: number }, radius = 20) => {
        const cx = (tile.x + 0.5) * TILE;
        const cy = (tile.y + 0.5) * TILE;
        return Math.hypot(wx - cx, wy - cy) <= radius;
      };
      // Tap to place: a selected hand holding a placeable (bed,
      // sapling, table, plank) places it on the tapped tile, if the
      // tile can take it. If the tile cannot take it, the tap falls
      // through to the normal interactions below — so you can still
      // talk to Eve or chop a tree while a bed is selected.
      if (this.selectedHand) {
        const sel = this.hands[this.selectedHand];
        if (sel && (sel.id === 'bed' || sel.id === 'sapling' || sel.id === 'craftingTable' || sel.id === 'plank' || sel.id === 'chest' || sel.id === 'wall' || sel.id === 'waterWell' || isBlueprintId(sel.id))
          && this.canPlaceItemAt(sel.id, tx, ty)) {
          this.placeItemAt(sel.id, tx, ty);
          return;
        }
      }
      // A hammer in the selected hand removes placed furniture:
      // tap a bed, table, chest, wall, well, plank, or building
      // and it comes back into your inventory. The hammer has to
      // be selected — a hammer only sitting in a hand, or any
      // other tool, leaves the furniture alone.
      if (this.selectedHand) {
        const sel = this.hands[this.selectedHand];
        if (sel?.id === 'woodHammer' && this.removePlacedAt(tx, ty)) return;
      }
      // A building's door: tap it (within 2 tiles) to go inside.
      if (this.isBuildingDoor(tx, ty)) {
        const at = this.buildingAt(tx, ty);
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        if (at && d <= 2) {
          this.enterBuilding(at.b);
          return;
        }
      }
      // A chest: tap it (within 2 tiles) to open it and see what is
      // stored, take things out, or put things in.
      if (this.isPlacedChest(tx, ty)) {
        this.openChest(tx, ty);
        return;
      }
      // A bed: tap it (within 2 tiles) to sleep in it. Sleeping
      // restores your stamina to full and the night passes — you
      // wake at 06:00 the next morning.
      if (this.isPlacedBed(tx, ty)) {
        this.sleepInBed();
        return;
      }
      // A placed table, wall, plank, or building (other than its
      // door, handled above) is furniture, not something to gather
      // from — a tap on one does nothing, and never falls through
      // to the bush or tree underneath it. (A table placed on a
      // bush used to hand out a free berry on every tap.)
      if (this.isPlacedTable(tx, ty) || this.isPlacedWall(tx, ty) || this.isPlacedPlank(tx, ty) || this.isBuildingTile(tx, ty)) return;
      // Your children get a tap first (they stand near Eve, and
      // their radius must win over hers when the two are close).
      // The one you tapped is the one you talk to.
      for (const k of this.kids) {
        if (near(k.tile)) {
          this.talkToKid(k);
          return;
        }
      }
      // Eve gets a wider radius (28px) than the apple: she is the
      // one you tap to talk, and her sprite is the one a finger
      // aims at. It stays under 32px so a tap on the apple (one
      // tile away) still picks up the apple.
      if (near(this.eve.tile, 28)) {
        this.talkToEve();
        return;
      }
      // An animal: tap it (within 2 tiles) to attack it with
      // whatever is in your selected hand — a sword 6, an axe 5,
      // bare hands 2. It flashes, takes damage, and flees (or
      // fights back), and at 0 HP it drops its loot. The tap is
      // forgiving: a tap within 1 tile of an animal hits the
      // nearest one, so a fleeing chicken does not dodge every tap.
      {
        let target: Animal | null = this.animalAt(tx, ty);
        if (!target) {
          let bestD = Infinity;
          for (const a of this.animals) {
            const d = cheb(a.tile.x, a.tile.y, tx, ty);
            if (d <= 1 && d < bestD) { bestD = d; target = a; }
          }
        }
        if (target) {
          if (this.playerAttackAnimal(target.tile.x, target.tile.y)) return;
          this.showToast('Too far away — get closer to hit it.', false);
          return;
        }
      }
      if (!this.goldenAppleTaken && near(Game.GOLDEN_APPLE_TILE)) {
        this.pickUpGoldenApple();
        return;
      }
      // A pile lying on the ground: tap it (within 2 tiles) to pick
      // it up — the same way you pick up the golden apple.
      if (this.groundItemAt(tx, ty)) {
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        if (d <= 2) {
          this.pickUpGroundItem(tx, ty);
          return;
        }
      }
      // A wild mushroom: tap it (within 2 tiles) with an empty
      // hand and it goes into that hand. No button — just tap it.
      // Both hands full and it goes in the bag instead.
      if (World.isMushroom(tx, ty)) {
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        if (d <= 2) {
          this.gatherMushroom(tx, ty);
          return;
        }
        this.showToast('Too far away — get closer to pick it up.', false);
        return;
      }
      // A well: tap it (within 2 tiles) to drink from it, or — with
      // an empty wooden water bottle in a hand — to fill the bottle.
      if (this.isPlacedWell(tx, ty)) {
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        if (d <= 2) {
          if (!this.fillBottleAt(tx, ty)) this.drinkFromWell(tx, ty);
          return;
        }
      }
      // A dirt patch: tap it (within 2 tiles) with wheat seeds in a
      // hand to plant wheat, or with a scythe in a hand to harvest
      // the wheat when it is ripe and yellow.
      const patch = this.dirtPatchAt(tx, ty);
      if (patch) {
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        if (d <= 2) {
          const sel = this.selectedHand ? this.hands[this.selectedHand] : null;
          if (this.wheatStageAt(patch) === 2 && (sel?.id === 'scythe' || this.hands.left?.id === 'scythe' || this.hands.right?.id === 'scythe')) {
            this.harvestWheatAt(tx, ty);
            return;
          }
          if (!patch.crop && (sel?.id === 'wheatSeed' || this.hands.left?.id === 'wheatSeed' || this.hands.right?.id === 'wheatSeed')) {
            this.plantWheatAt(tx, ty);
            return;
          }
        }
      }
      // Grass, with a scythe in a hand: tap a tuft (within 2 tiles)
      // to cut it — the grass disappears and you get grass seeds
      // and wheat seeds.
      if (World.isTuft(tx, ty)) {
        const d = Math.max(Math.abs(this.tile.x - tx), Math.abs(this.tile.y - ty));
        const sel = this.selectedHand ? this.hands[this.selectedHand] : null;
        if (d <= 2 && (sel?.id === 'scythe' || this.hands.left?.id === 'scythe' || this.hands.right?.id === 'scythe')) {
          this.cutGrassAt(tx, ty);
          return;
        }
      }
      if (World.isTree(tx, ty)) { this.chopAt(tx, ty); return; }
      if (World.isBoulder(tx, ty)) { this.mineAt(tx, ty); return; }
      if (World.isWater(tx, ty)) {
        // With an empty wooden water bottle in a hand, tapping the
        // river fills the bottle instead of drinking straight from
        // it — so you can carry water with you.
        if (!this.fillBottleAt(tx, ty)) this.drinkAt(tx, ty);
        return;
      }
      if (World.isBush(tx, ty)) this.gatherBerry(tx, ty);
      // Nothing else here to interact with: if the selected hand
      // holds food (a berry, a mushroom, bread), tapping the
      // screen eats it — so you can eat to keep your hunger up
      // without opening the bag, and never starve while carrying
      // food.
      const selFood = this.selectedHand ? this.hands[this.selectedHand] : null;
      if (selFood && Game.itemHunger(selFood.id) > 0) this.eatItem(selFood.id);
    });

    // Options toggles — every one wires to real state and updates its label.
    const nameInput = document.getElementById('opt-name') as HTMLInputElement | null;
    if (nameInput) nameInput.value = this.name;
    nameInput?.addEventListener('input', () => {
      this.setName(nameInput.value);
    });
    const speedBtn = document.getElementById('opt-speed') as HTMLButtonElement | null;
    const syncToggles = () => {
      if (speedBtn) speedBtn.textContent = this.runMode ? 'Movement: Run (2/tick)' : 'Movement: Walk (1/tick)';
      if (minimapBtn) minimapBtn.textContent = this.showMinimap ? 'Minimap: On' : 'Minimap: Off';
      if (readoutBtn) readoutBtn.textContent = this.showReadout ? 'Tick readout: On' : 'Tick readout: Off';
      this.minimap.style.display = this.showMinimap ? '' : 'none';
      this.readout.style.display = this.showReadout ? '' : 'none';
    };
    speedBtn?.addEventListener('click', () => {
      this.runMode = !this.runMode;
      syncToggles();
    });
    const minimapBtn = document.getElementById('opt-minimap') as HTMLButtonElement | null;
    minimapBtn?.addEventListener('click', () => {
      this.showMinimap = !this.showMinimap;
      syncToggles();
    });
    const readoutBtn = document.getElementById('opt-readout') as HTMLButtonElement | null;
    readoutBtn?.addEventListener('click', () => {
      this.showReadout = !this.showReadout;
      syncToggles();
    });
    // Reflect a continued save's settings on the toggle labels.
    syncToggles();
    // Save Game — writes the save; the note confirms it (or says it failed).
    const saveBtn = document.getElementById('opt-save') as HTMLButtonElement | null;
    const saveStatus = document.getElementById('save-status');
    saveBtn?.addEventListener('click', () => {
      const ok = this.save();
      if (saveStatus) {
        saveStatus.hidden = false;
        saveStatus.textContent = ok ? 'Saved ✓' : 'Could not save — storage unavailable.';
        window.setTimeout(() => {
          saveStatus.hidden = true;
        }, 2000);
      }
    });

    // Drag a bag row onto a hand slot (pointer events, so it works
    // with a finger): the L / R squares stay visible above the menu.
    this.wireBagDrag();
  }

  /** Pointer-based drag from the bag to a hand slot. A bag row's
   * name area starts a drag (its buttons keep their own tap
   * actions); a ghost follows your finger, and releasing over a
   * hand slot puts that stack in that hand. */
  private wireBagDrag(): void {
    const content = document.getElementById('menu-tab-content');
    if (!content) return;
    // A drag has one source: a bag slot (dragItem) or a hand slot
    // (dragHand). Bag -> hand equips the stack; hand -> bag puts
    // it back in the bag (unequip).
    let dragItem: string | null = null;
    let dragHand: 'left' | 'right' | null = null;
    let ghost: HTMLElement | null = null;
    let dragging = false;
    const start = { x: 0, y: 0 };
    const clearDrag = () => {
      dragItem = null;
      dragHand = null;
      dragging = false;
      ghost?.remove();
      ghost = null;
      document.querySelectorAll('.hand-slot.drag-over').forEach((el) => el.classList.remove('drag-over'));
      document.querySelectorAll('.bag-grid.drag-over').forEach((el) => el.classList.remove('drag-over'));
    };
    content.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const row = (e.target as HTMLElement).closest('[data-drag-item]') as HTMLElement | null;
      if (!row || !row.dataset.dragItem) return;
      dragItem = row.dataset.dragItem;
      dragHand = null;
      start.x = e.clientX;
      start.y = e.clientY;
      dragging = false;
    });
    // A hand slot is also a drag source: press a filled hand and
    // drag it onto the bag grid to put the stack back in the bag.
    for (const hand of ['left', 'right'] as const) {
      document.getElementById(`hand-${hand}`)?.addEventListener('pointerdown', (e) => {
        if (!this.hands[hand]) return;
        dragHand = hand;
        dragItem = null;
        start.x = e.clientX;
        start.y = e.clientY;
        dragging = false;
      });
    }
    window.addEventListener('pointermove', (e) => {
      if (!dragItem && !dragHand) return;
      if (!dragging) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
        dragging = true;
        ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = dragItem
          ? (ITEM_DEFS[dragItem]?.name ?? dragItem)
          : (this.hands[dragHand!]?.name ?? 'Item');
        document.body.appendChild(ghost);
      }
      if (ghost) {
        ghost.style.left = `${e.clientX + 12}px`;
        ghost.style.top = `${e.clientY - 14}px`;
      }
      // Highlight the drop target for the direction being dragged.
      const underHand = document.elementFromPoint(e.clientX, e.clientY)?.closest('.hand-slot') as HTMLElement | null;
      const underBag = document.elementFromPoint(e.clientX, e.clientY)?.closest('.bag-grid') as HTMLElement | null;
      document.querySelectorAll('.hand-slot').forEach((el) => el.classList.toggle('drag-over', !!dragItem && el === underHand));
      document.querySelectorAll('.bag-grid').forEach((el) => el.classList.toggle('drag-over', !!dragHand && el === underBag));
    });
    window.addEventListener('pointerup', (e) => {
      if (!dragItem && !dragHand) return;
      if (dragging) {
        if (dragItem) {
          const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.hand-slot') as HTMLElement | null;
          if (under) {
            const hand = under.id === 'hand-left' ? 'left' : 'right';
            if (this.equipHand(hand, dragItem)) this.renderMenuTab();
          }
        } else if (dragHand) {
          const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.bag-grid') as HTMLElement | null;
          if (under) {
            if (this.unequipHand(dragHand)) this.renderMenuTab();
          }
        }
      }
      clearDrag();
    });
    window.addEventListener('pointercancel', clearDrag);
  }

  /** Blank offscreen canvas for the minimap grass; drawMinimap paints
   * the current 32x32-tile window into it whenever the window moves. */
  private buildMinimapGrass(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = MINIMAP_PX;
    c.height = MINIMAP_PX;
    return c;
  }

  /** Draw the minimap: a 32x32-tile window centred on the player, with
   * the viewport rect and the player dot. The grass is re-rendered only
   * when the window's tile origin moves. */
  /** The minimap: a 32x32-tile window around you. The grass layer
   * repaints every frame (not just when the window moves) so dirt
   * pathways show as they wear in under your feet and fade back
   * to grass when nobody walks them. On top of it: Eve (a rose
   * dot) and your child (a green dot), both gliding smoothly at
   * their rendered positions; placed beds (tan squares); saplings
   * (light-green dots); and the golden apple (a gold dot) while
   * it is still on the ground. */
  private drawMinimap(): void {
    if (!this.showMinimap) return;
    const x0 = this.tile.x - MINIMAP_TILES / 2;
    const y0 = this.tile.y - MINIMAP_TILES / 2;
    // The grass layer is re-painted only when the window's tile
    // origin moves (a step) — not every frame. Repainting 1024
    // tiles every frame was the frame-rate killer (28fps); the
    // dots and markers below are cheap and still draw every
    // frame, so the player and Eve glide smoothly on the map.
    if (this.minimapOrigin.x !== x0 || this.minimapOrigin.y !== y0) {
      this.minimapOrigin = { x: x0, y: y0 };
      const g = this.minimapGrass.getContext('2d');
      if (g) {
        for (let ty = y0; ty < y0 + MINIMAP_TILES; ty++) {
          for (let tx = x0; tx < x0 + MINIMAP_TILES; tx++) {
            if (World.isWater(tx, ty)) {
              g.fillStyle = '#2a5aaa';
            } else if (World.isTree(tx, ty)) {
              // Forests read as dark patches on the minimap.
              g.fillStyle = 'hsl(122, 45%, 26%)';
            } else if (World.isBoulder(tx, ty)) {
              g.fillStyle = 'hsl(0, 0%, 45%)';
            } else if (World.isRock(tx, ty)) {
              g.fillStyle = 'hsl(0, 0%, 60%)';
            } else if (World.isBush(tx, ty)) {
              g.fillStyle = 'hsl(115, 42%, 32%)';
            } else if (this.world.isRoad(tx, ty)) {
              // A built road reads as packed dirt on the minimap.
              g.fillStyle = '#8a6b3f';
            } else {
              // Grass blended toward dirt where foot traffic wore it.
              // (Wild flowers are not drawn on the minimap — they
              // read as grass, so the map stays clean.)
              g.fillStyle = World.landColor(tx, ty, this.world.wearFraction(tx, ty));
            }
            g.fillRect((tx - x0) * MINIMAP_SCALE, (ty - y0) * MINIMAP_SCALE, MINIMAP_SCALE, MINIMAP_SCALE);
          }
        }
      }
    }
    const ctx = this.minimapCtx;
    ctx.clearRect(0, 0, MINIMAP_PX, MINIMAP_PX);
    ctx.drawImage(this.minimapGrass, 0, 0);
    const dot = (fx: number, fy: number, r: number, color: string) => {
      const dx = (fx + 0.5 - x0) * MINIMAP_SCALE;
      const dy = (fy + 0.5 - y0) * MINIMAP_SCALE;
      if (dx < -r || dx > MINIMAP_PX + r || dy < -r || dy > MINIMAP_PX + r) return;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(dx, dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.stroke();
    };
    // Placed wood planks (light-wood squares) on the minimap, drawn
    // before the furniture so beds and tables sit on top of them.
    for (const p of this.placedPlanks) {
      const px = (p.x - x0) * MINIMAP_SCALE;
      const py = (p.y - y0) * MINIMAP_SCALE;
      if (px < 0 || px >= MINIMAP_PX || py < 0 || py >= MINIMAP_PX) continue;
      ctx.fillStyle = '#c89b5e';
      ctx.fillRect(px, py, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // Placed beds (tan squares), crafting tables (dark-brown
    // squares) and saplings (light-green dots).
    for (const b of this.placedBeds) {
      const bx = (b.x - x0) * MINIMAP_SCALE;
      const by = (b.y - y0) * MINIMAP_SCALE;
      if (bx < 0 || bx >= MINIMAP_PX || by < 0 || by >= MINIMAP_PX) continue;
      ctx.fillStyle = '#d8a05a';
      ctx.fillRect(bx, by, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    for (const t of this.placedTables) {
      const tx = (t.x - x0) * MINIMAP_SCALE;
      const ty = (t.y - y0) * MINIMAP_SCALE;
      if (tx < 0 || tx >= MINIMAP_PX || ty < 0 || ty >= MINIMAP_PX) continue;
      ctx.fillStyle = '#8a5a2a';
      ctx.fillRect(tx, ty, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // Placed chests (dark-gold squares).
    for (const c of this.placedChests) {
      const cx = (c.x - x0) * MINIMAP_SCALE;
      const cy = (c.y - y0) * MINIMAP_SCALE;
      if (cx < 0 || cx >= MINIMAP_PX || cy < 0 || cy >= MINIMAP_PX) continue;
      ctx.fillStyle = '#a8763e';
      ctx.fillRect(cx, cy, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // Placed wood walls (dark reddish-brown squares — clearly
    // different from the light-wood plank floor).
    for (const w of this.placedWalls) {
      const wx = (w.x - x0) * MINIMAP_SCALE;
      const wy = (w.y - y0) * MINIMAP_SCALE;
      if (wx < 0 || wx >= MINIMAP_PX || wy < 0 || wy >= MINIMAP_PX) continue;
      ctx.fillStyle = '#6e3b1f';
      ctx.fillRect(wx, wy, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // Wells (blue squares) and tilled dirt patches (brown squares —
    // yellow when the wheat on them is ripe).
    for (const w of this.placedWells) {
      const wx = (w.x - x0) * MINIMAP_SCALE;
      const wy = (w.y - y0) * MINIMAP_SCALE;
      if (wx < 0 || wx >= MINIMAP_PX || wy < 0 || wy >= MINIMAP_PX) continue;
      ctx.fillStyle = '#2a5aaa';
      ctx.fillRect(wx, wy, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // The dungeon staircase (a gold square by the spawn).
    {
      const sx = (this.dungeonStairs.x - x0) * MINIMAP_SCALE;
      const sy = (this.dungeonStairs.y - y0) * MINIMAP_SCALE;
      if (sx >= 0 && sx < MINIMAP_PX && sy >= 0 && sy < MINIMAP_PX) {
        ctx.fillStyle = '#e8b923';
        ctx.fillRect(sx, sy, MINIMAP_SCALE, MINIMAP_SCALE);
      }
    }
    for (const d of this.dirtPatches) {
      const dx = (d.x - x0) * MINIMAP_SCALE;
      const dy = (d.y - y0) * MINIMAP_SCALE;
      if (dx < 0 || dx >= MINIMAP_PX || dy < 0 || dy >= MINIMAP_PX) continue;
      ctx.fillStyle = this.wheatStageAt(d) === 2 ? '#e8b923' : '#6b4a2a';
      ctx.fillRect(dx, dy, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    // Placed buildings (brown rectangles over their footprint,
    // with a dark door square on the south-centre tile).
    for (const b of this.placedBuildings) {
      const def = buildingById(b.id);
      if (!def) continue;
      const bx = (b.x - x0) * MINIMAP_SCALE;
      const by = (b.y - y0) * MINIMAP_SCALE;
      if (bx + def.w * MINIMAP_SCALE < 0 || bx >= MINIMAP_PX || by + def.h * MINIMAP_SCALE < 0 || by >= MINIMAP_PX) continue;
      ctx.fillStyle = '#7a5230';
      ctx.fillRect(bx, by, def.w * MINIMAP_SCALE, def.h * MINIMAP_SCALE);
      const d = this.buildingDoor(b, def);
      ctx.fillStyle = '#2a1a0e';
      ctx.fillRect((d.x - x0) * MINIMAP_SCALE, (d.y - y0) * MINIMAP_SCALE, MINIMAP_SCALE, MINIMAP_SCALE);
    }
    for (const [key] of World.saplings) {
      const [sx, sy] = key.split(',').map(Number);
      dot(sx, sy, 1.5, '#7dd87d');
    }
    // The golden apple, while it is still on the ground.
    if (!this.goldenAppleTaken) dot(Game.GOLDEN_APPLE_TILE.x, Game.GOLDEN_APPLE_TILE.y, 2, '#e8b923');
    // Piles lying on the ground (what an NPC set down for you).
    for (const g of this.groundItems) dot(g.x, g.y, 2, '#e8b923');
    // Eve (rose) and your child (green), at their rendered
    // positions so the dots glide while they walk.
    dot(this.eve.lastRenderTile.x, this.eve.lastRenderTile.y, 3, '#c85a6a');
    for (const k of this.kids) dot(k.lastRenderTile.x, k.lastRenderTile.y, 2.5, '#3a8a4a');
    // Animals: green for a harmless one, red for one that will
    // come for you — so you can tell at a glance what is near.
    for (const an of this.animals) {
      dot(an.lastRenderTile.x, an.lastRenderTile.y, 2, ANIMAL_DEFS[an.kind].temperament === 'aggressive' ? '#e74c3c' : '#7dd87d');
    }
    // Viewport rectangle (what the main view shows right now).
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      (this.viewRect.x / TILE - x0) * MINIMAP_SCALE,
      (this.viewRect.y / TILE - y0) * MINIMAP_SCALE,
      (this.viewRect.w / TILE) * MINIMAP_SCALE,
      (this.viewRect.h / TILE) * MINIMAP_SCALE,
    );
    // Player dot (interpolated position, so it glides while stepping).
    const p = this.playerPixel();
    const cx = (p.x / TILE - x0) * MINIMAP_SCALE;
    const cy = (p.y / TILE - y0) * MINIMAP_SCALE;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.stroke();
  }

  /** Paint the world map: every generated chunk as grass (unexplored
   * holes inside the extent stay dark), the spawn point in gold, and
   * the player as a white dot. Re-rendered fresh on every open, so it
   * always shows the world as it is now. */
  /** Fast travel: walk to a settlement in one go. The trip costs
   * 1 game minute per tile (the price of the journey), and you
   * arrive at a free tile on the settlement's edge. */
  private travelToSettlement(s: Settlement): boolean {
    const dist = Math.max(Math.abs(s.x - this.tile.x), Math.abs(s.y - this.tile.y));
    if (dist <= 2) return false;
    this.gameMinutes += dist;
    const spot = this.findFreeTileNear({ x: s.x, y: s.y }) ?? { x: s.x, y: s.y };
    this.tile = { ...spot };
    this.prevTile = { ...spot };
    this.lastRenderTile = { ...spot };
    this.mapCenter = { ...spot };
    this.showToast(`You arrive at ${s.name} after ${dist} minutes on the road.`, false);
    this.hideOverlayPanel();
    this.updateHud();
    return true;
  }

  private renderWorldMap(): void {
    const canvas = this.worldmapCanvas;
    const g = canvas.getContext('2d');
    if (!g) return;
    const S = canvas.width; // 320
    // Fog of discovery: anything you have not found is black. Only
    // generated chunks (land you have seen or walked on) draw terrain.
    g.fillStyle = '#000000';
    g.fillRect(0, 0, S, S);
    const scale = this.mapScale;
    const cx = this.mapCenter.x;
    const cy = this.mapCenter.y;
    // Visible tile range, centred on mapCenter.
    const half = S / 2 / scale;
    const x0 = Math.floor(cx - half);
    const x1 = Math.ceil(cx + half);
    const y0 = Math.floor(cy - half);
    const y1 = Math.ceil(cy + half);
    // Map a tile coordinate to canvas pixels.
    const toPx = (tx: number, ty: number) => ({
      x: (tx - cx) * scale + S / 2,
      y: (ty - cy) * scale + S / 2,
    });
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const { cx: ccx, cy: ccy } = World.chunkFor(tx, ty);
        if (!this.world.hasChunk(ccx, ccy)) continue;
        if (World.isWater(tx, ty)) {
          g.fillStyle = '#2a5aaa';
        } else if (World.isTree(tx, ty)) {
          // Forests read as dark patches on the world map.
          g.fillStyle = 'hsl(122, 45%, 26%)';
        } else if (World.isBoulder(tx, ty)) {
          g.fillStyle = 'hsl(0, 0%, 45%)';
        } else if (World.isRock(tx, ty)) {
          g.fillStyle = 'hsl(0, 0%, 60%)';
        } else if (World.isBush(tx, ty)) {
          g.fillStyle = 'hsl(115, 42%, 32%)';
        } else {
          // Grass blended toward dirt where foot traffic wore it.
          // Wild flowers are NOT drawn on the world map — they
          // read as grass, the same as on the minimap. The red
          // and yellow dots were confusing (they read as markers,
          // not flowers), and the flowers still grow in the field.
          g.fillStyle = World.landColor(tx, ty, this.world.wearFraction(tx, ty));
        }
        const p = toPx(tx, ty);
        // +0.5 overlap so fractional tile sizes leave no dark seams.
        g.fillRect(p.x, p.y, scale + 0.5, scale + 0.5);
      }
    }
    // Roads: built dirt tracks, drawn over the terrain so the
    // network between settlements reads at a glance.
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!this.world.isRoad(tx, ty)) continue;
        const p = toPx(tx, ty);
        g.fillStyle = '#8a6b3f';
        g.fillRect(p.x, p.y, scale + 0.5, scale + 0.5);
      }
    }
    // Settlements: a dot in the tier's colour, with the name and
    // the tier beside it. Home (Hollowvale) is gold; a city is
    // the biggest dot.
    for (const s of this.allSettlements()) {
      const p = toPx(s.x + 0.5, s.y + 0.5);
      if (p.x < -20 || p.x > S + 20 || p.y < -20 || p.y > S + 20) continue;
      const color = s.id === 'home' ? '#ffd75e' : s.kind === 'city' ? '#ff5e5e' : s.kind === 'town' ? '#ff9f43' : s.kind === 'village' ? '#7ec850' : '#b8b8b8';
      const r = s.kind === 'city' ? 5 : s.kind === 'town' ? 4 : 3;
      g.fillStyle = color;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      g.stroke();
      g.fillStyle = '#ffffff';
      g.font = 'bold 10px system-ui, sans-serif';
      g.fillText(`${s.name} (${s.kind}, ${s.population})`, p.x + r + 3, p.y + 3);
    }
    // Spawn marker (gold) under the player dot.
    const s = toPx(SPAWN.x + 0.5, SPAWN.y + 0.5);
    g.fillStyle = '#e8b923';
    g.beginPath();
    g.arc(s.x, s.y, Math.max(2.5, scale * 0.3), 0, Math.PI * 2);
    g.fill();
    // Player dot (white, interpolated position).
    const p = this.playerPixel();
    const d = toPx(p.x / TILE, p.y / TILE);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(d.x, d.y, Math.max(3, scale * 0.4), 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    g.stroke();
    const note = document.getElementById('worldmap-note');
    if (note) note.textContent = `Seed ${World.seed} · Explored ${this.world.chunkCount} chunks · tile (${this.tile.x}, ${this.tile.y})`;
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // iOS Safari changes innerHeight when the toolbar shows/hides;
    // resetting the canvas backing store blanks a frame (a flash),
    // so only resize when the dimensions actually changed.
    if (w === this.viewW && h === this.viewH) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.floor(this.viewW * this.dpr);
    this.canvas.height = Math.floor(this.viewH * this.dpr);
  }

  /** Camera zoom, clamped to the allowed range. Returns the applied zoom. */
  private setZoom(z: number): number {
    this.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    return this.zoom;
  }

  /** One clock tick, plus the fast-forward catch-up. At a time
   * scale above 1x the world must live as many minutes as the
   * clock shows, so the tick runs timeScale times: once with the
   * player moving, the rest with the player standing still (like
   * Wait — `waiting` only stops player movement). Without this
   * the clock raced ahead while the world stood still: 16 days
   * could pass at 1000x and no kid grew up or went hungry,
   * because age and hunger run on clock ticks, not on the
   * minutes shown. */
  private runTick(): void {
    this.onTick();
    if (this.timeScale > 1) {
      const wasWaiting = this.waiting;
      this.waiting = true;
      for (let i = 1; i < this.timeScale; i++) {
        this.clock.tick += 1;
        this.onTick();
      }
      this.waiting = wasWaiting;
    }
  }

  /** ONE tick of logic: step in the held direction (running: 2 tiles/tick). */
  private onTick(): void {
    // The clock advances one game minute per tick, always. At a
    // higher time scale the tick itself runs several times (see
    // runTick), so the clock and the world stay in step — the
    // minutes shown are the minutes the world actually lived.
    // (Paused time never reaches here: frame() skips the clock
    // entirely when timeScale is 0.)
    this.gameMinutes += 1;
    // While waiting you stand still — the world moves, you don't.
    const dir = this.waiting ? null : this.input.dir;
    this.steppedThisTick = false;
    let movedTiles = 0;
    if (this.insideDungeon) {
      // In the dungeon: you walk its stone grid, one tile a
      // tick. Walls block; the stairs (entry tile) climb back up
      // to the surface. The world outside keeps living while you
      // are down here (below).
      const layout = this.dungeonLayout();
      if (dir) {
        this.facing = dir;
        const nx = this.dungeonTile.x + dir.x;
        const ny = this.dungeonTile.y + dir.y;
        if (isDungeonWalkable(layout, nx, ny)) {
          this.dungeonTile = { x: nx, y: ny };
          this.steppedThisTick = true;
          movedTiles = 1;
          this.walkFrame = (this.walkFrame + 1) % 6;
          // Stepping on the stairs climbs back up.
          if (nx === layout.stairs.x && ny === layout.stairs.y) this.exitDungeon();
        }
      }
    } else if (this.insideBuilding) {
      // Inside a building: you walk its interior room, one tile a
      // tick. The border walls block; the exit door (south-centre)
      // takes you back outside. The world outside keeps living
      // while you are in here (below).
      const def = buildingById(this.insideBuilding.id);
      if (def && dir) {
        this.facing = dir;
        const size = this.interiorSize(def);
        const nx = this.interiorTile.x + dir.x;
        const ny = this.interiorTile.y + dir.y;
        if (this.isInteriorWalkable(size, nx, ny)) {
          this.interiorTile = { x: nx, y: ny };
          this.steppedThisTick = true;
          movedTiles = 1;
          this.walkFrame = (this.walkFrame + 1) % 6;
          // Stepping on the exit door leaves the building.
          const exit = this.interiorExit(size);
          if (nx === exit.x && ny === exit.y) this.exitBuilding();
        }
      }
    } else if (dir) {
      // Face the direction you're trying to walk, even if the step is blocked.
      this.facing = dir;
      // Overencumbered (carrying more than your Strength allows)
      // you walk SLOW: one tile every two ticks, not one per tick.
      // (Run is already off — see the tiles line below.) So a full
      // pack really does slow you down, and a chest is the fix.
      const slowTick = this.isOverencumbered() && this.clock.tick % 2 === 0;
      // Run speed: 2 tiles per 600ms tick (walk: 1). Carrying more
      // than your Strength allows forces walk speed (overencumbered).
      // A fresh press steps only 1 tile (see onPress) — run speed
      // applies to holding, not to a tap.
      let moved = false;
      const tiles = slowTick ? 0 : (this.pressStep ? 1 : (this.runMode && !this.isOverencumbered() ? RUN_TILES_PER_TICK : 1));
      for (let s = 0; s < tiles; s++) {
        const nx = this.tile.x + dir.x;
        const ny = this.tile.y + dir.y;
        if (Math.abs(nx) > 1000000 || Math.abs(ny) > 1000000) break;
        // All water blocks movement — the ocean is deep, and rivers
        // are real barriers now (no swimming, no bridges or fords
        // yet). Stepping into a water tile breaks the step loop, so
        // the player stops at the last land tile.
        if (World.isWater(nx, ny)) break;
        // Trees and boulders block too (bushes, rocks, flowers and
        // grass tufts do not).
        if (World.isTree(nx, ny)) break;
        if (World.isBoulder(nx, ny)) break;
        // A placed bed blocks too — it is furniture, not a tile you
        // walk through.
        if (this.isPlacedBed(nx, ny)) break;
        // A placed crafting table blocks too.
        if (this.isPlacedTable(nx, ny)) break;
        // A placed chest blocks too.
        if (this.isPlacedChest(nx, ny)) break;
        // A placed well blocks too.
        if (this.isPlacedWell(nx, ny)) break;
        // A placed wood wall blocks too — it is a barrier.
        if (this.isPlacedWall(nx, ny)) break;
        // A building blocks too — every footprint tile except its
        // door, which is the way in.
        if (this.isBuildingBlocked(nx, ny)) break;
        // Eve blocks too — she is a person, not a tile you walk
        // through. You stop at the tile next to her, facing her
        // (the facing was already set above), and tap her to talk.
        if (nx === this.eve.tile.x && ny === this.eve.tile.y) break;
        // Your children block too.
        if (this.kids.some((k) => nx === k.tile.x && ny === k.tile.y)) break;
        this.world.ensureTile(nx, ny);
        this.tile = { x: nx, y: ny };
        // Foot traffic: every tile stepped on wears toward dirt.
        // (Inside the loop, so run speed wears both tiles of a
        // 2-tile step, not just the landing tile.)
        this.world.addWear(nx, ny);
        moved = true;
        movedTiles += 1;
      }
      if (moved) {
        // Anchor the new glide at the position the player was last
        // rendered at. When a press fires a tick mid-glide, that is
        // the fractional mid-glide position — the sprite keeps moving
        // from there instead of snapping to the logical tile. When a
        // scheduled tick fires, the last render was at alpha ~1, so
        // this is the tile, exactly as before.
        this.prevTile = { ...this.lastRenderTile };
        // Record the new logical tile, so a second tick firing in the
        // same update (after a stall) anchors there instead of back
        // at the pre-burst render position. The next frame's render
        // overwrites this with the interpolated position anyway.
        this.lastRenderTile = { ...this.tile };
        this.steppedThisTick = true;
        // Advance the walk cycle one frame per step.
        this.walkFrame = (this.walkFrame + 1) % 6;
      }
    }
    // Stepping onto a building's door takes you inside it.
    if (!this.insideBuilding && !this.insideDungeon && this.isBuildingDoor(this.tile.x, this.tile.y)) {
      const at = this.buildingAt(this.tile.x, this.tile.y);
      if (at) this.enterBuilding(at.b);
    }
    // Stepping onto the staircase by the spawn takes you down
    // into Stone Soup.
    if (!this.insideDungeon && !this.insideBuilding && this.tile.x === this.dungeonStairs.x && this.tile.y === this.dungeonStairs.y) {
      this.enterDungeon();
    }
    // Walking onto a pile lying on the ground picks it up —
    // except a mushroom you placed. A dropped mushroom stays
    // where you put it until you pick it up by tapping a hand
    // button, the same as a wild one.
    if (!this.insideBuilding && !this.insideDungeon) {
      const pile = this.groundItemAt(this.tile.x, this.tile.y);
      if (pile && pile.id !== 'mushroom') this.pickUpGroundItem(this.tile.x, this.tile.y);
    }
    // Walking onto dungeon loot picks it up.
    if (this.insideDungeon) {
      this.pickUpDungeonLoot(this.dungeonTile.x, this.dungeonTile.y);
    }
    // Constant walking speed: the next tick lands exactly when this
    // step's glide finishes, so the player moves at one speed from
    // the very first step. A tile takes 300ms at Run speed (2 tiles
    // per 600ms tick) and 600ms at Walk speed — so a one-tile press
    // step is followed by its next tick after 300ms, not a full
    // 600ms of crawling. No movement this tick means the default
    // 600ms cadence.
    const msPerTile = TickClock.TICK_MS / (this.runMode && !this.isOverencumbered() ? RUN_TILES_PER_TICK : 1);
    this.clock.setNextInterval(movedTiles > 0 ? movedTiles * msPerTile : TickClock.TICK_MS);
    // No step this tick: pin the render anchor to the logical tile.
    // Without this, playerPixel() keeps interpolating prevTile -> tile
    // while alpha cycles 0..1 each tick, so the sprite snaps back to
    // the previous tile at every tick boundary and flashes in place
    // instead of standing still.
    if (!this.steppedThisTick) this.prevTile = { ...this.tile };
    // Regrowth: every 60 ticks (36s) each worn tile loses one pass of
    // wear, so a path nobody walks slowly turns back to grass.
    if (this.clock.tick % WEAR_DECAY_TICKS === 0) this.world.decayWear();
    // Hunger and thirst drain slowly: hunger -1 every 60 ticks
    // (~36s), so a full belly lasts about 100 game hours. At 0
    // the body takes 1 damage per tick (starving / dehydrated),
    // but HP stops at 10% of max — there is no death yet, just a
    // body that needs food and water.
    // A full belly mends you (Minecraft-style): at 90+ hunger and
    // missing HP you heal +1 every 5 ticks, so one good meal
    // brings you back from the edge. Hunger drains at the normal
    // slow rate while you heal — staying full is how you heal,
    // and it does not cost extra food.
    if (this.hunger >= 90 && this.hp < this.maxHp) {
      if (this.clock.tick % 5 === 0) { this.hp = Math.min(this.maxHp, this.hp + 1); this.updateHud(); }
    }
    if (this.clock.tick % 60 === 0) {
      this.hunger = Math.max(0, this.hunger - 1);
    }
    // Stamina comes back on its own (+2 a tick, so empty to full
    // in about 30 seconds of rest). Without this, chopping trees
    // bare-handed spends 30 stamina a tree and you are exhausted
    // after three — then nothing (chop, mine, craft) works and
    // there is no way back except food you may not have. Resting
    // is always a way back now; food and sleep are still faster.
    if (this.stamina < 100) {
      this.stamina = Math.min(100, this.stamina + 2);
      this.updateHud();
    }
    if (this.clock.tick % 10 === 0) this.thirst = Math.max(0, this.thirst - 1);
    // Starving or dehydrated drains HP, but never below 10% of
    // max — you are left weak, not dead.
    const hpFloor = Math.max(1, Math.floor(this.maxHp * 0.1));
    if ((this.hunger <= 0 || this.thirst <= 0) && this.hp > hpFloor) {
      this.hp = Math.max(hpFloor, this.hp - 1);
      this.updateHud();
    }
    if (this.clock.tick % 10 === 0) this.updateHud();
    // Low food and water warnings: yours, and each NPC's (once per
    // dip, so the toast does not spam every tick). Thought bubbles
    // also refresh here — an NPC now and then thinks out loud
    // about what they are doing or need.
    this.tickNeedsWarnings();
    this.tickThoughts();
    // Saplings grow: a sapling old enough to be a full tree (600
    // ticks) leaves the sapling map and becomes a real tree.
    World.growSaplings(this.clock.tick);
    // Eve and your child walk the starting area like they are
    // alive: they pick a spot nearby, stroll to it, linger a while,
    // then pick another. They never walk away mid-conversation.
    this.wanderNpc(this.eve, 'eve');
    for (const k of this.kids) this.wanderNpc(k, 'kid');
    // Animals live their own lives too: they wander, flee, chase
    // and attack, and the wild restocks itself over time.
    this.tickAnimals();
    // Footsteps press the grass down — record this tick's steps
    // (yours, Eve's, the kids', the animals') for the trail.
    this.recordGrassTrail();
    // Grown children have children of their own (checked once an
    // hour — the birth itself is paced to at most once every 2
    // game days).
    if (this.clock.tick % 60 === 0) { this.npcPairUp(); this.npcReproduce(); this.checkSettlements(); }
    // Old age: once a day, the old roll to die.
    this.tickOldAge();
    // Autosave: every 600 ticks (10 game hours, ~6 real minutes),
    // so a closed tab or a crash never loses more than a little.
    if (this.clock.tick > 0 && this.clock.tick % 600 === 0) this.save();
    // The golden apple does NOT auto-pickup: walking onto its tile
    // only shows the Pickup button (and tapping the apple picks it
    // up). A wild mushroom has no button — tap it with an empty
    // hand and it goes into that hand.
    this.syncApplePickupButton();
    // Readout updates every tick so the tick number never goes stale
    // while the player stands still or is blocked at an edge.
    this.updateReadout();
  }

  private updateReadout(): void {
    // Area title + coords only. The tick counter is hidden by design;
    // the 600ms tick clock (and its 0-3 cycle) still drives all logic.
    // The title is the name of the region you are standing in —
    // Hollowvale at spawn, then Oakwood Forest, Duskmere Marsh ...
    // as you cross into new regions.
    this.readout.textContent =
      `${World.regionNameAt(this.tile.x, this.tile.y).toUpperCase()} · Day ${this.day} ${this.timeString} · ${this.season} · tile (${this.tile.x}, ${this.tile.y})`;
    // Keep the dev-tools time status current while it is open.
    if (!document.getElementById('devtools-panel')?.hidden) this.syncDevButtons();
  }

  private frame(now: number): void {
    // Paused time freezes the simulation: the clock does not
    // advance and no tick fires, but the world still renders.
    if (this.timeScale !== 0) this.clock.update(now, () => this.runTick());
    this.render();
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Interpolated pixel position of the player (tile centres). */
  private playerPixel(): Vec {
    const a = this.clock.alpha;
    const cx = (this.prevTile.x + (this.tile.x - this.prevTile.x) * a + 0.5) * TILE;
    const cy = (this.prevTile.y + (this.tile.y - this.prevTile.y) * a + 0.5) * TILE;
    return { x: cx, y: cy };
  }

  /** Eve's current pixel position (tile centre, gliding). */
  private evePixel(): Vec {
    const a = this.clock.alpha;
    const fx = this.eve.prevTile.x + (this.eve.tile.x - this.eve.prevTile.x) * a;
    const fy = this.eve.prevTile.y + (this.eve.tile.y - this.eve.prevTile.y) * a;
    return { x: (fx + 0.5) * TILE, y: (fy + 0.5) * TILE };
  }

  /** A kid's current pixel position (tile centre, gliding). */
  private kidPixel(kid: Kid): Vec {
    const a = this.clock.alpha;
    const fx = kid.prevTile.x + (kid.tile.x - kid.prevTile.x) * a;
    const fy = kid.prevTile.y + (kid.tile.y - kid.prevTile.y) * a;
    return { x: (fx + 0.5) * TILE, y: (fy + 0.5) * TILE };
  }

  /** Draw the interior of the building you are inside: its own
   * little room. A plank floor, walls on the border, an exit door
   * in the south wall, and you. The camera zooms out just enough
   * to show the whole room. */
  private renderInterior(): void {
    const ctx = this.ctx;
    const b = this.insideBuilding;
    if (!b) return;
    const def = buildingById(b.id);
    if (!def) return;
    const size = this.interiorSize(def);
    const roomW = size.w * TILE, roomH = size.h * TILE;
    // Zoom so the whole room fits on screen with a margin.
    const z = Math.max(0.5, Math.min(5, Math.min(this.viewW / (roomW + 48), this.viewH / (roomH + 48))));
    const camX = roomW / 2 - this.viewW / (2 * z);
    const camY = roomH / 2 - this.viewH / (2 * z);
    const visW = this.viewW / z, visH = this.viewH / z;
    ctx.setTransform(this.dpr * z, 0, 0, this.dpr * z, -camX * this.dpr * z, -camY * this.dpr * z);
    // A dark surround so the room reads as a space of its own.
    ctx.fillStyle = '#1a1210';
    ctx.fillRect(camX, camY, visW, visH);
    const exit = this.interiorExit(size);
    for (let y = 0; y < size.h; y++) {
      for (let x = 0; x < size.w; x++) {
        const px = x * TILE, py = y * TILE;
        if (x === exit.x && y === exit.y) {
          // The exit door: a doorway in the south wall — a dark
          // opening with a wooden frame, so it reads as the way out.
          ctx.fillStyle = '#3a2415'; // dark opening
          ctx.fillRect(px + 4, py + 4, 24, 28);
          ctx.fillStyle = '#8a5a2a'; // frame
          ctx.fillRect(px + 2, py + 2, 28, 4);
          ctx.fillRect(px + 2, py + 2, 4, 30);
          ctx.fillRect(px + 26, py + 2, 4, 30);
          ctx.fillStyle = '#e8b923'; // a gold knob
          ctx.fillRect(px + 20, py + 16, 4, 4);
        } else if (x === 0 || x === size.w - 1 || y === 0 || y === size.h - 1) {
          // Interior walls: upright dark logs, like the wood walls
          // outside, so the inside and outside agree.
          ctx.fillStyle = '#6e3b1f';
          ctx.fillRect(px + 1, py + 1, 30, 30);
          ctx.fillStyle = '#4a2a12';
          ctx.fillRect(px + 10, py + 1, 2, 30);
          ctx.fillRect(px + 20, py + 1, 2, 30);
          ctx.fillStyle = '#8a5a2a';
          ctx.fillRect(px + 1, py + 1, 30, 3);
        } else {
          // The floor: light horizontal planks, like a plank floor.
          ctx.fillStyle = '#c89b5e';
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#a8763e';
          ctx.fillRect(px, py + 10, TILE, 1);
          ctx.fillRect(px, py + 21, TILE, 1);
          ctx.fillStyle = '#b98d4e';
          ctx.fillRect(px + 8, py, 1, TILE);
          ctx.fillRect(px + 20, py, 1, TILE);
        }
      }
    }
    // You, standing in the room. drawPlayer takes the pixel centre.
    const cx = (this.interiorTile.x + 0.5) * TILE;
    const cy = (this.interiorTile.y + 0.5) * TILE;
    this.drawPlayer(ctx, cx, cy);
    // The building's name, and how to leave — a bar just below the
    // room, in the dark space, clear of the HUD, the readout, and
    // the D-pad.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const labelW = Math.min(280, this.viewW - 16);
    const labelX = (this.viewW - labelW) / 2;
    const labelY = Math.min(this.viewH / 2 + (roomH * z) / 2 + 12, this.viewH - 60);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(labelX, labelY, labelW, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(def.name, this.viewW / 2, labelY + 19);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = '#e8d9b0';
    ctx.fillText('Walk to the door to leave', this.viewW / 2, labelY + 36);
    ctx.textAlign = 'left';
    // The minimap shows the room while you are inside.
    this.drawInteriorMinimap(size);
  }

  /** The minimap while you are inside a building: the room outline
   * with a dot for you, instead of the overworld terrain. */
  private drawInteriorMinimap(size: { w: number; h: number }): void {
    const m = this.minimapCtx;
    if (!m) return;
    m.clearRect(0, 0, 128, 128);
    m.fillStyle = '#1a1210';
    m.fillRect(0, 0, 128, 128);
    const s = Math.min(128 / size.w, 128 / size.h);
    const ox = (128 - size.w * s) / 2, oy = (128 - size.h * s) / 2;
    m.fillStyle = '#c89b5e';
    m.fillRect(ox, oy, size.w * s, size.h * s);
    m.fillStyle = '#6e3b1f';
    m.fillRect(ox, oy, size.w * s, s);
    m.fillRect(ox, oy + (size.h - 1) * s, size.w * s, s);
    m.fillRect(ox, oy, s, size.h * s);
    m.fillRect(ox + (size.w - 1) * s, oy, s, size.h * s);
    const exit = this.interiorExit(size);
    m.fillStyle = '#3a2415';
    m.fillRect(ox + exit.x * s, oy + exit.y * s, s, s);
    m.fillStyle = '#ffffff';
    m.beginPath();
    m.arc(ox + (this.interiorTile.x + 0.5) * s, oy + (this.interiorTile.y + 0.5) * s, Math.max(2, s * 0.4), 0, Math.PI * 2);
    m.fill();
  }

  /** Stone Soup, drawn: the dungeon grid — stone walls and
   * floors, torches, the stairs, loot, monsters, and you. */
  private renderDungeon(): void {
    const ctx = this.ctx;
    const layout = this.dungeonLayout();
    const { z, camX, camY } = this.dungeonView();
    const visW = this.viewW / z, visH = this.viewH / z;
    ctx.setTransform(this.dpr * z, 0, 0, this.dpr * z, -camX * this.dpr * z, -camY * this.dpr * z);
    // A dark surround so the dungeon reads as a space of its own.
    ctx.fillStyle = '#0a0808';
    ctx.fillRect(camX, camY, visW, visH);
    for (let y = 0; y < layout.h; y++) {
      for (let x = 0; x < layout.w; x++) {
        const px = x * TILE, py = y * TILE;
        if (layout.tiles[y][x] === '#') {
          // Stone wall: dark blocks with a lighter top edge.
          ctx.fillStyle = '#3a3a40';
          ctx.fillRect(px + 1, py + 1, 30, 30);
          ctx.fillStyle = '#55555e';
          ctx.fillRect(px + 1, py + 1, 30, 3);
          ctx.fillStyle = '#2a2a2e';
          ctx.fillRect(px + 15, py + 1, 2, 30);
        } else {
          // Stone floor: grey slabs, varied by the seed hash.
          const v = World.hash(x + 5000, y + 5000);
          ctx.fillStyle = v < 0.33 ? '#5c5c60' : v < 0.66 ? '#646468' : '#56565a';
          ctx.fillRect(px, py, TILE, TILE);
          ctx.fillStyle = '#4a4a4e';
          ctx.fillRect(px, py + 15, TILE, 1);
          ctx.fillRect(px + 15, py, 1, TILE);
        }
      }
    }
    // The stairs: stone steps with a gold frame, so they read as
    // the way back up.
    const s = layout.stairs;
    const sx = s.x * TILE, sy = s.y * TILE;
    ctx.fillStyle = '#2a2a2e';
    ctx.fillRect(sx, sy, TILE, TILE);
    ctx.fillStyle = '#8a8a8a';
    for (let i = 0; i < 4; i++) ctx.fillRect(sx + 4, sy + 5 + i * 6, 24 - i * 4, 4);
    ctx.fillStyle = '#e8b923';
    ctx.fillRect(sx + 2, sy + 2, 28, 2);
    ctx.fillRect(sx + 2, sy + 2, 2, 28);
    ctx.fillRect(sx + 28, sy + 2, 2, 28);
    ctx.fillRect(sx + 2, sy + 28, 28, 2);
    // Torches: a flame on the floor.
    for (const t of layout.torches) {
      const cx = (t.x + 0.5) * TILE, cy = (t.y + 0.5) * TILE;
      ctx.fillStyle = '#6b4a2a';
      ctx.fillRect(cx - 2, cy - 2, 4, 10);
      ctx.fillStyle = '#ff9d2e';
      ctx.beginPath();
      ctx.arc(cx, cy - 6, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd75e';
      ctx.beginPath();
      ctx.arc(cx, cy - 6, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // Loot piles on the floor.
    for (const g of this.dungeonLoot) {
      const cx = (g.x + 0.5) * TILE, cy = (g.y + 0.5) * TILE;
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(DUNGEON_LOOT_EMOJI[g.id] ?? '▣', cx, cy + 6);
      if (g.count > 1) {
        ctx.font = 'bold 9px sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(`×${g.count}`, cx, cy + 16);
      }
    }
    // Dungeon monsters, under you (so you stay on top when you
    // share a tile). They glide like everyone else.
    this.drawAnimals(ctx, camX, camY, visW, visH, true);
    // You, standing in the dungeon. drawPlayer takes the pixel centre.
    const cx = (this.dungeonTile.x + 0.5) * TILE;
    const cy = (this.dungeonTile.y + 0.5) * TILE;
    this.drawPlayer(ctx, cx, cy);
    // The dungeon's name, and how to leave — a bar just below the
    // dungeon, in the dark space, clear of the HUD, the readout,
    // and the D-pad.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const roomW = layout.w * TILE, roomH = layout.h * TILE;
    const labelW = Math.min(280, this.viewW - 16);
    const labelX = (this.viewW - labelW) / 2;
    const labelY = Math.min(this.viewH / 2 + (roomH * z) / 2 + 12, this.viewH - 60);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(labelX, labelY, labelW, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Stone Soup', this.viewW / 2, labelY + 19);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = '#e8d9b0';
    ctx.fillText('Walk to the stairs to climb back up', this.viewW / 2, labelY + 36);
    ctx.textAlign = 'left';
    // The minimap shows the dungeon while you are inside.
    this.drawDungeonMinimap(layout);
  }

  /** The minimap while you are in the dungeon: the stone grid
   * with a gold dot for the stairs and a dot for you. */
  private drawDungeonMinimap(layout: DungeonLayout): void {
    const m = this.minimapCtx;
    if (!m) return;
    m.clearRect(0, 0, 128, 128);
    m.fillStyle = '#0a0808';
    m.fillRect(0, 0, 128, 128);
    const s = Math.min(128 / layout.w, 128 / layout.h);
    const ox = (128 - layout.w * s) / 2, oy = (128 - layout.h * s) / 2;
    for (let y = 0; y < layout.h; y++) {
      for (let x = 0; x < layout.w; x++) {
        if (layout.tiles[y][x] === '.') {
          m.fillStyle = '#646468';
          m.fillRect(ox + x * s, oy + y * s, s, s);
        }
      }
    }
    m.fillStyle = '#e8b923';
    m.fillRect(ox + layout.stairs.x * s, oy + layout.stairs.y * s, s, s);
    m.fillStyle = '#ffffff';
    m.beginPath();
    m.arc(ox + (this.dungeonTile.x + 0.5) * s, oy + (this.dungeonTile.y + 0.5) * s, Math.max(2, s * 0.4), 0, Math.PI * 2);
    m.fill();
  }

  private render(): void {
    // In the dungeon: Stone Soup is its own little world — stone
    // floors and walls, torches, monsters, gold, and the stairs
    // back up. No overworld, no sun shadows while you are down
    // here.
    if (this.insideDungeon) {
      this.renderDungeon();
      return;
    }
    // Inside a building: the interior room is its own little world
    // — a floor, walls, an exit door, and you. No overworld, no
    // sun shadows, no minimap terrain while you are in here.
    if (this.insideBuilding) {
      this.renderInterior();
      return;
    }
    const ctx = this.ctx;

    const p = this.playerPixel();
    // playerPixel() is the tile CENTRE ((tile + 0.5) * TILE), so
    // subtract the half-tile to get the fractional tile coordinate.
    this.lastRenderTile = { x: p.x / TILE - 0.5, y: p.y / TILE - 0.5 };
    // Visible world size at the current zoom (world pixels).
    const visW = this.viewW / this.zoom;
    const visH = this.viewH / this.zoom;
    // Camera follows the player. No world edge to clamp to: the world
    // generates new chunks as you walk.
    const camX = p.x - visW / 2;
    const camY = p.y - visH / 2;
    this.viewRect = { x: camX, y: camY, w: visW, h: visH };

    // World-space transform: everything below draws in world pixels.
    ctx.setTransform(this.dpr * this.zoom, 0, 0, this.dpr * this.zoom, -camX * this.dpr * this.zoom, -camY * this.dpr * this.zoom);
    ctx.fillStyle = '#2c5a24';
    ctx.fillRect(camX, camY, visW, visH);
    // Ground, then the sun shadows on it, then the vegetation on
    // top of the shadows — so a tree stands on its own shadow and
    // the shadow never covers a canopy.
    this.world.drawGround(ctx, camX, camY, visW, visH, this.clock.tick);
    this.drawShadows(ctx, camX, camY, visW, visH);
    this.world.drawVegetation(ctx, camX, camY, visW, visH, this.clock.tick, (tx, ty) => this.grassPressAt(tx, ty));

    // The golden apple, lying on the ground by the spawn until you
    // pick it up: a gold apple with a leaf, and the words "golden
    // apple" under it. There is only one.
    if (!this.goldenAppleTaken) {
      const ax = (Game.GOLDEN_APPLE_TILE.x + 0.5) * TILE;
      const ay = (Game.GOLDEN_APPLE_TILE.y + 0.5) * TILE;
      if (ax >= camX - TILE && ax <= camX + visW + TILE && ay >= camY - TILE && ay <= camY + visH + TILE) {
        ctx.fillStyle = '#f2c230';
        ctx.beginPath();
        ctx.arc(ax, ay, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c8931a';
        ctx.beginPath();
        ctx.arc(ax - 2, ay + 2, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#5a3a1a';
        ctx.fillRect(ax - 1, ay - 10, 2, 4);
        ctx.fillStyle = '#3a8a2a';
        ctx.beginPath();
        ctx.ellipse(ax + 4, ay - 8, 4, 2, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillText('golden apple', ax + 1, ay + 15);
        ctx.fillStyle = '#ffd75e';
        ctx.fillText('golden apple', ax, ay + 14);
      }
    }

    // Items lying on the ground — what an NPC set down for you, or
    // anything else dropped here. The item's own icon, small, with
    // a count when there is more than one in the pile.
    for (const g of this.groundItems) {
      const gx = (g.x + 0.5) * TILE;
      const gy = (g.y + 0.5) * TILE;
      if (gx < camX - TILE || gx > camX + visW + TILE || gy < camY - TILE || gy > camY + visH + TILE) continue;
      const icon = toolIcon(g.id);
      if (icon) {
        ctx.drawImage(icon, gx - 11, gy - 11, 22, 22);
      } else {
        ctx.fillStyle = '#e8b923';
        ctx.beginPath();
        ctx.arc(gx, gy, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      if (g.count > 1) {
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillText('×' + g.count, gx + 1, gy + 17);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('×' + g.count, gx, gy + 16);
      }
    }

    // Bones — where someone died. A small bone pile on the ground,
    // with their name under it when you are close enough to read.
    for (const b of this.bones) {
      const bx = (b.x + 0.5) * TILE;
      const by = (b.y + 0.5) * TILE;
      if (bx < camX - TILE || bx > camX + visW + TILE || by < camY - TILE || by > camY + visH + TILE) continue;
      ctx.font = '15px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🦴', bx, by + 5);
      ctx.font = 'bold 9px sans-serif';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillText(b.name, bx + 1, by + 16);
      ctx.fillStyle = '#e8e8e8';
      ctx.fillText(b.name, bx, by + 15);
    }

    // Tilled dirt patches: lumpy brown soil, drawn on the ground.
    // A planted patch grows wheat: a small green sprout, then tall
    // green stalks, then ripe and yellow when it is ready to cut.
    for (const d of this.dirtPatches) {
      const dx = d.x * TILE, dy = d.y * TILE;
      if (dx < camX - TILE || dx > camX + visW + TILE || dy < camY - TILE || dy > camY + visH + TILE) continue;
      ctx.fillStyle = '#6b4a2a';
      ctx.fillRect(dx + 1, dy + 1, 30, 30);
      ctx.fillStyle = '#8a5a35';
      ctx.fillRect(dx + 3, dy + 4, 8, 5);
      ctx.fillRect(dx + 18, dy + 8, 9, 5);
      ctx.fillRect(dx + 8, dy + 18, 10, 5);
      ctx.fillRect(dx + 20, dy + 22, 7, 4);
      ctx.fillStyle = '#4a2f18';
      ctx.fillRect(dx + 5, dy + 12, 6, 4);
      ctx.fillRect(dx + 16, dy + 3, 7, 4);
      const stage = this.wheatStageAt(d);
      if (stage !== null) {
        const cx = dx + 16, base = dy + 26;
        if (stage === 0) {
          ctx.strokeStyle = 'hsl(110, 50%, 35%)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx - 4, base); ctx.lineTo(cx - 5, base - 8);
          ctx.moveTo(cx + 4, base); ctx.lineTo(cx + 5, base - 8);
          ctx.moveTo(cx, base); ctx.lineTo(cx, base - 10);
          ctx.stroke();
        } else if (stage === 1) {
          ctx.strokeStyle = 'hsl(100, 55%, 32%)';
          ctx.lineWidth = 2;
          for (const off of [-8, -3, 2, 7]) {
            ctx.beginPath();
            ctx.moveTo(cx + off, base);
            ctx.lineTo(cx + off + 1, base - 18);
            ctx.stroke();
          }
        } else {
          ctx.strokeStyle = 'hsl(45, 70%, 45%)';
          ctx.lineWidth = 2;
          for (const off of [-8, -3, 2, 7]) {
            ctx.beginPath();
            ctx.moveTo(cx + off, base);
            ctx.lineTo(cx + off + 1, base - 20);
            ctx.stroke();
            ctx.fillStyle = 'hsl(48, 85%, 55%)';
            ctx.beginPath();
            ctx.arc(cx + off + 1, base - 22, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Wells: a stone ring with a little roof, drawn on the ground.
    for (const w of this.placedWells) {
      const wx = w.x * TILE, wy = w.y * TILE;
      if (wx < camX - TILE || wx > camX + visW + TILE || wy < camY - TILE || wy > camY + visH + TILE) continue;
      ctx.fillStyle = '#8a8a8a';
      ctx.fillRect(wx + 6, wy + 14, 20, 12);
      ctx.fillStyle = '#5a5a5a';
      ctx.fillRect(wx + 6, wy + 14, 20, 3);
      ctx.fillStyle = '#2a4a6a';
      ctx.fillRect(wx + 10, wy + 18, 12, 6);
      ctx.fillStyle = '#6b4a2a';
      ctx.fillRect(wx + 7, wy + 4, 3, 12);
      ctx.fillRect(wx + 22, wy + 4, 3, 12);
      ctx.fillStyle = '#a83232';
      ctx.beginPath();
      ctx.moveTo(wx + 4, wy + 8);
      ctx.lineTo(wx + 16, wy + 1);
      ctx.lineTo(wx + 28, wy + 8);
      ctx.closePath();
      ctx.fill();
    }

    // The dungeon staircase by the spawn: stone steps going down
    // into the dark, with a gold frame — walk onto it to descend.
    {
      const sx = this.dungeonStairs.x * TILE, sy = this.dungeonStairs.y * TILE;
      if (!(sx < camX - TILE || sx > camX + visW + TILE || sy < camY - TILE || sy > camY + visH + TILE)) {
        ctx.fillStyle = '#2a2a2e';
        ctx.fillRect(sx, sy, TILE, TILE);
        ctx.fillStyle = '#8a8a8a';
        for (let i = 0; i < 4; i++) ctx.fillRect(sx + 4, sy + 5 + i * 6, 24 - i * 4, 4);
        ctx.fillStyle = '#e8b923';
        ctx.fillRect(sx + 2, sy + 2, 28, 2);
        ctx.fillRect(sx + 2, sy + 2, 2, 28);
        ctx.fillRect(sx + 28, sy + 2, 2, 28);
        ctx.fillRect(sx + 2, sy + 28, 28, 2);
      }
    }

    // Placed wood planks: a wooden floor on the ground. Drawn before
    // the furniture so beds and tables sit on top of it. Three
    // horizontal boards with darker seams between them.
    for (const p of this.placedPlanks) {
      const px = p.x * TILE, py = p.y * TILE;
      if (px < camX - TILE || px > camX + visW + TILE || py < camY - TILE || py > camY + visH + TILE) continue;
      ctx.fillStyle = '#b08a4f'; // wood boards
      ctx.fillRect(px + 1, py + 1, 30, 30);
      ctx.fillStyle = '#8a6a3a'; // seams between the boards
      ctx.fillRect(px + 1, py + 11, 30, 2);
      ctx.fillRect(px + 1, py + 21, 30, 2);
      ctx.fillStyle = '#c89b5e'; // lighter top edge of each board
      ctx.fillRect(px + 1, py + 1, 30, 2);
      ctx.fillRect(px + 1, py + 13, 30, 2);
      ctx.fillRect(px + 1, py + 23, 30, 2);
    }

    // Placed beds: furniture on the ground, drawn after the world
    // (like the apple) so they sit on top of the grass. A bed is a
    // wooden frame with a mattress, a pillow at the head, and a red
    // blanket over the foot.
    for (const b of this.placedBeds) {
      const bx = b.x * TILE, by = b.y * TILE;
      if (bx < camX - TILE || bx > camX + visW + TILE || by < camY - TILE || by > camY + visH + TILE) continue;
      ctx.fillStyle = '#6b4a2a'; // wooden frame
      ctx.fillRect(bx + 2, by + 6, 28, 20);
      ctx.fillStyle = '#dfe8f2'; // mattress
      ctx.fillRect(bx + 4, by + 8, 24, 16);
      ctx.fillStyle = '#ffffff'; // pillow at the head (left)
      ctx.fillRect(bx + 5, by + 10, 6, 12);
      ctx.fillStyle = '#b03a3a'; // blanket over the foot (right)
      ctx.fillRect(bx + 15, by + 8, 13, 16);
    }

    // Placed crafting tables: a wooden worktop on four legs, with a
    // few tools laid on it. Drawn after the beds so they sit on top.
    for (const t of this.placedTables) {
      const tx = t.x * TILE, ty = t.y * TILE;
      if (tx < camX - TILE || tx > camX + visW + TILE || ty < camY - TILE || ty > camY + visH + TILE) continue;
      ctx.fillStyle = '#5a3a1e'; // legs
      ctx.fillRect(tx + 4, ty + 18, 3, 10);
      ctx.fillRect(tx + 25, ty + 18, 3, 10);
      ctx.fillStyle = '#8a5a2a'; // worktop
      ctx.fillRect(tx + 2, ty + 12, 28, 8);
      ctx.fillStyle = '#a8763e'; // lighter top edge
      ctx.fillRect(tx + 2, ty + 12, 28, 3);
      ctx.fillStyle = '#c8c8c8'; // a hammer and a saw on top
      ctx.fillRect(tx + 8, ty + 14, 6, 2);
      ctx.fillRect(tx + 19, ty + 15, 7, 2);
    }

    // Placed chests: a wooden box with a darker lid band and a gold
    // latch, so it reads as storage at a glance. Drawn after the
    // tables.
    for (const c of this.placedChests) {
      const cx = c.x * TILE, cy = c.y * TILE;
      if (cx < camX - TILE || cx > camX + visW + TILE || cy < camY - TILE || cy > camY + visH + TILE) continue;
      ctx.fillStyle = '#6b4a2a'; // wooden box
      ctx.fillRect(cx + 3, cy + 10, 26, 18);
      ctx.fillStyle = '#8a5a2a'; // lid
      ctx.fillRect(cx + 3, cy + 10, 26, 7);
      ctx.fillStyle = '#a8763e'; // lighter lid edge
      ctx.fillRect(cx + 3, cy + 10, 26, 2);
      ctx.fillStyle = '#4a2f1a'; // dark band around the lid
      ctx.fillRect(cx + 3, cy + 16, 26, 2);
      ctx.fillStyle = '#e8b923'; // gold latch
      ctx.fillRect(cx + 14, cy + 15, 4, 5);
    }

    // Placed wood walls: a barrier of upright dark reddish-brown
    // logs, clearly different from the light horizontal plank floor.
    // Vertical log seams, a darker base, and a lighter top edge.
    for (const w of this.placedWalls) {
      const wx = w.x * TILE, wy = w.y * TILE;
      if (wx < camX - TILE || wx > camX + visW + TILE || wy < camY - TILE || wy > camY + visH + TILE) continue;
      ctx.fillStyle = '#6e3b1f'; // log wall
      ctx.fillRect(wx + 1, wy + 1, 30, 30);
      ctx.fillStyle = '#4a2a12'; // vertical seams between the logs
      ctx.fillRect(wx + 10, wy + 1, 2, 30);
      ctx.fillRect(wx + 20, wy + 1, 2, 30);
      ctx.fillStyle = '#3a2010'; // darker base
      ctx.fillRect(wx + 1, wy + 27, 30, 4);
      ctx.fillStyle = '#8a5a2a'; // lighter top edge
      ctx.fillRect(wx + 1, wy + 1, 30, 3);
    }

    // Placed buildings: the big Pixel Village art, drawn with its
    // base on the footprint's south edge and its width across the
    // footprint, so the art and the collision agree. A dark doorway
    // marks the door tile (south-centre) — step on it to go in.
    for (const b of this.placedBuildings) {
      const def = buildingById(b.id);
      if (!def) continue;
      const bx = b.x * TILE, by = b.y * TILE;
      const bw = def.w * TILE, bh = def.h * TILE;
      // The art towers above the footprint (a belltower is ~8 tiles
      // tall), so allow a generous margin above it when culling.
      if (bx + bw < camX - TILE || bx > camX + visW + TILE || by + bh < camY - 320 || by > camY + visH + TILE) continue;
      const img = buildingSprite(b.id);
      if (img) {
        const drawW = bw;
        const drawH = drawW * (img.height / img.width);
        ctx.drawImage(img, bx, by + bh - drawH, drawW, drawH);
      } else {
        // Until the art loads, a brown block the size of the
        // footprint, so the building is visible from the first frame.
        ctx.fillStyle = '#7a5230';
        ctx.fillRect(bx + 2, by + 2, bw - 4, bh - 4);
        ctx.fillStyle = '#5a3a1e';
        ctx.fillRect(bx + 2, by + 2, bw - 4, 5);
      }
      // The door: a dark opening on the south-centre tile.
      const d = this.buildingDoor(b, def);
      ctx.fillStyle = '#2a1a0e';
      ctx.fillRect(d.x * TILE + 7, d.y * TILE + 10, 18, 22);
      ctx.fillStyle = '#8a5a2a';
      ctx.fillRect(d.x * TILE + 5, d.y * TILE + 8, 22, 3);
    }

    // Hold-to-place: while the finger is held down with a placeable
    // item in hand, the tile under it highlights yellow until release.
    if (this.placingItem && this.placeTarget) {
      const hx = this.placeTarget.x * TILE, hy = this.placeTarget.y * TILE;
      const ok = this.canPlaceItemAt(this.placingItem, this.placeTarget.x, this.placeTarget.y);
      ctx.fillStyle = ok ? 'rgba(255, 215, 94, 0.35)' : 'rgba(200, 60, 60, 0.35)';
      ctx.strokeStyle = ok ? '#ffd75e' : '#c83c3c';
      ctx.lineWidth = 2;
      // A building blueprint highlights its whole footprint, not
      // just the one tile under the finger.
      const bdef = isBlueprintId(this.placingItem) ? buildingForBlueprint(this.placingItem) : null;
      if (bdef) {
        ctx.fillRect(hx, hy, bdef.w * TILE, bdef.h * TILE);
        ctx.strokeRect(hx + 1, hy + 1, bdef.w * TILE - 2, bdef.h * TILE - 2);
      } else {
        ctx.fillRect(hx, hy, TILE, TILE);
        ctx.strokeRect(hx + 1, hy + 1, TILE - 2, TILE - 2);
      }
    }

    // Hold-to-till: while the finger is held down with a stone hoe,
    // the tile under it highlights yellow (or red, if it cannot be
    // tilled) until release, when it becomes a dirt patch.
    if (this.tillingTile) {
      const hx = this.tillingTile.x * TILE, hy = this.tillingTile.y * TILE;
      const ok = this.canTillAt(this.tillingTile.x, this.tillingTile.y);
      ctx.fillStyle = ok ? 'rgba(255, 215, 94, 0.35)' : 'rgba(200, 60, 60, 0.35)';
      ctx.strokeStyle = ok ? '#ffd75e' : '#c83c3c';
      ctx.lineWidth = 2;
      ctx.fillRect(hx, hy, TILE, TILE);
      ctx.strokeRect(hx + 1, hy + 1, TILE - 2, TILE - 2);
    }

    // Hold-to-drop: while the finger is held down with a droppable
    // item in the selected hand, the tile under it highlights
    // yellow (or red, if a pile cannot sit there) until release,
    // when the stack drops there. The square never leaves the
    // 2-tile drop distance around you.
    if (this.droppingItem && this.dropTarget) {
      const hx = this.dropTarget.x * TILE, hy = this.dropTarget.y * TILE;
      const ok = this.canDropAt(this.dropTarget.x, this.dropTarget.y);
      ctx.fillStyle = ok ? 'rgba(255, 215, 94, 0.35)' : 'rgba(200, 60, 60, 0.35)';
      ctx.strokeStyle = ok ? '#ffd75e' : '#c83c3c';
      ctx.lineWidth = 2;
      ctx.fillRect(hx, hy, TILE, TILE);
      ctx.strokeRect(hx + 1, hy + 1, TILE - 2, TILE - 2);
    }

    // Eve (your companion), drawn before you so you stay on top if
    // you share a tile. She glides like you do, and bobs gently
    // when she stands still (idle animation).
    this.drawEve(ctx, camX, camY, visW, visH);
    // Your child with Eve, standing where it was born. It grows
    // from Child to Teen to Adult as the ticks pass.
    this.drawKid(ctx, camX, camY, visW, visH);
    // Animals, under you (so you stay on top when you share a
    // tile). They glide like everyone else.
    this.drawAnimals(ctx, camX, camY, visW, visH);

    // Run bob: a small hop mid-step while the sprite glides.
    const bob = this.steppedThisTick ? -Math.sin(this.clock.alpha * Math.PI) * 3 : 0;
    this.drawPlayer(ctx, p.x, p.y + bob);

    // Day and night: after dark the world is washed in deep blue,
    // deepest at midnight, fading in at dusk and out at dawn. The
    // overlay sits over the world and everyone in it (the minimap
    // and the UI are separate, so they stay bright).
    const dark = this.darkness;
    if (dark > 0) {
      ctx.fillStyle = `rgba(8, 10, 38, ${(dark * 0.55).toFixed(3)})`;
      ctx.fillRect(camX, camY, visW, visH);
    }

    this.drawMinimap();
    // The Pickup and Talk buttons follow your position every frame
    // (so they appear the moment you step or teleport into range).
    this.syncApplePickupButton();
    this.syncEveTalkButton();
  }

  /** Eve — a blocky companion with long golden hair and a rose dress,
   * distinct from your blue tunic and short brown hair. She turns to
   * face the last direction she walked, like you do. Idle: a gentle
   * bob. Walking: she glides between tiles. Talking: she waves
   * (her right arm raises for 1.5s). */
  /** The tool an NPC visibly holds: the one they actually carry.
   * Never a tool they do not have — Eve shows an axe only once you
   * have given her one. (The old version returned a tool from the
   * work assignment, so she looked like she owned an axe she had
   * never been given.) */
  private npcWorkTool(npc: { tool: 'woodAxe' | 'woodPickaxe' | 'scythe' | 'stoneHoe' | null }): string | null {
    return npc.tool;
  }

  private drawEve(ctx: CanvasRenderingContext2D, camX: number, camY: number, visW: number, visH: number): void {
    const a = this.clock.alpha;
    const fx = this.eve.prevTile.x + (this.eve.tile.x - this.eve.prevTile.x) * a;
    const fy = this.eve.prevTile.y + (this.eve.tile.y - this.eve.prevTile.y) * a;
    // Remember where she was last rendered (a fractional tile), so
    // the next step's glide anchors there instead of snapping back
    // to a whole tile — the same fix as your own walk (v21).
    this.eve.lastRenderTile = { x: fx, y: fy };
    const cx = (fx + 0.5) * TILE;
    const cy = (fy + 0.5) * TILE;
    if (cx < camX - TILE || cx > camX + visW + TILE || cy < camY - TILE || cy > camY + visH + TILE) return;
    const moving = this.eve.prevTile.x !== this.eve.tile.x || this.eve.prevTile.y !== this.eve.tile.y;
    const idleBob = 0; // standing still means standing still — no bob
    const walkBob = moving ? -Math.sin(a * Math.PI) * 2 : 0;
    const dir = this.eve.facing;
    // Eve's own sprite (front / side / back, 6 walk frames each).
    // The side pose faces right, so it is flipped for facing left.
    // Drawn 44px tall with the feet at the shadow (cy + 12) — the
    // same height as your sprite. The walk frame is driven by the
    // glide itself: one full 6-frame cycle per step (frame =
    // alpha * 6), so her feet swing through the whole stride.
    // Standing still shows frame 0 (idle).
    // Falls back to the procedural drawing until the sprite loads.
    const sprites = eveSprites();
    if (sprites) {
      const frames = dir.y === -1 ? sprites.back : dir.x !== 0 ? sprites.side : sprites.front;
      const frame = moving ? Math.floor(a * 6) % 6 : 0;
      const img = frames[frame];
      const drawH = 44;
      const drawW = (img.width / img.height) * drawH;
      const top = cy + 12 - drawH + idleBob + walkBob;
      this.eveLastDrawTop = top;
      if (dir.x !== 0 && dir.x === -1) {
        ctx.save();
        ctx.translate(cx, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, -drawW / 2, top, drawW, drawH);
        ctx.restore();
      } else {
        ctx.drawImage(img, cx - drawW / 2, top, drawW, drawH);
      }
      // Name label above her head.
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillText('Eve', cx + 1, top - 5);
      ctx.fillStyle = '#fff';
      ctx.fillText('Eve', cx, top - 6);
      // Thought bubble and low-need icons above her head.
      this.drawNpcOverhead(ctx, cx, top, this.eve);
      // While she is working, she holds the tool for the job.
      const workTool = this.npcWorkTool(this.eve);
      if (workTool) this.drawHeldTool(ctx, cx, cy, dir, workTool);
      return;
    }
    const top = cy - 14 + idleBob + walkBob; // head top
    this.eveLastDrawTop = top;
    const hair = '#e8c85a'; // long golden hair
    const dress = '#c85a6a'; // rose dress
    const skin = '#f2c89b';
    // Long hair: down past the shoulders (behind the body).
    ctx.fillStyle = hair;
    if (dir.y === 1) {
      // Front: hair frames the face on both sides, down to the shoulders.
      ctx.fillRect(cx - 9, top, 4, 20);
      ctx.fillRect(cx + 5, top, 4, 20);
      ctx.fillRect(cx - 8, top, 16, 6);
    } else if (dir.y === -1) {
      // Back: long hair covers the whole head and back.
      ctx.fillRect(cx - 8, top, 16, 22);
    } else {
      // Profile: hair covers the back half + a long lock behind.
      const back = dir.x === 1 ? -1 : 1;
      ctx.fillRect(cx + (back === 1 ? 2 : -8), top, 6, 20);
      ctx.fillRect(cx - 8, top, 16, 5);
    }
    // Head.
    ctx.fillStyle = skin;
    ctx.fillRect(cx - 7, top + 2, 14, 12);
    if (dir.y === 1) {
      // Front face: two eyes + a smile.
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(cx - 4, top + 7, 2, 2);
      ctx.fillRect(cx + 2, top + 7, 2, 2);
      ctx.fillRect(cx - 2, top + 11, 4, 1);
    } else if (dir.x !== 0) {
      // Profile: one eye on the facing side.
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(cx + (dir.x === 1 ? 2 : -4), top + 7, 2, 2);
    }
    // Dress: a rose trapezoid (wide at the hem), no legs.
    ctx.fillStyle = dress;
    ctx.beginPath();
    ctx.moveTo(cx - 6, top + 14);
    ctx.lineTo(cx + 6, top + 14);
    ctx.lineTo(cx + 9, top + 28);
    ctx.lineTo(cx - 9, top + 28);
    ctx.closePath();
    ctx.fill();
    // Arms (skin). Waving: her right arm raises.
    const waving = performance.now() < this.eve.waveUntil;
    ctx.fillStyle = skin;
    if (waving) {
      ctx.fillRect(cx + 6, top + 4, 3, 10); // raised arm
      ctx.fillRect(cx - 9, top + 15, 3, 8); // other arm down
    } else {
      ctx.fillRect(cx - 9, top + 15, 3, 8);
      ctx.fillRect(cx + 6, top + 15, 3, 8);
    }
    // Name label.
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillText('Eve', cx + 1, top - 5);
    ctx.fillStyle = '#fff';
    ctx.fillText('Eve', cx, top - 6);
    // Thought bubble and low-need icons above her head.
    this.drawNpcOverhead(ctx, cx, top, this.eve);
    // While she is working, she holds the tool for the job.
    const workTool = this.npcWorkTool(this.eve);
    if (workTool) this.drawHeldTool(ctx, cx, cy, dir, workTool);
    // In the shade of a tree, the shade falls on her too.
    this.drawShadeOverlay(ctx, cx, cy, 22, 30);
  }

  /** Your child with Eve: a small blocky figure with golden hair
   * (like Mom) and a green tunic. It grows as the ticks pass —
   * Child is about half size, Teen three-quarters, Adult full
   * size — and it walks the starting area like Eve does, gliding
   * between tiles and turning to face where it walks. */
  private drawKid(ctx: CanvasRenderingContext2D, camX: number, camY: number, visW: number, visH: number): void {
    for (const kid of this.kids) this.drawOneKid(ctx, camX, camY, visW, visH, kid);
  }

  /** Draw one of your children. Boys and girls look the same at
   * this size (golden hair, green tunic) — the name label tells
   * them apart. While a child is working they hold the tool for
   * the job, like Eve does. */
  private drawOneKid(ctx: CanvasRenderingContext2D, camX: number, camY: number, visW: number, visH: number, kid: Kid): void {
    const stage = this.kidStage(kid) ?? 'Child';
    const scale = stage === 'Child' ? 0.55 : stage === 'Teen' ? 0.75 : 1;
    const a = this.clock.alpha;
    const fx = kid.prevTile.x + (kid.tile.x - kid.prevTile.x) * a;
    const fy = kid.prevTile.y + (kid.tile.y - kid.prevTile.y) * a;
    // Remember where it was last rendered (a fractional tile), so
    // the next step's glide anchors there — the v34 fix.
    kid.lastRenderTile = { x: fx, y: fy };
    const cx = (fx + 0.5) * TILE;
    const cy = (fy + 0.5) * TILE;
    if (cx < camX - TILE || cx > camX + visW + TILE || cy < camY - TILE || cy > camY + visH + TILE) return;
    const moving = kid.prevTile.x !== kid.tile.x || kid.prevTile.y !== kid.tile.y;
    const bob = moving ? -Math.sin(a * Math.PI) * 2 : 0; // standing still means standing still — no bob
    const top = cy - 14 * scale + bob; // head top
    kid.lastDrawTop = top;
    const dir = kid.facing;
    // A grown-up child looks like their parent: a grown son uses
    // your sprite, a grown daughter uses Eve's. Child and Teen keep
    // the small procedural drawing below. Falls back to it until
    // the sprite loads.
    if (stage === 'Adult') {
      const sprites = kid.gender === 'male' ? playerSprites() : eveSprites();
      if (sprites) {
        const frames = dir.y === -1 ? sprites.back : dir.x !== 0 ? sprites.side : sprites.front;
        const frame = moving ? Math.floor(a * 6) % 6 : 0;
        const img = frames[frame];
        const drawH = 44;
        const drawW = (img.width / img.height) * drawH;
        const spriteTop = cy + 12 - drawH + bob;
        kid.lastDrawTop = spriteTop;
        if (dir.x !== 0 && dir.x === -1) {
          ctx.save();
          ctx.translate(cx, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(img, -drawW / 2, spriteTop, drawW, drawH);
          ctx.restore();
        } else {
          ctx.drawImage(img, cx - drawW / 2, spriteTop, drawW, drawH);
        }
        // Name label.
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillText(kid.name, cx + 1, spriteTop - 5);
        ctx.fillStyle = '#fff';
        ctx.fillText(kid.name, cx, spriteTop - 6);
        // While working, they hold the tool for the job.
        const workTool = this.npcWorkTool(kid);
        if (workTool) this.drawHeldTool(ctx, cx, cy, dir, workTool);
        // In the shade of a tree, the shade falls on them too.
        this.drawShadeOverlay(ctx, cx, cy, 22, 30);
        return;
      }
    }
    const skin = '#f2c89b';
    const hair = '#e8c85a'; // golden hair, like Mom
    const tunic = '#3a8a4a'; // green tunic
    // Hair: a cap on top; from behind it covers the whole head.
    ctx.fillStyle = hair;
    if (dir.y === -1) {
      ctx.fillRect(cx - 8 * scale, top, 16 * scale, 14 * scale);
    } else {
      ctx.fillRect(cx - 8 * scale, top, 16 * scale, 5 * scale);
    }
    // Head.
    ctx.fillStyle = skin;
    ctx.fillRect(cx - 7 * scale, top + 2 * scale, 14 * scale, 12 * scale);
    if (dir.y === 1) {
      // Front face: two eyes + a smile.
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(cx - 4 * scale, top + 7 * scale, 2 * scale, 2 * scale);
      ctx.fillRect(cx + 2 * scale, top + 7 * scale, 2 * scale, 2 * scale);
      ctx.fillRect(cx - 2 * scale, top + 11 * scale, 4 * scale, 1 * scale);
    } else if (dir.x !== 0) {
      // Profile: one eye on the facing side.
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(cx + (dir.x === 1 ? 2 : -4) * scale, top + 7 * scale, 2 * scale, 2 * scale);
    }
    // Tunic.
    ctx.fillStyle = tunic;
    ctx.fillRect(cx - 6 * scale, top + 14 * scale, 12 * scale, 14 * scale);
    // Arms.
    ctx.fillStyle = skin;
    ctx.fillRect(cx - 9 * scale, top + 15 * scale, 3 * scale, 8 * scale);
    ctx.fillRect(cx + 6 * scale, top + 15 * scale, 3 * scale, 8 * scale);
    // While working, they hold the tool for the job.
    const workTool = this.npcWorkTool(kid);
    if (workTool) this.drawHeldTool(ctx, cx, cy, dir, workTool, scale);
    // Name label.
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillText(kid.name, cx + 1, top - 5);
    ctx.fillStyle = '#fff';
    ctx.fillText(kid.name, cx, top - 6);
    // A crying baby shows it — a cry above their head, so you can
    // see at a glance that their mother needs to come feed them.
    const crying = stage === 'Child' && kid.hunger < BABY_CRY_HUNGER;
    if (crying) {
      ctx.font = '13px sans-serif';
      ctx.fillText('😭', cx, top - 20);
    }
    // Thought bubble and low-need icons above their head (the cry
    // face already says "hungry" for a baby, so no extra 🍖 then).
    this.drawNpcOverhead(ctx, cx, top, kid, crying);
    // In the shade of a tree, the shade falls on them too.
    this.drawShadeOverlay(ctx, cx, cy, 22 * scale, 30 * scale);
  }

  /** Original blocky character, drawn from canvas rects. ~24×28px.
   * The sprite turns to face the last walked direction:
   * - down: front view — face, two eyes, mouth;
   * - up: back view — hair covers the whole head, no face;
   * - left/right: profile — hair covers the back half, one eye, and
   *   only the near arm shows. The body is narrower in profile. */
  /** The tool the selected hand is holding, if it is a tool. */
  private selectedToolId(): string | null {
    if (!this.selectedHand) return null;
    const id = this.hands[this.selectedHand]?.id;
    return id && TOOL_IDS.has(id) ? id : null;
  }

  /** Draw a tool in a character's hand: the icon, at the side the
   * character faces, tilted like it is being held. (cx, cy) is the
   * tile centre, facing is the character's facing. */
  private drawHeldTool(ctx: CanvasRenderingContext2D, cx: number, cy: number, facing: Vec, toolId: string, scale = 1): void {
    const img = toolIcon(toolId);
    if (!img) return;
    // The hand sits at the side you face (right side when facing
    // down, left side when facing up so it stays visible).
    const hx = facing.x !== 0 ? cx + facing.x * 14 * scale : cx + 12 * scale;
    const hy = cy + 2 * scale;
    const size = 20 * scale;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(facing.x === -1 ? -0.6 : 0.6);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const f = this.facing;
    const side = f.x !== 0; // left/right profile
    const back = f.y === -1; // facing away from the viewer
    // (Your ground shadow is drawn by drawShadows — it turns with
    // the sun, unlike the old static ellipse here.)

    // The player's own sprite (front / side / back, 6 walk frames
    // each). The side pose faces right, so it is flipped for facing
    // left. Drawn 44px tall with the feet at the shadow (cy + 12) —
    // taller than the old procedural chibi, as the art is. The walk
    // frame is driven by the glide itself: one full 6-frame cycle
    // per step (frame = alpha * 6), so the feet swing through the
    // whole stride instead of changing once or twice per tile.
    // Standing still shows frame 0 (idle). Falls back to the
    // procedural drawing until the sprite loads.
    const sprites = playerSprites();
    if (sprites) {
      const frames = back ? sprites.back : side ? sprites.side : sprites.front;
      // The walk frame is driven by the glide itself: one full
      // 6-frame cycle per step. steppedThisTick is set whenever a
      // step lands (overworld or inside a building), so the cycle
      // animates in both.
      const moving = this.steppedThisTick;
      const frame = moving ? Math.floor(this.clock.alpha * 6) % 6 : 0;
      const img = frames[frame];
      const drawH = 44;
      const drawW = (img.width / img.height) * drawH;
      const top = cy + 12 - drawH;
      if (side && f.x === -1) {
        ctx.save();
        ctx.translate(cx, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, -drawW / 2, top, drawW, drawH);
        ctx.restore();
      } else {
        ctx.drawImage(img, cx - drawW / 2, top, drawW, drawH);
      }
      // A selected hand holding a tool shows it in your hand.
      const tool = this.selectedToolId();
      if (tool) this.drawHeldTool(ctx, cx, cy, f, tool);
      // In the shade of a tree, the shade falls on you.
      this.drawShadeOverlay(ctx, cx, cy, drawW, drawH);
      return;
    }

    // Procedural fallback (before the sprite loads): blue tunic,
    // brown hair, skin arms — front/back/profile by facing.
    // Legs (dark boots).
    ctx.fillStyle = '#3a2a1a';
    ctx.fillRect(cx - 7, cy + 6, 5, 6);
    ctx.fillRect(cx + 2, cy + 6, 5, 6);
    // Body — blue tunic (narrower in profile).
    const half = side ? 6 : 8;
    ctx.fillStyle = '#2f6fb2';
    ctx.fillRect(cx - half, cy - 4, half * 2, 11);
    // Belt.
    ctx.fillStyle = '#7a5a2a';
    ctx.fillRect(cx - half, cy + 3, half * 2, 2);
    // Arms — skin. Both in front/back views; only the near arm in profile.
    ctx.fillStyle = '#e8b98a';
    if (!side || f.x === -1) ctx.fillRect(cx - half - 3, cy - 3, 3, 9);
    if (!side || f.x === 1) ctx.fillRect(cx + half, cy - 3, 3, 9);
    // Head — skin.
    ctx.fillStyle = '#e8b98a';
    ctx.fillRect(cx - 7, cy - 15, 14, 11);
    // Hair.
    ctx.fillStyle = '#5a3a1a';
    if (back) {
      // Back of the head: hair covers the whole head, no face.
      ctx.fillRect(cx - 7, cy - 16, 14, 12);
    } else if (side) {
      // Profile: cap on top + hair over the back half of the head.
      ctx.fillRect(cx - 7, cy - 16, 14, 4);
      if (f.x === 1) ctx.fillRect(cx - 7, cy - 12, 7, 7);
      else ctx.fillRect(cx, cy - 12, 7, 7);
    } else {
      // Front: cap on top + side tufts.
      ctx.fillRect(cx - 7, cy - 16, 14, 4);
      ctx.fillRect(cx - 7, cy - 12, 2, 5);
      ctx.fillRect(cx + 5, cy - 12, 2, 5);
    }
    // Face.
    ctx.fillStyle = '#1a1a1a';
    if (!back && !side) {
      // Front: two eyes + mouth.
      ctx.fillRect(cx - 4, cy - 11, 2, 3);
      ctx.fillRect(cx + 2, cy - 11, 2, 3);
      ctx.fillRect(cx - 2, cy - 6, 4, 1);
    } else if (side) {
      // Profile: one eye on the facing side.
      const ex = f.x === 1 ? cx + 2 : cx - 4;
      ctx.fillRect(ex, cy - 11, 2, 3);
    }
    // Back view has no face.
    // A selected hand holding a tool shows it in your hand.
    const tool = this.selectedToolId();
    if (tool) this.drawHeldTool(ctx, cx, cy, f, tool);
    // In the shade of a tree, the shade falls on you.
    this.drawShadeOverlay(ctx, cx, cy, 22, 30);
  }
}

/** Boot the game world with the given seed + character, and show the
 * game UI (hiding the start menu / creator). */
function bootGame(opts: { seed: number; name?: string; stats?: Stats; pointsLeft?: number; save?: SaveData }): void {
  new Game(opts);
  document.body.classList.add('playing');
}

/** The start menu + character creator (shown on load, unless the
 * game is booted straight in by ?testmode=1). */
function setupStartMenu(): void {
  const startMenu = document.getElementById('start-menu');
  const creator = document.getElementById('creator');
  const newBtn = document.getElementById('start-new') as HTMLButtonElement | null;
  const continueBtn = document.getElementById('start-continue') as HTMLButtonElement | null;
  if (!startMenu || !creator || !newBtn || !continueBtn) return;

  // Continue is only available when a save exists; label it with
  // the saved character so the player knows what they are resuming.
  const save = loadSave();
  if (save) {
    continueBtn.disabled = false;
    continueBtn.textContent = `Continue — ${save.player.name} (Lv ${save.player.level})`;
  } else {
    continueBtn.disabled = true;
    continueBtn.textContent = 'Continue';
  }

  // Creator state: 15 points, all stats at 0.
  const creatorStats: Stats = { str: 0, dex: 0, con: 0, int: 0, wis: 0, luck: 0 };
  let creatorPointsLeft = CREATOR_POINTS;
  const statLabel: Record<keyof Stats, string> = {
    str: 'Strength', dex: 'Dexterity', con: 'Constitution',
    int: 'Intelligence', wis: 'Wisdom', luck: 'Luck',
  };
  const pointsEl = document.getElementById('creator-points');
  const syncCreator = () => {
    if (pointsEl) pointsEl.textContent = `Points left: ${creatorPointsLeft}`;
    (Object.keys(creatorStats) as (keyof Stats)[]).forEach((key) => {
      const valEl = document.querySelector(`#creator-stats .stat-row[data-stat="${key}"] .stat-val`);
      if (valEl) valEl.textContent = String(creatorStats[key]);
      const inc = document.querySelector(`#creator-stats .stat-row[data-stat="${key}"] button[data-inc]`) as HTMLButtonElement | null;
      const dec = document.querySelector(`#creator-stats .stat-row[data-stat="${key}"] button[data-dec]`) as HTMLButtonElement | null;
      if (inc) inc.disabled = creatorPointsLeft <= 0;
      if (dec) dec.disabled = creatorStats[key] <= 0;
    });
  };
  document.querySelectorAll('#creator-stats .stat-row').forEach((row) => {
    const key = (row as HTMLElement).dataset.stat as keyof Stats;
    row.querySelector('button[data-inc]')?.addEventListener('click', () => {
      if (creatorPointsLeft <= 0) return;
      creatorStats[key] += 1;
      creatorPointsLeft -= 1;
      syncCreator();
    });
    row.querySelector('button[data-dec]')?.addEventListener('click', () => {
      if (creatorStats[key] <= 0) return;
      creatorStats[key] -= 1;
      creatorPointsLeft += 1;
      syncCreator();
    });
  });

  // World seed: a fresh random one each time the creator opens; the
  // player can re-roll it or type their own.
  const seedInput = document.getElementById('creator-seed') as HTMLInputElement | null;
  const rerollSeed = () => {
    if (seedInput) seedInput.value = String(randomSeed());
  };
  document.getElementById('creator-reroll')?.addEventListener('click', rerollSeed);

  const showCreator = () => {
    startMenu.hidden = true;
    creator.hidden = false;
    const handedOffSeed = new URLSearchParams(window.location.search).get('seed');
    const parsedSeed = handedOffSeed === null ? NaN : Number(handedOffSeed);
    if (seedInput && Number.isSafeInteger(parsedSeed) && parsedSeed >= 0) {
      seedInput.value = String(parsedSeed);
    } else {
      rerollSeed();
    }
    syncCreator();
  };
  const showStart = () => {
    creator.hidden = true;
    startMenu.hidden = false;
  };
  newBtn.addEventListener('click', showCreator);
  continueBtn.addEventListener('click', () => {
    const s = loadSave();
    if (!s) return;
    bootGame({ seed: s.seed, save: s });
  });
  document.getElementById('creator-back')?.addEventListener('click', showStart);
  document.getElementById('creator-begin')?.addEventListener('click', () => {
    const nameInput = document.getElementById('creator-name') as HTMLInputElement | null;
    const name = (nameInput?.value ?? '').trim() || 'Adventurer';
    const seedRaw = Number(seedInput?.value);
    const seed = Number.isFinite(seedRaw) ? seedRaw : randomSeed();
    bootGame({ seed, name, stats: { ...creatorStats }, pointsLeft: creatorPointsLeft });
  });
}

// Boot: ?testmode=1 skips the menu and drops straight into the world
// with a fixed seed (seed 0 = the original layout) and a default
// character — that is the probe path, so every existing probe keeps
// working unchanged. A human player gets the start menu instead.
const params = new URLSearchParams(window.location.search);
if (params.get('testmode') === '1') {
  const seedRaw = Number(params.get('seed') ?? 0);
  bootGame({ seed: Number.isFinite(seedRaw) ? seedRaw : 0 });
} else {
  setupStartMenu();
}
// The Simulation lives off the start menu and needs no game booted.
setupSimView();
