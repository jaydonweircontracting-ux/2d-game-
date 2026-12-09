// people.ts — the first people in The Long Run.
//
// Adapted from Hollowvale's NPC/settler systems (read-only
// reference — that checkout is never edited): an NPC has a tile
// and a previous tile (smooth interpolation between them), a
// facing, a work target and carried stacks; they gather within
// NPC_HOME_RADIUS (12) of home, and a settler carrying enough
// wood builds a cottage near the settlement centre (5 wood in
// Hollowvale, 5 wood here — a tree yields 6-12, so one tree is
// one or two huts); movement is one tile per step along a BFS
// path (Hollowvale's findPath, 4-directional). What is
// different here:
//
//   * Steps run on GAME time, not every frame: one tile per game
//     minute, so the clock speed (1x/6x/24x/paused) drives
//     the people, and a paused clock pauses them.
//   * Trees are real sim plants: chopping calls sim.harvestAt,
//     which removes the plant — the sim regrows the forest, so
//     a worked-out patch recovers on its own.
//   * Trails are the PERSISTENT version of Hollowvale's
//     grassTrail (a short-lived footstep press, ~20 ticks):
//     wear accumulates per crossing and fades slowly per
//     game-day, so the paths people actually walk become dirt.
//   * Huts persist for the session and render on the terrain,
//     the map and the minimap.
//
// Milestones 2–4 (2026-12-05): the people are no longer a
// fixed chop-and-build loop. One general brain drives them
// from NEEDS (hunger, thirst, energy, warmth, health), and
// they learn through the knowledge system (src/knowledge.ts):
// observation, experimentation, practice, teaching. Chopping
// wood is now something they do when they need wood — for
// huts, for tools, for fire — not a permanent assigned job.
// A person who starves dies and leaves bones.
//
// Milestone 5 (2026-12-05): farming. People observe wild
// grain, gather its seeds, till a field near the settlement,
// plant, harvest into the granary, mill grain to flour and
// bake bread at the fire; they plant orchards from fruit
// seeds. Stored food feeds the hungry first, before anyone
// walks out to gather.
//
// People are NOT in the sim digest: their movement is
// real-time/dt-based and non-deterministic. The seed test
// never touches this module. (Drive People with fixed dt
// inputs and the seeded rng makes a run reproducible — the
// seed test does exactly that for the needs/knowledge paths.)

import { mulberry32 } from './world';
import type { Terrain, TreeSpecies } from './world';
import type { CropVariety, PlantState } from './sim';
import { seasonOfDay, FRUIT_SEASON } from './sim';
import { Farm } from './farm';
import type { GranaryKind } from './farm';
import { Industry, SMELT_RECIPES } from './industry';
import type { Furnace, MetalKind, MetalStockKind, OreKind, SmeltKind } from './industry';
import { Knowledge, makeTraits, skillLevel, DISCOVERIES, SKILL_IDS } from './knowledge';
import type { SkillId, Traits } from './knowledge';
import {
  canCrossWater, energyRateMul, harmRateMul, hasSpecial, healRateMul, hungerRateMul,
  learnRateMul, mealMul, observeDelta, rollBirthSpecial, siteWorkMul,
  SPECIAL_TRAIT_IDS, speedMul as traitSpeedMul,
  teachChanceBonus, teachGivesBonus, thirstRateMul,
} from './specialTraits';
import type { SpecialTraitId } from './specialTraits';
import { Names } from './names';
import { advanceCivicDeliberation } from './civic';

/** What people.ts needs from the world — a narrow interface
 * so the module never imports main.ts (which would be a
 * cycle). main.ts wires the real World/Sim in. */
export interface PeopleWorld {
  terrainAt(x: number, y: number): Terrain;
  plantAt(x: number, y: number): PlantState | null;
  harvestAt(x: number, y: number): { wood: number; food: number; fibre: number; kind?: string; variety?: CropVariety | null } | null;
  /** Plant a seed (farming/orchards) — the real Sim's sowAt.
   * Optional: stub worlds in tests do not have it. */
  sowAt?(x: number, y: number, kind: 'crop' | 'tree', opts?: { species?: TreeSpecies | null; variety?: CropVariety | null; cultivated?: boolean }): PlantState | null;
  /** Pick fruit from a tree — the real Sim's pickFruitAt. */
  pickFruitAt?(x: number, y: number): { food: number; species: string } | null;
  /** The deposit under a tile (sim view: null once mined
   * out) — the real Sim's simElementAt + depositRemainingAt.
   * Optional: stub worlds in tests do not have it. */
  depositAt?(x: number, y: number): { element: string; remaining: number } | null;
  /** Take ore from a deposit — the real Sim's extractAt.
   * Optional: stub worlds in tests do not have it. */
  mineAt?(x: number, y: number, amount: number): { element: string | null; extracted: number; remaining: number };
  /** Ground temperature 0..1 — the real world's
   * temperatureAt. Optional: stub worlds in tests do not
   * have it, and then 0.5 is assumed (warm enough to farm). */
  temperatureAt?(x: number, y: number): number;
  animalsNear?(x: number, y: number, radius: number): Array<{ id:number; species:string; x:number; y:number; alive:boolean; domesticated:boolean; ownerSite:number|null }>;
  huntAnimal?(id:number, x:number, y:number): { food:number; species:string } | null;
  captureAnimal?(id:number, x:number, y:number, site:number, homeX:number, homeY:number): boolean;
  slaughterAnimal?(id:number, x:number, y:number, site:number): { food:number; species:string } | null;
  /** A live danger near a tile (tornado, fire, lava, an
   * erupting volcano) — the real world's disaster query.
   * Optional: stub worlds in tests do not have it, and
   * then nobody ever flees. */
  dangerAt?(x: number, y: number): { kind: string; x: number; y: number } | null;
}

export type PersonState =
  | 'toTree'
  | 'chop'
  | 'toHome'
  | 'toBuild'
  | 'build'
  | 'idle'
  | 'walk'
  | 'guard'
  | 'toFood'
  | 'toAnimal'
  | 'huntAnimal'
  | 'captureAnimal'
  | 'butcherAnimal'
  | 'gather'
  | 'toWater'
  | 'drink'
  | 'eat'
  | 'toRest'
  | 'rest'
  | 'toFire'
  | 'warm'
  | 'toField'
  | 'sow'
  | 'toCrop'
  | 'toFruit'
  | 'pickFruit'
  | 'mill'
  | 'bake'
  | 'toOrchard'
  | 'plantTree'
  | 'toDeposit'
  | 'mine'
  | 'toRock'
  | 'gatherStone'
  | 'toFurnace'
  | 'smelt'
  | 'buildFurnace'
  | 'makeTool'
  /** Empty Island — a journey between settlements, on foot
   * ('travel' there, 'visit' while staying, 'travel' home),
   * by ship ('sail' rides a ship route), or building the
   * settlement's defences ('buildWall' a palisade tile,
   * 'buildCastle' the keep). */
  | 'travel'
  | 'visit'
  | 'sail'
  | 'buildWall'
  | 'buildCastle'
  | 'toProject'
  | 'buildProject';

/** A person's needs, 0–100. Hunger and thirst fall over
 * game time; energy falls while active and restores while
 * resting; warmth falls at night and rises by a fire or in a
 * hut; health falls when any need is at zero and recovers
 * when fed, watered and warm. */
export interface Needs {
  hunger: number;
  thirst: number;
  energy: number;
  warmth: number;
  health: number;
}

/** A tool a person carries: 'stone' is knapped flakes,
 * 'wood' is a wooden axe (shaped wood + a stone edge). Both
 * make chopping faster; the axe also cuts plants faster.
 * Metal axes (Milestone 6) are faster still — and they wear
 * out, unlike stone and wood. */
export type Tool = 'none' | 'stone' | 'wood' | 'copper' | 'bronze' | 'iron';

/** A pick for mining (Milestone 6): metal only — before
 * copper, ore is chipped out by hand, slowly. */
export type Pick = 'none' | 'copper' | 'bronze' | 'iron';

/** Races (Valdrin V2): humans live ~70–90 years; elves live
 * ~4x as long and favour woodcraft and knowledge, while
 * humans favour farming, cooking and metalcraft. */
export type Race = 'human' | 'elf';
export const RACE_LIFESPAN: Record<Race, number> = { human: 1, elf: 4 };
export const ELF_FRACTION = 0.25;

/** Belief (Valdrin V3 faith): null until the person
 * adopts one — faith spreads person to person, like
 * knowledge, and never comes from worldgen. */
export type FaithId = 'hearth' | 'grove' | 'sky' | 'deep' | null;
/** A realm decree (Valdrin V3 governance): the leader's
 * standing order for their settlements. */
export type DecreeKind = 'none' | 'harvest' | 'build' | 'war' | 'rest';
/** A paid trade (Valdrin V3 governance): the realm pays
 * wages per unit of work done in each. */
export type Trade = 'farming' | 'mining' | 'smithing' | 'wood';
export const TRADES: Trade[] = ['farming', 'mining', 'smithing', 'wood'];
/** What one settlement's people are governed by: the
 * realm's current decree and its wage table. */
export interface SiteGovernance {
  decree: DecreeKind;
  wages: Record<Trade, number>;
}
export const DEFAULT_WAGES: Record<Trade, number> = { farming: 3, mining: 1, smithing: 2, wood: 1 };

/** Empty Island — life goals. A goal is a long-term aim a
 * person picks for themselves from their own state (needs,
 * traits, knowledge, site) and that STEERS the brain: the
 * person chooses work and journeys that serve it, through
 * the same decide() everyone uses — there is no second
 * brain. A completed goal is recorded in the life record
 * and chronicled by main.ts (drainGoalEvents). The wants
 * layer (social.ts) feeds goals: a person whose wants
 * keep naming family, craft or travel will pick that goal. */
export type GoalKind = 'build-house' | 'learn-craft' | 'raise-family' | 'see-far-coast' | 'found-settlement' | 'master-trade';
export interface Goal { kind: GoalKind; detail: string; startedDay: number; }
export const GOAL_LABEL: Record<GoalKind, string> = {
  'build-house': 'Build a house',
  'learn-craft': 'Learn a craft',
  'raise-family': 'Raise a family',
  'see-far-coast': 'See the far coast',
  'found-settlement': 'Found a settlement',
  'master-trade': 'Master a trade',
};
/** A journey between settlements (Empty Island roads +
 * travel): on foot the person walks a real BFS path and
 * stays as a visitor; by sea they ride a ship route at
 * ship speed (1 tile per 30 game-minutes) and disembark
 * at the far end. Cargo is real grain/bread taken from
 * the home granary and stored at the destination. */
export interface Journey {
  destSite: number;
  homeSite: number;
  phase: 'out' | 'visit' | 'home' | 'sail-out' | 'sail-home';
  /** Ship route tiles when travelling by sea. */
  route: Array<{ x: number; y: number }>;
  /** Position along the route (float — the ship moves a
   * fraction of a tile per step). */
  routePos: number;
  cargoGrain: number;
  cargoBread: number;
  /** Steps left visiting before the return leg. */
  wait: number;
}
/** One ship route as main.ts computes it (valdrin.ts):
 * the site the ship sails from and the tiles it visits. */
export interface ShipRouteIn { homeSite: number; tiles: Array<{ x: number; y: number }>; }
/** A castle under construction or standing (Empty Island):
 * a stone keep at the settlement centre, built by
 * residents carrying stone and wood to it. Towers are the
 * four ring corners of the palisade, drawn by the renderer. */
export interface Castle {
  site: number;
  x: number;
  y: number;
  stone: number;
  wood: number;
  builtDay: number | null;
}
export interface InfrastructureProject {
  id:number; kind:'bridge'|'dock'|'ship'; site:number; x:number; y:number; dx:number; dy:number; len:number;
  phase:'proposed'|'collecting'|'building'|'completed'|'rejected'; createdDay:number; approvedDay:number; completedDay:number|null; deliberationDays:number; lastDeliberationDay:number; meetingIds:number[];
  woodRequired:number; stoneRequired:number; woodDelivered:number; stoneDelivered:number; workRequired:number; workDone:number;
  priority:number; votesFor:number; votesAgainst:number; discussedBy:string[]; workerIds:number[]; builderIds:number[]; reason:string;
}

/** Skill XP multipliers by race (Valdrin V2 trade
 * affinities): elves favour woodcraft and gathering,
 * humans favour farming, cooking and metalcraft.
 * Exported for tests; gainSkill applies them. */
export const SKILL_AFFINITY: Record<Race, Partial<Record<SkillId, number>>> = {
  elf: { woodworking: 1.5, gathering: 1.5 },
  human: { farming: 1.5, cooking: 1.5, toolmaking: 1.25, smithing: 1.25 },
};

/** Render scale by age (Breeding): babies start small
 * and grow smoothly — 0.36 at birth, 0.42 at age 2,
 * 0.62 at 16, 0.84 at 21, full size as an adult.
 * Exported so the probe and seed tests read the same
 * numbers the renderer uses. */
export function lifeScaleFor(ageDays: number): number {
  const ageYears = ageDays / 120;
  if (ageYears < 2) return 0.36 + 0.03 * ageYears;
  if (ageYears < 16) return 0.42 + 0.20 * ((ageYears - 2) / 14);
  if (ageYears < 21) return 0.62 + 0.22 * ((ageYears - 16) / 5);
  return 1;
}

/** One person's life, kept forever — the chronicle never
 * forgets a life, even after the person is gone. */
export interface LifeRecord {
  id: number;
  name: string;
  surname: string;
  race: Race;
  birthDay: number;
  birthSite: number;
  birthX: number;
  birthY: number;
  motherId: number | null;
  fatherId: number | null;
  partnerId: number | null;
  children: number[];
  jobs: Array<{ profession: string; day: number }>;
  discoveries: Array<{ id: string; name: string; day: number }>;
  deathDay: number | null;
  deathCause: string | null;
  /** How the dead were laid to rest (Valdrin V3 burial):
   * 'burn' (the pyre) or 'grove' (fed to the grove). */
  burial: 'burn' | 'grove' | null;
  /** Special traits (WorldBox traits): rare flags with
   * real effects, kept on the record so the chronicle
   * remembers who carried what. */
  special: SpecialTraitId[];
  /** Life goals completed (Empty Island): kind + day. */
  goals: Array<{ kind: string; day: number }>;
}

/** Military equipment is separate from working tools. Gear is
 * only issued when its materials and the maker's knowledge exist. */
export type Weapon = 'none' | 'stone-spear' | 'copper-spear' | 'bronze-spear' | 'iron-spear';
export type Armor = 'none' | 'bronze-mail' | 'iron-mail';

/** Ore carried from a deposit (Milestone 6). */
export interface OreCarried {
  copper: number;
  tin: number;
  iron: number;
  coal: number;
}

export interface Person {
  id: number;
  name: string;
  /** Family surname (Valdrin V2): a founder's surname is
   * their own first name; a child inherits the father's. */
  surname: string;
  /** Race (Valdrin V2): 'human' or 'elf'. */
  race: Race;
  /** Race alleles (Breeding): one race gene from each
   * parent. A founder carries two copies of their own
   * race; a mixed-race child carries one of each, and
   * can pass either on — so elf ancestry can skip a
   * generation and reappear in a grandchild. */
  raceAlleles: [Race, Race];
  /** Courtship (Breeding): the id of the partner this
   * person is courting, or null; courtshipDay is the day
   * it started. Set by Society through setCourtship. */
  courting: number | null;
  courtshipDay: number;
  /** Life goal (Empty Island): the long-term aim steering
   * this person's choices, or null; goalsDone lists the
   * ones completed (kind + day). A journey in progress
   * (roads + travel) or null; journeysDone counts
   * completed round trips. movedToNewSite is set when a
   * site-full move carries this person to a new site —
   * the 'found-settlement' goal completes on it. */
  goal: Goal | null;
  goalsDone: Array<{ kind: GoalKind; day: number }>;
  journey: Journey | null;
  journeysDone: number;
  movedToNewSite: boolean;
  /** Pregnancy (Breeding): the day the child is due and
   * the day it was conceived, or null. Set by Society
   * through setPregnancy; cleared when the child is born. */
  pregnant: { dueDay: number; conceivedDay: number } | null;
  ageDays: number;
  lifespanDays: number;
  sex: 'female' | 'male';
  motherId: number | null;
  fatherId: number | null;
  /** Tile the person is standing on (integer). */
  x: number;
  y: number;
  /** Tile they stepped from — kept for the step timer, but
   * the render position is rx/ry below (it glides). */
  prevX: number;
  prevY: number;
  /** Render position in tiles (float): glides toward the
   * logical tile at ~3 tiles/s of real time, so figures
   * move continuously instead of popping tile to tile. */
  rx: number;
  ry: number;
  /** Accumulated render distance, in tiles: drives the
   * continuous leg swing (one full swing per tile walked). */
  bob: number;
  /** Per-person step-speed multiplier (0.8–1.25): people
   * walk at visibly different paces instead of lockstep. */
  speed: number;
  facingX: number;
  facingY: number;
  homeX: number;
  homeY: number;
  /** This person's own doorstep: a random walkable tile
   * within 2 of home, so they do not all walk home to the
   * exact same centre tile and bunch into one cluster. */
  doorX: number;
  doorY: number;
  site: number;
  state: PersonState;
  /** Persistent rally/post; survival needs can interrupt it. */
  militaryPost: { x: number; y: number } | null;
  path: Array<{ x: number; y: number }>;
  pathI: number;
  /** Tree tile being chopped, or the walk destination. */
  target: { x: number; y: number; flip?: boolean; tent?: boolean; animalId?: number; captureAnimal?: boolean; butcherAnimal?: boolean } | null;
  chopLeft: number;
  gatherLeft: number;
  buildLeft: number;
  /** Steps left milling grain / baking bread. */
  millLeft: number;
  bakeLeft: number;
  /** Mining steps left for the current unit of ore, and
   * steps left gathering stone / building a furnace /
   * making a metal tool (Milestone 6). */
  mineLeft: number;
  makeLeft: number;
  /** What the furnace trip is for: smelting a load, or
   * making a tool at the furnace. */
  furnaceErrand: 'smelt' | 'tool' | null;
  carried: number;
  /** Carried food units (bush berries, wild grain) — eaten,
   * shared, or cooked by a fire. Separate from wood. */
  food: number;
  /** Carried harvest (Milestone 5): raw grain from a field
   * crop, flour milled from it, bread baked from flour. Grain
   * is stored in the site granary on arriving home; bread is
   * eaten like food, but restores far more hunger. */
  grain: number;
  flour: number;
  bread: number;
  /** Carried stone for building a furnace, and ore carried
   * home from a deposit (Milestone 6). */
  stone: number;
  ore: OreCarried;
  /** Grain seeds for planting, by variety — gathered with a
   * wild crop (2 seeds per harvest). */
  seeds: { wheat: number; barley: number };
  /** A fruit seed to plant as an orchard tree (species + count). */
  fruitSeed: { species: string; n: number } | null;
  wait: number;
  tunic: string;
  /** Game-minutes until this person's next step (staggered
   * per person, so they do not all move in lockstep). */
  timer: number;
  /** Needs, traits, skills and knowledge (Milestones 2–3). */
  needs: Needs;
  /** Emotional carry-over supplied by the daily social simulation. */
  stress?: number;
  attitude?: 'content'|'curious'|'afraid'|'stressed'|'lonely'|'hopeful'|'angry'|'sad';
  /** The person's driving want (strongest want + reason,
   * from the same daily mind model): decide() steers on
   * it — fear flees, loneliness seeks company, stress
   * rests, curiosity explores. Needs stay authoritative
   * for survival; wants steer what happens next. */
  want?: { name: string; urgency: number; reason: string };
  traits: Traits;
  /** Cumulative learning experience toward permanent cognitive growth. */
  learningXp: number;
  /** Special traits (WorldBox traits): rare flags with
   * real effects — learning, needs, speed, water, and
   * settlement leadership. Follow the person, not the
   * site; set by birth, or given/removed by the player. */
  special: SpecialTraitId[];
  skills: Record<SkillId, number>;
  knowledge: Knowledge;
  tool: Tool;
  weapon: Weapon;
  armor: Armor;
  /** The pick carried for mining (Milestone 6): metal only. */
  pick: Pick;
  /** Durability left on a metal axe / pick (0 for stone,
   * wood and bare hands, which do not wear). */
  toolWear: number;
  pickWear: number;
  /** Observation progress toward the discovery this person
   * is currently watching (rock, wood in hand, ...). */
  observeProg: number;
  /** Cooked meals eaten (cooking is learned by doing). */
  cookedMeals: number;
  /** Natural experiment attempts (probe: traits affect this). */
  experimentsAttempted: number;
  /** Successful lessons taught to others. */
  teaches: number;
  /** Coin carried (Valdrin V3): minted from metal, paid
   * as wages, taken as tax. */
  coin: number;
  /** Belief (Valdrin V3): null until the person adopts one
   * — faith spreads person to person like knowledge. */
  faith: FaithId;
  /** Day until which the person is jailed (Valdrin V3
   * justice): a jailed person still eats and rests, but
   * does no work and goes nowhere. 0 = free. */
  jailedUntil: number;
  /** Work done since the last wage payment, by trade
   * (Valdrin V3): the realm pays wages on this, then the
   * count resets. */
  workDone: Record<Trade, number>;
  /** Death cause forced by the kingdom layer (Valdrin V3
   * justice / plague): die() uses this instead of the
   * need that failed. */
  pendingDeathCause: string | null;
}

/** A campfire at a site: built from 5 wood by someone who
 * knows fire, it burns fuel (1 per game-hour while lit),
 * gives light at night, warms people near it, and cooks
 * food eaten beside it. */
export interface Fire {
  id: number;
  x: number;
  y: number;
  site: number;
  fuel: number;
  lit: boolean;
  /** The day the fire was built (the arc's first-fire beat). */
  day: number;
}

/** Bones left where a person died of hunger, thirst or cold. */
export interface Bones {
  x: number;
  y: number;
  name: string;
  day: number;
}

export interface Hut { id: number; x: number; y: number; site: number; flip: boolean; sturdy?: boolean; }
export interface Tent { id: number; x: number; y: number; site: number; flip: boolean; }

/** Short first names, picked by hash — the video's people are
 * named individuals, not "Settler 3". */
const FIRST_NAMES = [
  'Bram', 'Eda', 'Tomas', 'Mira', 'Haldor', 'Sella', 'Oskar', 'Nia',
  'Fen', 'Greta', 'Aldous', 'Wren', 'Joren', 'Lysa', 'Caspian', 'Maren',
  'Tobias', 'Elin', 'Rurik', 'Sable', 'Emric', 'Tilda', 'Boden', 'Anya',
  'Kester', 'Liora', 'Dain', 'Petra',
];

/** Single-colour tunics, like the video's people: one flat
 * colour per person, readable at ~10px. */
const TUNICS = ['#b8442e', '#2e5fb8', '#3f7d2c', '#c79a2e', '#7a4a21', '#6b3fa0', '#c96a1e', '#2e8a8a'];

export const PEOPLE_START = 12;
export const PEOPLE_MAX = 120;
export const HUTS_PER_SITE = 4;
export const HUT_WOOD = 20;
export const HUT_STONE = 8;
export const TENT_WOOD = 8;
export const TENTS_PER_SITE = 4;
export const HOUSE_BUILD_MINUTES = 2880;
export const TENT_BUILD_MINUTES = 720;
export const HOME_RADIUS = 12;
export const MAX_CARRY = 20;
/** Game-minutes per step (one tile) at speed 1. */
export const STEP_MINUTES = 1;
const BUILD_STEPS = HOUSE_BUILD_MINUTES;
const TENT_BUILD_STEPS = TENT_BUILD_MINUTES;
const TRAIL_GAIN = 0.05;
const TRAIL_SHOW = 0.3;
const TRAIL_DECAY = 0.95;
// — Empty Island: walls, castles, roads, journeys. —
// A palisade ring stands this many tiles (Chebyshev) from
// the settlement centre; a wall tile costs 1 wood. A castle
// keep costs this much stone and wood, delivered by
// residents. A trail becomes a maintained road at this wear
// and never fades below the floor. A visit lasts this many
// steps (one game-minute each) before the traveller heads home.
const WALL_RADIUS = 6;
const CASTLE_STONE = 10;
const CASTLE_WOOD = 10;
const ROAD_WEAR = 0.8;
const ROAD_FLOOR = 0.5;
const JOURNEY_VISIT_STEPS = 360;
// Journey legs run between settlements, up to ~200
// tiles apart: the BFS explores a diamond of ~2d^2
// nodes, so a 200-tile leg needs ~80,000 nodes —
// far above the 20,000 routine-path cap. Journeys
// are rare (a few starts per game-day), so the
// one-off cost is fine.
const JOURNEY_MAX_NODES = 150000;
const WALL_MIN_HUTS = 3;
const WALL_MIN_POP = 6;
const CASTLE_MIN_POP = 12;
const CASTLE_MIN_GRAIN = 20;

// — Needs: rates per game-hour. Hunger empties in ~33h, thirst
// in ~25h, energy in ~33h of activity; a night chills an
// unprotected person most of the way to freezing. —
const HUNGER_PER_HOUR = 3;
const THIRST_PER_HOUR = 4;
const ENERGY_PER_HOUR = 3;
const REST_ENERGY_PER_HOUR = 15;
const WARMTH_NIGHT_PER_HOUR = 8;
const WARMTH_SNOW_NIGHT_PER_HOUR = 14;
const WARMTH_DAY_PER_HOUR = 4;
const FIRE_WARM_PER_HOUR = 45;
const HUT_WARM_PER_HOUR = 20;
const OPEN_REST_WARM_PER_HOUR = 5;
const HEALTH_STARVE_PER_HOUR = 3;
const HEALTH_FREEZE_PER_HOUR = 2;
const HEALTH_HEAL_PER_HOUR = 2;
// A meal restores this much hunger raw; cooked (by a fire)
// restores twice as much, plus a cooking-skill bonus. Bread
// — baked from flour at a fire — restores the most of all,
// and needs no fire to eat: it is already cooked.
const MEAL_HUNGER = 30;
const BREAD_HUNGER = 75;
const DRINK_THIRST = 70;
// How far a hungry person walks for food, and a thirsty one
// for water.
const FOOD_RADIUS = 20;
const WATER_RADIUS = 24;
// A campfire costs this much wood, starts with this much
// fuel, burns 1/hour, and holds at most this much.
const FIRE_WOOD = 5;
const FIRE_FUEL_START = 20;
const FIRE_FUEL_MAX = 30;
const FIRE_REFUEL_WOOD = 2;
const FIRE_REFUEL_FUEL = 10;
const FIRE_RELIGHT_WOOD = 2;
// — Farming (Milestone 5). —
// A field is this many tiles (tried 5x3, then smaller);
// seeds to attempt the farming experiment; grain milled per
// mill session (1 grain = 1 flour); steps to mill / bake.
const FIELD_SIZES: Array<[number, number]> = [[5, 3], [4, 3], [3, 3], [3, 2]];
const FARM_SEEDS = 3;
const MILL_GRAIN = 2;
const MILL_STEPS = 3;
const BAKE_STEPS = 2;
// Seeds gathered per crop harvest (wild or field).
const SEEDS_PER_HARVEST = 2;
// A fruit tree gives this many seeds when picked (one seed
// per picking, so an orchard grows tree by tree).
const FRUIT_SEEDS_PER_PICK = 1;
// Days before a picked fruit tree fruits again (the sim
// enforces it too — this is the brain's copy for planning).
const FRUIT_REGROW_DAYS = 25;
// Chops to fell a tree by tool: bare hands 3, stone flakes 2,
// wooden axe 1. Metal axes also fell in one chop — their
// advantage is speed (CHOP_SPEED), not fewer swings.
const CHOPS_BY_TOOL: Record<Tool, number> = { none: 3, stone: 2, wood: 1, copper: 1, bronze: 1, iron: 1 };
// Steps to gather a bush/crop by tool (the axe cuts faster).
const GATHER_STEPS_BY_TOOL: Record<Tool, number> = { none: 2, stone: 2, wood: 1, copper: 1, bronze: 1, iron: 1 };
// — Industry (Milestone 6). —
// How fast a person walks while chopping: a metal axe bites
// and clears a tree faster, so the whole job takes fewer
// game-minutes. Bare hands are the baseline.
export const CHOP_SPEED: Record<Tool, number> = { none: 1, stone: 1.5, wood: 2, copper: 3, bronze: 4, iron: 6 };
// Metal tools wear out with use: every chop or mine costs
// one point of durability. Stone and wood tools do not wear
// — they are crude, but they last.
export const TOOL_DURABILITY: Record<'copper' | 'bronze' | 'iron', number> = { copper: 40, bronze: 80, iron: 150 };
export const PICK_DURABILITY: Record<'copper' | 'bronze' | 'iron', number> = { copper: 30, bronze: 60, iron: 120 };
// Mining steps per unit of ore with each pick: bare hands
// are slow, a metal pick is quick.
export const MINE_STEPS_BY_PICK: Record<Pick, number> = { none: 4, copper: 3, bronze: 2, iron: 1 };
// Metal tier rank, for comparing tools and picks.
export const TOOL_TIER: Record<Tool | Pick, number> = { none: 0, stone: 1, wood: 2, copper: 3, bronze: 4, iron: 5 };
// A metal tool (axe or pick) is made one ingot at a time.
export const TOOL_INGOT_COST = 1;
// A furnace takes 5 stone and 5 wood.
export const FURNACE_STONE = 5;
export const FURNACE_WOOD = 5;
// Mining: how much ore a person hauls home in one trip, and
// how far from home they will walk to a deposit. Gathering
// stone: 2 stone per gather, cap 10.
export const ORE_CAP = 10;
export const MINE_RADIUS = 24;
export const STONE_CAP = 10;
export const STONE_STEPS = 2;
export const STONE_PER_GATHER = 2;
export const ROCK_RADIUS = 20;

const key = (x: number, y: number): string => `${x},${y}`;

/** A set of tiles as Map<x, Set<y>> — O(1) lookups with no
 * string allocation and exact for any integer tile. The BFS
 * used to pay key()'s `${x},${y}` string 3x per neighbour
 * (seen + prev + walkable's barrier check) plus a linear
 * .some() scan over every hut/fire/furnace — that was the
 * 24x hotspot (findPath 42% of CPU). */
type TileSet = Map<number, Set<number>>;
const tileSetHas = (s: TileSet, x: number, y: number): boolean => s.get(x)?.has(y) ?? false;
const tileSetAdd = (s: TileSet, x: number, y: number): void => {
  let c = s.get(x);
  if (!c) { c = new Set(); s.set(x, c); }
  c.add(y);
};
const tileSetDelete = (s: TileSet, x: number, y: number): void => {
  const c = s.get(x);
  if (!c) return;
  c.delete(y);
  if (c.size === 0) s.delete(x);
};

/** One expanding BFS frontier, shared across the approach
 * attempts of a single decision (see newSharedBfs). */
interface SharedBfs {
  from: { x: number; y: number };
  walker: Person | null;
  /** Neighbour order, fixed by the first attempt's shuffle. */
  dirs: Array<{ x: number; y: number }> | null;
  queue: Array<{ x: number; y: number }>;
  head: number;
  seen: TileSet;
  prev: Map<number, Map<number, { x: number; y: number }>>;
  /** True when the frontier drained or hit its node budget. */
  done: boolean;
}

export class People {
  readonly seed: number;
  private w: PeopleWorld;
  private rng: () => number;
  enabled: boolean;
  /** Step-rate multiplier (probe only; normal play is 1). */
  speedMul = 1;
  /** Bumps whenever a hut appears or a trail first shows —
   * the far view repaints on it (it otherwise only repaints
   * when the camera moves). */
  version = 0;
  people: Person[] = [];
  huts: Hut[] = [];
  tents: Tent[] = [];
  fires: Fire[] = [];
  bones: Bones[] = [];
  /** Life records (Valdrin V2): one per person, kept
   * forever — the chronicle never forgets a life, even
   * after the person dies or leaves the live sim. */
  private lives = new Map<number, LifeRecord>();

  /** One person's life record, or null if unknown. */
  lifeRecord(id: number): LifeRecord | null {
    const rec = this.lives.get(id);
    return rec ? { ...rec, children: [...rec.children], jobs: rec.jobs.map((j) => ({ ...j })), discoveries: rec.discoveries.map((d) => ({ ...d })) } : null;
  }

  /** Every life record the game remembers, oldest first. */
  lifeRecords(): LifeRecord[] {
    return [...this.lives.values()].sort((a, b) => a.id - b.id).map((r) => this.lifeRecord(r.id)!);
  }

  /** Serialise life records for a save (Valdrin V2). */
  serializeLives(): LifeRecord[] {
    return this.lifeRecords();
  }

  /** Restore life records from a save; records for people
   * who are not in the live sim stay as remembered history. */
  restoreLives(records: LifeRecord[]): void {
    this.lives = new Map(records.map((r) => [r.id, {
      ...r,
      children: [...(r.children ?? [])],
      jobs: (r.jobs ?? []).map((j) => ({ ...j })),
      discoveries: (r.discoveries ?? []).map((d) => ({ ...d })),
      burial: r.burial ?? null,
      goals: (r.goals ?? []).map((g) => ({ ...g })),
    }]));
  }
  /** Place-names (src/names.ts): people create names by
   * settling and travelling, and spread them by gossip.
   * Set by main.ts after construction — null in stub-world
   * tests that do not wire it, where no naming happens. */
  private names: Names | null = null;

  /** Wire the place-name registry in (main.ts, after the
   * Names for this seed exists). */
  setNames(n: Names): void {
    this.names = n;
  }

  /** The settlement food system: fields, granaries, orchards. */
  farm = new Farm();
  /** The settlement metal system: furnaces and stored ore,
   * ingots and charcoal (Milestone 6). */
  industry = new Industry();
  /** Game-hours accumulated toward the next furnace tick. */
  private furnaceClock = 0;
  /** Tile key -> wear 0..1. */
  private trails = new Map<string, number>();
  /** Ground scars: a building wears the grass under it to
   * dirt as it stands, and the scar heals over five days
   * once the building is gone (Valdrin V1). Tile key ->
   * the day it was worn in and the day it was abandoned
   * (null while the building stands). */
  private scars = new Map<string, { builtDay: number; goneDay: number | null }>();
  private claimed = new Map<string, number>();
  private sites: Array<{ x: number; y: number; foundedDay: number }> = [];
  private nextPerson = 0;
  private nextHut = 0;
  private nextTent = 0;
  private nextFire = 0;
  private lastDay = 1;
  /** Game-minutes accumulated toward the next fire-fuel burn. */
  private fireClock = 0;
  /** Minutes of day the last update saw (for night chill). */
  private minutesOfDay = 12 * 60;
  /** Governance (Valdrin V3): the decree and wages each
   * settlement lives under, set by the kingdom layer
   * (main.ts) once a day. The brain reads it; it never
   * orders anyone directly. */
  private governance = new Map<number, SiteGovernance>();
  /** Dialects by settlement (Specieon): set by main.ts
   * from Society each day. A site with no entry speaks
   * the common tongue; a site with its own dialect
   * teaches and gossips less freely with outsiders. */
  private dialects = new Map<number, string>();
  /** Journey arrivals since the last drain (Specieon):
   * a traveller reaching a new settlement is contact
   * between two settlements — main.ts drains these into
   * Society.noteContact. */
  private journeyArrivals: Array<{ fromSite: number; toSite: number; day: number }> = [];
  /** Empty Island — palisade walls, per site: the set of
   * built wall tiles (keys "x,y"). barrierTiles is the
   * union of wall tiles and castle keeps — walkable()
   * blocks them, so pathfinding routes through the gates
   * (ring tiles deliberately left unbuilt). Castles are
   * the top settlement tier: a stone keep + towers. Roads
   * are trail tiles that reached ROAD_WEAR and are now
   * maintained — they never fade. goalEvents drains to
   * main.ts so a completed goal is chronicled. shipRoutes
   * is set by main.ts (valdrin.ts) so journeys can sail. */
  private walls = new Map<number, Set<string>>();
  private barrierTiles: TileSet = new Map();
  /** O(1) obstacle tiles for walkable() — maintained
   * incrementally at the (few) places huts/fires/furnaces
   * are added or removed, so the BFS never scans the lists. */
  private hutTiles: TileSet = new Map();
  private tentTiles: TileSet = new Map();
  private fireTiles: TileSet = new Map();
  private furnaceTiles: TileSet = new Map();
  private castles: Castle[] = [];
  private projects: InfrastructureProject[] = [];
  private nextProject = 1;
  private constructionEvents: Array<{project:InfrastructureProject;event:'approved'|'completed'}> = [];
  private roads = new Set<string>();
  private goalEvents: Array<{ id: number; name: string; kind: GoalKind; day: number }> = [];
  private shipRoutes: ShipRouteIn[] = [];

  /** Set the day's governance for every settlement
   * (Valdrin V3): called by main.ts after the kingdom
   * layer updates. */
  setGovernance(map: Map<number, SiteGovernance>): void {
    this.governance = map;
  }

  /** The governance of one settlement, if it has any. */
  governanceAt(site: number): SiteGovernance | null {
    return this.governance.get(site) ?? null;
  }

  /** Set the day's dialects for every settlement
   * (Specieon): called by main.ts after the society
   * layer updates. */
  setDialects(map: Map<number, string>): void {
    this.dialects = map;
  }

  /** The dialect of one settlement, if it has drifted
   * into its own. */
  dialectAt(site: number): string | null {
    return this.dialects.get(site) ?? null;
  }

  /** Journey arrivals since the last drain (Specieon):
   * returns them and clears the list. */
  drainJourneyArrivals(): Array<{ fromSite: number; toSite: number; day: number }> {
    const out = this.journeyArrivals;
    this.journeyArrivals = [];
    return out;
  }

  constructor(seed: number, world: PeopleWorld, startX: number, startY: number, enabled: boolean, teenageFounders = false) {
    this.seed = seed;
    this.w = world;
    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.enabled = enabled;
    // Spread the first people over several sites near wood +
    // water, 30-80 tiles out from the start — different areas,
    // not one clump.
    const siteCount = 4;
    for (let i = 0; i < siteCount; i++) {
      const site = this.findSite(startX, startY, 30, 80);
      if (!site) break;
      this.sites.push({ ...site, foundedDay: 1 });
    }
    if (this.sites.length === 0) {
      // No good site anywhere nearby (an ocean start): fall
      // back to the start itself and let them work outward.
      this.sites.push({ x: Math.round(startX), y: Math.round(startY), foundedDay: 1 });
    }
    for (let i = 0; i < PEOPLE_START; i++) {
      const siteIdx = i % this.sites.length;
      const site = this.sites[siteIdx];
      // Founding groups begin as separate same-sex bands. Two
      // female groups and two male groups are placed at distinct
      // resource-rich sites; people meet other groups through travel.
      const sex: 'female' | 'male' = siteIdx < Math.ceil(this.sites.length / 2) ? 'female' : 'male';
      this.spawnPerson(site, siteIdx, teenageFounders ? sex : undefined);
    }
  }

  // — Spawning —

  private spawnPerson(site: { x: number; y: number }, siteIdx: number, sexOverride?: 'female' | 'male'): Person | null {
    // Stand on a walkable tile near the site centre.
    const spot = this.nearWalkable(site.x, site.y, 3) ?? { x: site.x, y: site.y };
    const id = this.nextPerson++;
    const door = this.doorstepFor(site.x, site.y);
    const name = FIRST_NAMES[Math.floor(mulberry32(this.seed ^ (id * 2654435761))() * FIRST_NAMES.length) % FIRST_NAMES.length];
    // Race (Valdrin V2): ~1 in 4 founders is an elf; elves
    // live ~4x as long as humans (lifespan is in days, 120
    // days to a year). A founder's surname is their own name.
    const race: Race = mulberry32(this.seed ^ (id * 97531 + 53))() < ELF_FRACTION ? 'elf' : 'human';
    const p: Person = {
      id,
      name,
      surname: name,
      race,
      raceAlleles: [race, race],
      courting: null,
      courtshipDay: 0,
      pregnant: null,
      // The first generation enters the world as teenagers (13–17),
      // not established adults. They must mature before courtship,
      // family formation or parenthood can begin.
      ageDays: sexOverride
        ? (13 + Math.floor(mulberry32(this.seed ^ (id * 7919 + 11))() * 5)) * 120
        : (18 + Math.floor(mulberry32(this.seed ^ (id * 7919 + 11))() * 24)) * 120,
      lifespanDays: (70 + Math.floor(mulberry32(this.seed ^ (id * 104729 + 19))() * 21)) * 120 * RACE_LIFESPAN[race],
      sex: sexOverride ?? (mulberry32(this.seed ^ (id * 65537 + 31))() < 0.5 ? 'female' : 'male'),
      motherId: null,
      fatherId: null,
      x: spot.x,
      y: spot.y,
      prevX: spot.x,
      prevY: spot.y,
      rx: spot.x,
      ry: spot.y,
      bob: this.rng() * 2,
      speed: 0.8 + this.rng() * 0.45,
      facingX: 1,
      facingY: 0,
      homeX: site.x,
      homeY: site.y,
      doorX: door.x,
      doorY: door.y,
      site: siteIdx,
      state: sexOverride ? 'idle' : 'toTree',
      militaryPost: null,
      path: [],
      pathI: 0,
      target: null,
      chopLeft: 0,
      gatherLeft: 0,
      buildLeft: 0,
      millLeft: 0,
      bakeLeft: 0,
      mineLeft: 0,
      makeLeft: 0,
      furnaceErrand: null,
      carried: 0,
      food: 0,
      grain: 0,
      flour: 0,
      bread: 0,
      stone: 0,
      ore: { copper: 0, tin: 0, iron: 0, coal: 0 },
      seeds: { wheat: 0, barley: 0 },
      fruitSeed: null,
      wait: 0,
      tunic: TUNICS[id % TUNICS.length],
      timer: (id % 5) * (STEP_MINUTES / 5),
      // Needs start fed, watered, rested and warm — people
      // arrive as settlers, not as the starving.
      needs: { hunger: 70, thirst: 70, energy: 90, warmth: 80, health: 100 },
      traits: makeTraits(mulberry32(this.seed ^ (id * 40503 + 7))),
      learningXp: 0,
      special: [],
      skills: { gathering: 0, woodworking: 0, toolmaking: 0, cooking: 0, farming: 0, mining: 0, smelting: 0, smithing: 0 },
      knowledge: new Knowledge(),
      tool: 'none',
      weapon: 'none',
      armor: 'none',
      pick: 'none',
      toolWear: 0,
      pickWear: 0,
      observeProg: 0,
      cookedMeals: 0,
      experimentsAttempted: 0,
      teaches: 0,
      coin: 0,
      faith: null,
      jailedUntil: 0,
      workDone: { farming: 0, mining: 0, smithing: 0, wood: 0 },
      pendingDeathCause: null,
      goal: null,
      goalsDone: [],
      journey: null,
      journeysDone: 0,
      movedToNewSite: false,
    };
    this.people.push(p);
    // The life record opens at birth and is kept forever.
    this.lives.set(id, {
      id,
      name: p.name,
      surname: p.surname,
      race: p.race,
      birthDay: 1,
      birthSite: siteIdx,
      birthX: spot.x,
      birthY: spot.y,
      motherId: null,
      fatherId: null,
      partnerId: null,
      children: [],
      jobs: [],
      discoveries: [],
      deathDay: null,
      deathCause: null,
      burial: null,
      special: [],
      goals: [],
    });
    return p;
  }

  /** Add a child to an existing household. Family pairing and birth timing are
   * decided by Society; this method creates the real, inspectable world person. */
  birthChild(motherId: number, fatherId: number, day: number): Person | null {
    if (this.people.length >= PEOPLE_MAX) return null;
    const mother = this.people.find(p => p.id === motherId);
    const father = this.people.find(p => p.id === fatherId);
    if (!mother || !father || mother.site !== father.site || mother.sex !== 'female' || father.sex !== 'male') return null;
    const child = this.spawnPerson({ x: mother.homeX, y: mother.homeY }, mother.site);
    if (!child) return null;
    child.ageDays = 0;
    // Race (Breeding): a real genetic roll from BOTH
    // parents. Each parent passes one of their two race
    // alleles; the child carries both. Same-race alleles
    // give that race; mixed alleles give a deterministic
    // 50/50 roll for which one shows — so a mixed-race
    // child of a human and an elf can be either, and can
    // pass elf ancestry on to their own children. A small
    // mutation (3%) flips one allele, so a surprise race
    // can appear rarely. Deterministic per seed + child id.
    const pickAllele = (parent: Person, salt: number): Race => {
      const alleles = parent.raceAlleles;
      return mulberry32(this.seed ^ (child.id * 97531 + salt))() < 0.5 ? alleles[0] : alleles[1];
    };
    let alleleA = pickAllele(mother, 53);
    let alleleB = pickAllele(father, 541);
    if (mulberry32(this.seed ^ (child.id * 104729 + 77))() < 0.03) {
      if (mulberry32(this.seed ^ (child.id * 7919 + 101))() < 0.5) alleleA = alleleA === 'elf' ? 'human' : 'elf';
      else alleleB = alleleB === 'elf' ? 'human' : 'elf';
    }
    child.raceAlleles = [alleleA, alleleB];
    child.race = alleleA === alleleB ? alleleA
      : (mulberry32(this.seed ^ (child.id * 97531 + 1049))() < 0.5 ? mother.race : father.race);
    // The birth ends the mother's pregnancy.
    mother.pregnant = null;
    // Lifespan: average the parents' human-equivalent
    // lifespans, mutate, then scale to the child's race and
    // clamp to that race's band (humans 60–100 years, elves
    // 240–400 years).
    const humanEquiv = (p: Person) => p.lifespanDays / RACE_LIFESPAN[p.race];
    const lifespanMutation = (mulberry32(this.seed ^ (child.id * 104729 + 19))() - 0.5) * 10 * 120;
    const baseDays = (humanEquiv(mother) + humanEquiv(father)) / 2 + lifespanMutation;
    const band = child.race === 'elf' ? [240 * 120, 400 * 120] : [60 * 120, 100 * 120];
    child.lifespanDays = Math.max(band[0], Math.min(band[1], Math.round(baseDays * RACE_LIFESPAN[child.race])));
    // Surname: a child inherits the father's surname.
    child.surname = father.surname;
    child.sex = mulberry32(this.seed ^ (child.id * 65537 + 31))() < 0.5 ? 'female' : 'male';
    const traitKeys: Array<keyof Traits> = ['curiosity','intelligence','creativity','memory','strength','sociability','cooperation','caution','ambition'];
    const inheritedTraits = { ...child.traits };
    for (let i = 0; i < traitKeys.length; i++) {
      const trait = traitKeys[i];
      const mutation = (mulberry32(this.seed ^ (child.id * 8191 + i * 131))() - 0.5) * 14;
      inheritedTraits[trait] = Math.max(0, Math.min(100, Math.round((mother.traits[trait] + father.traits[trait]) / 2 + mutation)));
    }
    child.traits = inheritedTraits;
    child.learningXp = 0;
    // Special traits (WorldBox traits): a rare birth gift
    // — about 1 birth in 9 carries one, miracle-born the
    // commonest. Deterministic per seed + child id, through
    // this one hook (the single birth path for the game).
    const birthRng = mulberry32(this.seed ^ (child.id * 32452843 + 199));
    child.special = rollBirthSpecial(birthRng);
    const inheritanceRng = mulberry32(this.seed ^ (child.id * 32452843 + 97));
    child.knowledge.inheritFrom([mother.knowledge, father.knowledge], child.traits.memory, inheritanceRng);
    child.motherId = motherId;
    child.fatherId = fatherId;
    // The life record opens at the real birth: correct the
    // day/place spawnPerson stamped, link both parents, and
    // record the child on each parent's record.
    const rec = this.lives.get(child.id);
    if (rec) {
      rec.birthDay = day;
      rec.birthSite = mother.site;
      // Born beside the mother (child.x is set to this below).
      rec.birthX = mother.x + (child.id % 2 ? 1 : -1);
      rec.birthY = mother.y;
      rec.motherId = motherId;
      rec.fatherId = fatherId;
      rec.surname = child.surname;
      rec.race = child.race;
      rec.special = [...child.special];
    }
    const mRec = this.lives.get(motherId);
    if (mRec) {
      mRec.partnerId = fatherId;
      if (!mRec.children.includes(child.id)) mRec.children.push(child.id);
    }
    const fRec = this.lives.get(fatherId);
    if (fRec) {
      fRec.partnerId = motherId;
      if (!fRec.children.includes(child.id)) fRec.children.push(child.id);
    }
    child.x = mother.x + (child.id % 2 ? 1 : -1);
    child.y = mother.y;
    child.prevX = child.x; child.prevY = child.y; child.rx = child.x; child.ry = child.y;
    child.homeX = mother.homeX; child.homeY = mother.homeY;
    child.site = mother.site;
    child.state = 'idle'; child.path = []; child.pathI = 0; child.target = null;
    child.needs = { hunger: 80, thirst: 80, energy: 90, warmth: 85, health: 100 };
    child.tool = 'none'; child.pick = 'none'; child.carried = 0; child.food = 0;
    return child;
  }

  /** A person's own doorstep: a random walkable tile within
   * 2 of home, re-rolled whenever home moves. */
  private doorstepFor(hx: number, hy: number): { x: number; y: number } {
    const cands: Array<{ x: number; y: number }> = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (this.walkable(hx + dx, hy + dy)) cands.push({ x: hx + dx, y: hy + dy });
      }
    }
    if (cands.length === 0) return { x: hx, y: hy };
    return cands[Math.floor(this.rng() * cands.length)];
  }

  /** A camp site: walkable ground, trees within 6 tiles and
   * water within 12 — people settle where they can chop and
   * drink. Food (bushes, wild grain) within 12 is preferred
   * but not required: a site without it still settles, and
   * the hungry walk farther. Deterministic from the seed. */
  private findSite(cx: number, cy: number, minR: number, maxR: number): { x: number; y: number } | null {
    let fallback: { x: number; y: number } | null = null;
    // 48 tries: late in the game the >=30-from-every-site
    // rule excludes most of the annulus, and a failed search
    // strands the tribe at a full site.
    for (let tries = 0; tries < 48; tries++) {
      const angle = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = Math.round(cx + Math.cos(angle) * dist);
      const y = Math.round(cy + Math.sin(angle) * dist);
      if (!this.walkable(x, y)) continue;
      if (this.sites.some((s) => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) < 30)) continue;
      // Trees nearby (a 7x7 box is enough to know a forest
      // edge when you see one).
      let trees = 0;
      for (let dy = -3; dy <= 3 && trees < 3; dy++) {
        for (let dx = -3; dx <= 3 && trees < 3; dx++) {
          const pl = this.w.plantAt(x + dx, y + dy);
          if (pl && pl.kind === 'tree' && pl.stage !== 'seed' && pl.stage !== 'dead') trees++;
        }
      }
      if (trees < 3) continue;
      // Water within 12 (stride 2 — a lake or river is wide).
      let water = false;
      for (let dy = -12; dy <= 12 && !water; dy += 2) {
        for (let dx = -12; dx <= 12 && !water; dx += 2) {
          const t = this.w.terrainAt(x + dx, y + dy);
          if (t === 'water' || t === 'shallow') water = true;
        }
      }
      if (!water) continue;
      if (!fallback) fallback = { x, y };
      // Food within 12 (stride 2): berries or wild grain.
      if (this.findFoodNear(x, y, 12)) return { x, y };
    }
    return fallback;
  }

  /** Nearest edible plant (berry bush or wild-grain crop,
   * growing or mature) within r tiles of (x, y), or null.
   * Ring scan, nearest first. */
  findFoodNear(x: number, y: number, r: number): { x: number; y: number } | null {
    for (let rad = 1; rad <= r; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const pl = this.w.plantAt(x + dx, y + dy);
          if (!pl || (pl.kind !== 'bush' && pl.kind !== 'crop')) continue;
          if (pl.stage === 'seed' || pl.stage === 'dead') continue;
          return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  private nearWalkable(x: number, y: number, r: number): { x: number; y: number } | null {
    for (let rad = 0; rad <= r; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          if (this.walkable(x + dx, y + dy)) return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  // — Walkability + BFS (Hollowvale's findPath shape) —

  walkable(x: number, y: number): boolean {
    const t = this.w.terrainAt(x, y);
    if (t === 'water' || t === 'shallow') return this.projects.some(q=>q.phase==='completed'&&q.kind==='bridge'&&q.x===x&&q.y===y);
    if (t === 'tree') return false;
    if (tileSetHas(this.hutTiles, x, y)) return false;
    if (tileSetHas(this.tentTiles, x, y)) return false;
    if (tileSetHas(this.fireTiles, x, y)) return false;
    if (tileSetHas(this.furnaceTiles, x, y)) return false;
    // Palisade walls and castle keeps are real barriers:
    // pathfinding routes around them and through the gates
    // (ring tiles left unbuilt). A person standing ON a tile
    // that just became a wall is still allowed to leave it —
    // callers that path FROM a barrier tile pass through.
    if (tileSetHas(this.barrierTiles, x, y)) return false;
    if (this.projects.some(q=>q.phase==='completed'&&q.kind==='bridge'&&q.x===x&&q.y===y)) return true;
    return true;
  }

  /** Walkability for one walker: a boat bearer crosses
   * water and shallows other people cannot — the path
   * itself is what changes, not the world. Land rules
   * (huts, fires, furnaces, walls) still apply. */
  private walkableFor(walker: Person | null, x: number, y: number): boolean {
    if (walker && canCrossWater(walker.special)) {
      const t = this.w.terrainAt(x, y);
      if (t === 'water' || t === 'shallow') return true;
    }
    return this.walkable(x, y);
  }

  /** The four neighbour directions in a fresh shuffled
   * order (3 rng() calls). A fixed order made every person
   * take the identical route and walk in a line; BFS still
   * finds a shortest path — only which shortest path
   * varies. */
  private shuffledDirs(): Array<{ x: number; y: number }> {
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    return dirs;
  }

  private findPath(from: { x: number; y: number }, to: { x: number; y: number }, maxNodes = 20000, walker: Person | null = null): Array<{ x: number; y: number }> | null {
    return this.bfs(from, to, maxNodes, walker, this.shuffledDirs()).path;
  }

  /** One BFS. `exhausted` is true when the search visited
   * the whole reachable region (queue drained) instead of
   * hitting the node cap — only then is `seen` the complete
   * reachable set, which findFirstApproach reuses. */
  private bfs(from: { x: number; y: number }, to: { x: number; y: number }, maxNodes: number, walker: Person | null, dirs: Array<{ x: number; y: number }>): { path: Array<{ x: number; y: number }> | null; exhausted: boolean; seen: TileSet } {
    const prev = new Map<number, Map<number, { x: number; y: number }>>();
    const seen: TileSet = new Map();
    tileSetAdd(seen, from.x, from.y);
    const queue: Array<{ x: number; y: number }> = [{ ...from }];
    let head = 0;
    while (head < queue.length && queue.length <= maxNodes) {
      const cur = queue[head++];
      if (cur.x === to.x && cur.y === to.y) {
        const path: Array<{ x: number; y: number }> = [];
        let c: { x: number; y: number } | undefined = cur;
        while (c && !(c.x === from.x && c.y === from.y)) {
          path.push({ ...c });
          c = prev.get(c.x)?.get(c.y);
        }
        path.reverse();
        return { path, exhausted: false, seen };
      }
      for (const d of dirs) {
        const nx = cur.x + d.x;
        const ny = cur.y + d.y;
        if (tileSetHas(seen, nx, ny)) continue;
        // The destination itself is always reachable — a
        // person can arrive at their tree even if another
        // person is standing beside it.
        if ((nx !== to.x || ny !== to.y) && !this.walkableFor(walker, nx, ny)) continue;
        tileSetAdd(seen, nx, ny);
        let col = prev.get(nx);
        if (!col) { col = new Map(); prev.set(nx, col); }
        col.set(ny, { ...cur });
        queue.push({ x: nx, y: ny });
      }
    }
    return { path: null, exhausted: head >= queue.length, seen };
  }

  /** Try approach tiles in order from the same start and
   * return the first reachable one's path. A failed BFS
   * that exhausted the whole reachable region proves every
   * later target outside that region is unreachable too, so
   * those attempts are skipped — same result, no re-search.
   * Each attempt still burns the same 3 rng() calls
   * findPath would for its shuffle, so the sim's random
   * stream and every returned path are identical to the
   * uncached version. `region` is carried across the calls
   * of one decision (same start, same walker, world
   * unchanged within the call); targets must be walkable
   * tiles, so the destination exemption never engages.
   * (Used by the single-candidate go* sites — at most 4
   * attempts, where the exact per-attempt BFS is cheap.
   * pickTree uses the shared frontier instead: up to 32
   * attempts, where a fresh capped BFS per attempt was the
   * 24x hitch.) */
  private findFirstApproach(from: { x: number; y: number }, targets: Array<{ x: number; y: number }>, maxNodes: number, walker: Person | null, region: { seen: TileSet | null }): { path: Array<{ x: number; y: number }>; target: { x: number; y: number } } | null {
    for (const t of targets) {
      const dirs = this.shuffledDirs();
      if (region.seen && !tileSetHas(region.seen, t.x, t.y)) continue;
      const res = this.bfs(from, t, maxNodes, walker, dirs);
      if (res.path) return { path: res.path, target: t };
      if (res.exhausted) region.seen = res.seen;
    }
    return null;
  }

  /** Shared BFS state for one decision (one pickTree call):
   * one expanding frontier from the same start, reused
   * across every approach attempt. The old code ran a fresh
   * 20,000-node BFS per attempt — up to 32 of them per pick,
   * each re-exploring the same region when the tree sat
   * across a river (the 300–1000ms hitches at 24x). One
   * shared frontier explores the region once (same 20,000
   * node total budget) and serves every attempt. */
  private newSharedBfs(from: { x: number; y: number }, walker: Person | null): SharedBfs {
    const seen: TileSet = new Map();
    tileSetAdd(seen, from.x, from.y);
    return { from: { ...from }, walker, dirs: null, queue: [{ ...from }], head: 0, seen, prev: new Map(), done: false };
  }

  /** First reachable approach tile from the shared frontier.
   * Each target still burns the same 3 rng() calls findPath
   * would for its shuffle (the first burn sets the shared
   * neighbour order; later burns are discarded), so the
   * sim's random stream is identical to the per-attempt
   * version. The chosen target and the path length are
   * identical too — only which equal-length route is taken
   * can differ when the first approach fails, because the
   * shared frontier keeps the first attempt's neighbour
   * order instead of re-shuffling per attempt. */
  private findFirstApproachShared(targets: Array<{ x: number; y: number }>, bfs: SharedBfs): { path: Array<{ x: number; y: number }>; target: { x: number; y: number } } | null {
    for (const t of targets) {
      const dirs = this.shuffledDirs();
      if (!bfs.dirs) bfs.dirs = dirs;
      // Expand the shared frontier until this target is
      // enqueued (path ready) or the frontier is done
      // (capped at one attempt's budget, or drained).
      while (!bfs.done && !tileSetHas(bfs.seen, t.x, t.y)) {
        if (bfs.head >= bfs.queue.length) { bfs.done = true; break; }
        if (bfs.queue.length > 20000) { bfs.done = true; break; }
        const cur = bfs.queue[bfs.head++];
        for (const d of bfs.dirs) {
          const nx = cur.x + d.x;
          const ny = cur.y + d.y;
          if (tileSetHas(bfs.seen, nx, ny)) continue;
          if ((nx !== t.x || ny !== t.y) && !this.walkableFor(bfs.walker, nx, ny)) continue;
          tileSetAdd(bfs.seen, nx, ny);
          let col = bfs.prev.get(nx);
          if (!col) { col = new Map(); bfs.prev.set(nx, col); }
          col.set(ny, { ...cur });
          bfs.queue.push({ x: nx, y: ny });
        }
      }
      if (tileSetHas(bfs.seen, t.x, t.y)) {
        const path: Array<{ x: number; y: number }> = [];
        let c: { x: number; y: number } | undefined = { x: t.x, y: t.y };
        while (c && !(c.x === bfs.from.x && c.y === bfs.from.y)) {
          path.push({ ...c });
          c = bfs.prev.get(c.x)?.get(c.y);
        }
        path.reverse();
        return { path, target: t };
      }
      // Not in the explored region (and the frontier is
      // done or it would be there): unreachable within
      // budget — same answer a fresh capped BFS gives for
      // any target whose shortest path needs more than one
      // attempt's exploration.
    }
    return null;
  }

  // — The step loop: game time, not frames —

  /** Advance the people by real dt at the current clock speed
   * (game-minutes per real second). A paused clock pauses the
   * people. Called once per frame from main.ts. */
  update(dt: number, gameMinutesPerSecond: number, day: number, minutesOfDay: number): void {
    if (!this.enabled) return;
    this.minutesOfDay = minutesOfDay;
    if (day !== this.lastDay) {
      const elapsed = Math.max(1, day - this.lastDay);
      this.lastDay = day;
      this.decayTrails();
      this.planInfrastructure(day);
      for (const p of this.people) {
        p.ageDays += elapsed;
        if (p.ageDays >= p.lifespanDays) p.needs.health = 0;
        if (p.ageDays < 13 * 120) {
          const caregiver = (p.motherId !== null ? this.people.find(q => q.id === p.motherId) : null)
            ?? (p.fatherId !== null ? this.people.find(q => q.id === p.fatherId) : null);
          if (caregiver) {
            p.needs.hunger = Math.min(85, p.needs.hunger + 0.8 * elapsed);
            p.needs.thirst = Math.min(85, p.needs.thirst + 0.8 * elapsed);
            p.needs.warmth = Math.min(90, p.needs.warmth + 0.5 * elapsed);
            if (Math.hypot(p.x - caregiver.x, p.y - caregiver.y) > 5) {
              p.x = caregiver.x + (p.id % 2 ? 1 : -1); p.y = caregiver.y;
              p.prevX = p.x; p.prevY = p.y; p.rx = p.x; p.ry = p.y;
            }
          } else {
            // Orphaned children do not run the adult step/brain loop.
            // Their needs and survival damage must still advance daily.
            p.needs.hunger = Math.max(0, p.needs.hunger - 0.8 * elapsed);
            p.needs.thirst = Math.max(0, p.needs.thirst - 0.8 * elapsed);
            let childDamage = 0;
            if (p.needs.hunger <= 0) childDamage += HEALTH_STARVE_PER_HOUR * 24;
            if (p.needs.thirst <= 0) childDamage += HEALTH_STARVE_PER_HOUR * 24;
            if (p.needs.warmth <= 0) childDamage += HEALTH_FREEZE_PER_HOUR * 24;
            p.needs.health = Math.max(0, p.needs.health - childDamage * elapsed);
          }
          if (p.needs.health <= 0) {
            this.die(p);
            continue;
          }
          if (p.ageDays >= 13 * 120) { p.state = 'idle'; p.timer = STEP_MINUTES; }
        }
      }
      // Life records (Valdrin V2): a new job or a discovery
      // at level 3+ is written into the person's record, and
      // kept forever — the chronicle never forgets a life.
      for (const p of this.people) {
        const rec = this.lives.get(p.id);
        if (!rec) continue;
        const prof = this.professionOf(p);
        if (prof !== 'Settler' && rec.jobs[rec.jobs.length - 1]?.profession !== prof) {
          rec.jobs.push({ profession: prof, day });
        }
        for (const k of p.knowledge.summary()) {
          if (k.level >= 3 && !rec.discoveries.some((d) => d.id === k.id)) {
            rec.discoveries.push({ id: k.id, name: k.name, day });
          }
        }
      }
      // Life goals (Empty Island): an adult without a goal
      // picks one from their own state; a goal already held
      // is checked for completion first. A completed goal is
      // recorded in the life record and drained to the
      // chronicle by main.ts. Travellers also set out here:
      // about 1 in 100 adults a day walks to another
      // settlement (more when they are curious), carrying
      // goods when their granary has a surplus.
      for (const p of this.people) {
        if (p.ageDays < 18 * 120) continue;
        if (p.goal) this.checkGoal(p);
        if (!p.goal && !p.journey) this.pickGoal(p);
        if (!p.journey && p.jailedUntil < day && !p.militaryPost && p.pregnant === null && p.courting === null && this.sites.length > 1) {
          const roll = this.rng();
          const curious = p.traits.curiosity / 100;
          // Recent experiences shape willingness to explore:
          // curiosity and hope encourage travel; fear and stress
          // make people stay closer to familiar, safer places.
          const moodTravel = p.attitude === 'curious' || p.attitude === 'hopeful' ? 1.65
            : p.attitude === 'afraid' || p.attitude === 'sad' || p.attitude === 'stressed' ? 0.3
            : p.attitude === 'angry' ? 0.7 : 1;
          const stressTravel = Math.max(0.25, 1 - (p.stress ?? 0) / 130);
          if (roll < (0.005 + 0.02 * curious) * moodTravel * stressTravel) {
            this.startJourney(p, this.nearestOtherSite(p.site), false);
          }
        }
      }
    }
    // Campfires burn on game time: 1 fuel per game-hour while
    // lit, even if nobody is standing by them.
    if (gameMinutesPerSecond > 0) {
      this.fireClock += dt * gameMinutesPerSecond;
      while (this.fireClock >= 60) {
        this.fireClock -= 60;
        this.burnFires();
      }
      // Furnaces smelt on game time too: one game-hour of
      // heat per tick, whether or not anyone is watching.
      this.furnaceClock += dt * gameMinutesPerSecond;
      while (this.furnaceClock >= 60) {
        this.furnaceClock -= 60;
        this.tickFurnaces();
      }
    }
    // The render glide runs on REAL time, before the paused
    // check below: when the clock pauses mid-step, figures
    // settle onto their tiles instead of freezing mid-glide.
    // Max 3 tiles/s, so a step (one tile) settles in ~0.33s
    // and the figure never lags its logical tile by more
    // than a step.
    const glide = 3 * dt;
    for (const p of this.people) {
      const ox = p.rx;
      const oy = p.ry;
      p.rx += Math.max(-glide, Math.min(glide, p.x - p.rx));
      p.ry += Math.max(-glide, Math.min(glide, p.y - p.ry));
      p.bob += Math.hypot(p.rx - ox, p.ry - oy);
    }
    // Settlements get named by the people living in them —
    // Mature towns may name their home; camps and villages
    // stay unnamed until the population or age threshold is met.
    // Runs even when the clock is paused: naming is a settlement event.
    this.nameSettlements(day);
    if (gameMinutesPerSecond <= 0) return;
    for (const p of this.people) {
      if (p.ageDays < 13 * 120) continue;
      p.timer += dt * gameMinutesPerSecond;
      // At high clock speeds a frame can contain several game
      // minutes. Process every due step (with a small frame cap)
      // so 6x/24x really accelerate NPC work instead of silently
      // throttling everyone to one tile per rendered frame.
      let catchUpSteps = 0;
      while (catchUpSteps < 4 && this.people.includes(p)) {
        const interval = this.stepInterval(p);
        if (p.timer < interval) break;
        p.timer -= interval;
        this.step(p, interval);
        catchUpSteps++;
      }
    }
  }

  /** Game-minutes between steps for this person: a metal
   * axe chops faster, so a chopping step is shorter.
   * (Other states walk at the person's own pace.) A mother
   * in the last month of pregnancy moves slower. */
  private stepInterval(p: Person): number {
    let mul = p.speed;
    // Special traits: a rat moves faster, and a rat king
    // at the settlement makes everyone there work faster.
    mul *= traitSpeedMul(p.special);
    mul *= siteWorkMul(this.siteHasRatKing(p.site));
    if (p.state === 'chop') mul *= CHOP_SPEED[p.tool];
    if (p.pregnant && this.lastDay >= p.pregnant.dueDay - 30) mul *= 0.55;
    return STEP_MINUTES / (this.speedMul * mul);
  }

  /** Does this settlement have a rat king resident? A
   * natural leader makes the whole settlement work
   * faster — the effect follows the person, not the site,
   * so it moves when they migrate. */
  private siteHasRatKing(site: number): boolean {
    for (const q of this.people) {
      if (q.site === site && hasSpecial(q.special, 'ratKing')) return true;
    }
    return false;
  }

  /** Is a scarred teacher (scar of divinity) within 3
   * tiles? People nearby learn faster from their presence. */
  private nearScarOfDivinity(p: Person): boolean {
    for (const q of this.people) {
      if (q !== p && hasSpecial(q.special, 'scar_of_divinity')
        && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 3) return true;
    }
    return false;
  }

  /** Fraction of the current step interval elapsed — kept
   * for the step timer; the render position no longer uses
   * it (rx/ry glide instead). */
  stepFrac(p: Person): number {
    const interval = this.stepInterval(p);
    return Math.max(0, Math.min(1, p.timer / interval));
  }

  private step(p: Person, mins: number): void {
    // A forced death (killPerson, murder, plague) sets health
    // to 0 — check BEFORE the needs tick, or a well-fed
    // person heals back above 0 in decayNeeds (HEALTH_HEAL)
    // and never dies at all.
    if (p.needs.health <= 0) {
      this.die(p);
      return;
    }
    // Needs tick first: every step is game time, so decay
    // is per game-minute and independent of step rate.
    this.decayNeeds(p, mins);
    if (p.needs.health <= 0) {
      this.die(p);
      return;
    }
    // A critical need interrupts whatever the person is
    // doing — a starving woodcutter drops the axe and goes
    // to eat. (The check skips states that already serve
    // the need, so a person walking to water is not
    // interrupted for thirst.)
    if (this.criticalNeed(p) && !this.addressing(p)) {
      if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
      p.target = null;
      p.path = [];
      p.pathI = 0;
      this.decide(p);
      return;
    }
    // A live danger on top of the person interrupts
    // whatever they are doing too — unless they are
    // already moving away from it. decide() flees when
    // danger is near, so the interruption is the escape.
    const dangerHere = this.dangerNear(p, 3);
    if (dangerHere && !this.fleeingFrom(p, dangerHere)) {
      if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
      p.target = null;
      p.path = [];
      p.pathI = 0;
      this.decide(p);
      return;
    }
    // Following a path: one tile per step.
    if (p.pathI < p.path.length) {
      const next = p.path[p.pathI++];
      p.prevX = p.x;
      p.prevY = p.y;
      p.facingX = Math.sign(next.x - p.x);
      p.facingY = Math.sign(next.y - p.y);
      p.x = next.x;
      p.y = next.y;
      this.wear(p.x, p.y);
      // Stepping onto new land: name it, or learn its name.
      this.notePosition(p);
      if (p.pathI >= p.path.length) this.arrive(p);
      return;
    }
    // No path: act on the current state.
    switch (p.state) {
      case 'toTree': {
        this.pickTree(p);
        break;
      }
      case 'chop': {
        p.chopLeft--;
        // A metal axe wears with every chop; when it gives
        // out, the person drops back to the best non-metal
        // tool they actually know how to make.
        if (p.tool === 'copper' || p.tool === 'bronze' || p.tool === 'iron') {
          p.toolWear--;
          if (p.toolWear <= 0) {
            p.tool = this.fallbackTool(p);
            p.toolWear = 0;
          }
        }
        if (p.chopLeft <= 0) this.finishChop(p);
        break;
      }
      case 'toHome': {
        // Already home (no path to follow).
        this.arriveHome(p);
        break;
      }
      case 'build': {
        p.buildLeft--;
        if (p.buildLeft <= 0) this.finishBuild(p);
        break;
      }
      // Empty Island — building the defences, and journeys.
      case 'buildWall': {
        p.buildLeft--;
        if (p.buildLeft <= 0) this.finishBuildWall(p);
        break;
      }
      case 'buildCastle': {
        p.buildLeft--;
        if (p.buildLeft <= 0) this.finishBuildCastle(p);
        break;
      }
      case 'buildProject': { p.buildLeft--; if(p.buildLeft<=0)this.finishProjectWork(p); break; }
      case 'travel': {
        // No path left (arrive() normally handles arrival):
        // the destination is unreachable — end the leg.
        if (p.journey) this.arriveJourney(p);
        else p.state = 'idle';
        break;
      }
      case 'visit': {
        // Stay a while, then head home.
        if (p.journey) {
          p.journey.wait--;
          if (p.journey.wait <= 0) this.leaveVisit(p);
        } else {
          p.state = 'idle';
        }
        break;
      }
      case 'sail': {
        // Ride the ship route at ship speed: one tile per
        // 30 game-minutes, one step per 2 game-minutes.
        const j = p.journey;
        if (!j || j.route.length === 0) { p.state = 'idle'; break; }
        j.routePos += STEP_MINUTES / 30;
        const idx = Math.min(j.route.length - 1, Math.floor(j.routePos));
        const tile = j.route[idx];
        p.prevX = p.x; p.prevY = p.y;
        p.facingX = Math.sign(tile.x - p.x); p.facingY = Math.sign(tile.y - p.y);
        p.x = tile.x; p.y = tile.y;
        this.notePosition(p);
        if (j.routePos >= j.route.length - 1) {
          // Disembark at the far end.
          const end = j.route[j.route.length - 1];
          const ashore = this.nearWalkable(end.x, end.y, 3) ?? { x: this.sites[j.destSite]?.x ?? p.x, y: this.sites[j.destSite]?.y ?? p.y };
          p.prevX = p.x; p.prevY = p.y; p.x = ashore.x; p.y = ashore.y; p.rx = p.x; p.ry = p.y;
          if (j.phase === 'sail-out') {
            if (j.cargoGrain > 0) { this.farm.store(j.destSite, 'grain', j.cargoGrain); j.cargoGrain = 0; }
            if (j.cargoBread > 0) { this.farm.store(j.destSite, 'bread', j.cargoBread); j.cargoBread = 0; }
            p.site = j.destSite;
            j.phase = 'visit';
            j.wait = JOURNEY_VISIT_STEPS;
            p.state = 'visit';
          } else {
            p.site = j.homeSite;
            p.journey = null;
            p.journeysDone += 1;
            p.state = 'idle';
            p.wait = 1;
          }
        }
        break;
      }
      case 'toFood': {
        this.pickFood(p);
        break;
      }
      case 'toAnimal': {
        const animal = p.target?.animalId === undefined ? null : this.w.animalsNear?.(p.x, p.y, 3).find(a => a.id === p.target!.animalId) ?? null;
        if (!animal || !animal.alive) { p.target = null; this.decide(p); }
        else p.state = p.target?.captureAnimal ? 'captureAnimal' : p.target?.butcherAnimal ? 'butcherAnimal' : 'huntAnimal';
        break;
      }
      case 'huntAnimal': {
        const id = p.target?.animalId;
        const result = id === undefined ? null : this.w.huntAnimal?.(id, p.x, p.y) ?? null;
        if (result) {
          p.food += result.food;
          this.gainSkill(p, 'gathering', 14);
          p.knowledge.practice('hunting', 12);
          p.knowledge.practice('animal-tracking', 8);
          this.developMind(p, 8);
        }
        p.target = null;
        this.decide(p);
        break;
      }
      case 'butcherAnimal': {
        const id = p.target?.animalId;
        const result = id === undefined ? null : this.w.slaughterAnimal?.(id, p.x, p.y, p.site) ?? null;
        if (result) { p.food += result.food; this.gainSkill(p, 'farming', 12); p.knowledge.practice('animal-husbandry', 10); }
        p.target = null; this.decide(p); break;
      }
      case 'captureAnimal': {
        const id = p.target?.animalId;
        const ok = id !== undefined && (this.w.captureAnimal?.(id, p.x, p.y, p.site, p.homeX, p.homeY) ?? false);
        if (ok) {
          p.carried = Math.max(0, p.carried - 1);
          p.knowledge.practice('animal-husbandry', 12);
          this.developMind(p, 10);
        }
        p.target = null;
        this.decide(p);
        break;
      }
      case 'gather': {
        p.gatherLeft--;
        if (p.gatherLeft <= 0) this.finishGather(p);
        break;
      }
      case 'toWater': {
        if (!this.pickWater(p)) {
          p.state = 'idle';
          p.wait = 8;
        }
        break;
      }
      case 'drink': {
        p.needs.thirst = Math.min(100, p.needs.thirst + DRINK_THIRST);
        this.decide(p);
        break;
      }
      case 'eat': {
        this.eatMeal(p);
        this.decide(p);
        break;
      }
      case 'toRest': {
        // Already at the doorstep (no path to follow).
        p.state = 'rest';
        break;
      }
      case 'rest': {
        if (p.needs.energy >= 95) {
          this.decide(p);
        } else if (this.rng() < 0.1) {
          // Asleep, mostly: look around now and then.
          p.facingX = this.rng() < 0.5 ? 1 : -1;
        }
        break;
      }
      case 'toFire': {
        // Already at the fire (no path to follow).
        this.arriveFire(p);
        break;
      }
      case 'warm': {
        // Refuel a low fire while warming, if carrying wood.
        const fire = this.fireAt(p.x, p.y, 3);
        if (fire && fire.lit && fire.fuel < 15 && p.carried >= FIRE_REFUEL_WOOD) {
          p.carried -= FIRE_REFUEL_WOOD;
          fire.fuel = Math.min(FIRE_FUEL_MAX, fire.fuel + FIRE_REFUEL_FUEL);
        }
        if (p.needs.warmth >= 80) this.decide(p);
        break;
      }
      case 'toField': {
        // Already at the field (no path to follow).
        p.state = 'sow';
        break;
      }
      case 'sow': {
        if (!this.sowOne(p)) this.decide(p);
        break;
      }
      case 'toCrop': {
        // Already beside the ripe crop (no path to follow).
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
        break;
      }
      case 'toFruit': {
        // Already beside the fruit tree (no path to follow).
        p.state = 'pickFruit';
        break;
      }
      case 'pickFruit': {
        this.finishPickFruit(p);
        this.decide(p);
        break;
      }
      case 'mill': {
        p.millLeft--;
        if (p.millLeft <= 0) {
          this.doMill(p);
          this.decide(p);
        }
        break;
      }
      case 'bake': {
        p.bakeLeft--;
        if (p.bakeLeft <= 0) {
          this.doBake(p);
          this.decide(p);
        }
        break;
      }
      case 'toOrchard': {
        // Already at the planting spot (no path to follow).
        p.state = 'plantTree';
        break;
      }
      case 'plantTree': {
        this.finishPlantTree(p);
        this.decide(p);
        break;
      }
      case 'toDeposit': {
        // Already beside the deposit (no path to follow).
        if (!this.beginMine(p)) this.decide(p);
        break;
      }
      case 'mine': {
        p.mineLeft--;
        // A metal pick wears with every mining step; when
        // it gives out, the person chips by hand.
        if (p.pick === 'copper' || p.pick === 'bronze' || p.pick === 'iron') {
          p.pickWear--;
          if (p.pickWear <= 0) {
            p.pick = 'none';
            p.pickWear = 0;
          }
        }
        if (p.mineLeft <= 0) this.finishMineUnit(p);
        break;
      }
      case 'toRock': {
        // Already on the rock (no path to follow).
        p.state = 'gatherStone';
        p.gatherLeft = STONE_STEPS;
        break;
      }
      case 'gatherStone': {
        p.gatherLeft--;
        if (p.gatherLeft <= 0) this.finishGatherStone(p);
        break;
      }
      case 'toFurnace': {
        // Already beside the furnace (no path to follow).
        this.arriveFurnace(p);
        break;
      }
      case 'smelt': {
        // doSmeltStep returns true when it sent the person
        // off to do something else itself (chop wood for
        // fuel); otherwise the brain picks the next job.
        if (!this.doSmeltStep(p)) this.decide(p);
        break;
      }
      case 'buildFurnace': {
        p.buildLeft--;
        if (p.buildLeft <= 0) {
          this.finishBuildFurnace(p);
          this.decide(p);
        }
        break;
      }
      case 'makeTool': {
        p.makeLeft--;
        if (p.makeLeft <= 0) {
          this.doMakeTool(p);
          this.decide(p);
        }
        break;
      }
      case 'idle': {
        if (p.wait > 0) {
          p.wait--;
          // Standing around: look around now and then, like
          // a person watching the site, not a statue.
          if (this.rng() < 0.3) p.facingX = this.rng() < 0.5 ? 1 : -1;
        } else {
          this.decide(p);
        }
        break;
      }
      case 'walk': {
        p.state = p.militaryPost ? 'guard' : 'idle';
        if (p.wait <= 0) p.wait = 2;
        break;
      }
      case 'guard': {
        if (this.rng() < 0.08) { p.facingX = this.rng() < 0.5 ? 1 : -1; p.facingY = 0; }
        break;
      }
    }
  }

  // — Needs (Milestone 2) —

  private clampNeed(v: number): number {
    return Math.max(0, Math.min(100, v));
  }

  private isNight(): boolean {
    return this.minutesOfDay < 6 * 60 || this.minutesOfDay >= 18 * 60;
  }

  /** Tick the needs by `mins` game-minutes. */
  private decayNeeds(p: Person, mins: number): void {
    const h = mins / 60;
    const n = p.needs;
    // Special traits: a rat eats half as much and tires
    // slower; a zombie barely hungers or thirsts at all.
    n.hunger = this.clampNeed(n.hunger - HUNGER_PER_HOUR * hungerRateMul(p.special) * h);
    n.thirst = this.clampNeed(n.thirst - THIRST_PER_HOUR * thirstRateMul(p.special) * h);
    if (p.state === 'rest') n.energy = this.clampNeed(n.energy + REST_ENERGY_PER_HOUR * h);
    else n.energy = this.clampNeed(n.energy - ENERGY_PER_HOUR * energyRateMul(p.special) * h);
    let warmRate: number;
    if (p.state === 'warm') {
      // Warmth comes from a LIT fire beside you — sitting by
      // cold stones does almost nothing.
      const f = this.fireAt(p.x, p.y, 2);
      warmRate = f && f.lit ? FIRE_WARM_PER_HOUR : 2;
    } else if (p.state === 'rest') warmRate = this.shelterWarmRate(p);
    else if (this.isNight()) warmRate = -(this.w.terrainAt(p.x, p.y) === 'snow' ? WARMTH_SNOW_NIGHT_PER_HOUR : WARMTH_NIGHT_PER_HOUR);
    else warmRate = WARMTH_DAY_PER_HOUR;
    n.warmth = this.clampNeed(n.warmth + warmRate * h);
    let healthRate = 0;
    // A zombie is hard to kill: harm hurts half as much.
    const harmMul = harmRateMul(p.special);
    if (n.hunger <= 0) healthRate -= HEALTH_STARVE_PER_HOUR * harmMul;
    if (n.thirst <= 0) healthRate -= HEALTH_STARVE_PER_HOUR * harmMul;
    if (n.warmth <= 0) healthRate -= HEALTH_FREEZE_PER_HOUR * harmMul;
    if (healthRate === 0 && n.hunger > 50 && n.thirst > 50 && n.warmth > 30) {
      // A miracle-born person mends twice as fast.
      healthRate = HEALTH_HEAL_PER_HOUR * healRateMul(p.special);
    }
    n.health = this.clampNeed(n.health + healthRate * h);
  }

  /** A hut within 2 tiles: sheltered rest, warmer than the open. */
  private sheltered(p: Person): boolean {
    return this.huts.some((ht) => Math.max(Math.abs(ht.x - p.x), Math.abs(ht.y - p.y)) <= 2)
      || this.tents.some((t) => Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)) <= 2);
  }
  private shelterWarmRate(p: Person): number {
    if (this.huts.some((h) => Math.max(Math.abs(h.x - p.x), Math.abs(h.y - p.y)) <= 2)) return HUT_WARM_PER_HOUR;
    if (this.tents.some((t) => Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)) <= 2)) return 12;
    return OPEN_REST_WARM_PER_HOUR;
  }

  /** The most urgent unmet need, or null. Thirst first —
   * dehydration kills fastest — then hunger, warmth, energy. */
  private criticalNeed(p: Person): 'thirst' | 'hunger' | 'warmth' | 'energy' | null {
    if (p.needs.thirst < 10) return 'thirst';
    if (p.needs.hunger < 10) return 'hunger';
    if (p.needs.warmth < 10) return 'warmth';
    if (p.needs.energy < 5) return 'energy';
    return null;
  }

  /** Is the person's current state already serving the
   * critical need? A person walking to water is not
   * interrupted for thirst. */
  private addressing(p: Person): boolean {
    const need = this.criticalNeed(p);
    if (!need) return true;
    if (need === 'thirst') return p.state === 'toWater' || p.state === 'drink';
    if (need === 'hunger') return p.state === 'toFood' || p.state === 'gather' || p.state === 'eat';
    if (need === 'warmth') return p.state === 'toFire' || p.state === 'warm' || p.state === 'toRest' || p.state === 'rest';
    return p.state === 'toRest' || p.state === 'rest';
  }

  /** Starved, dehydrated or frozen: the person dies where
   * they stand and leaves bones. Their wood and food go
   * with them — there is no ground-pile system yet. */
  private die(p: Person): void {
    if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
    this.bones.push({ x: p.x, y: p.y, name: p.name, day: this.lastDay });
    // The life record closes at death — cause by the need
    // that failed, or old age when the lifespan ran out.
    const rec = this.lives.get(p.id);
    if (rec && rec.deathDay === null) {
      rec.deathDay = this.lastDay;
      // A forced cause (Valdrin V3 justice / plague) wins
      // over the need that failed.
      rec.deathCause = p.pendingDeathCause ?? (p.ageDays >= p.lifespanDays ? 'old age'
        : p.needs.hunger <= 5 ? 'hunger'
        : p.needs.thirst <= 5 ? 'thirst'
        : p.needs.warmth <= 5 ? 'cold'
        : 'sickness');
    }
    this.people = this.people.filter((q) => q !== p);
    this.version++;
  }

  // — Wants steer the brain (NPC mind wiring): the daily
  // mind model hands decide() the person's driving want,
  // and the planner acts on it through the same actions
  // everyone uses — no second brain beside the first.
  // Needs above stay authoritative for survival; wants
  // steer what the person does next within that. —

  /** A live danger within `radius` tiles of the person
   * (Chebyshev), or null. No danger query on this world
   * (stubs) means no danger, ever. */
  private dangerNear(p: Person, radius: number): { kind: string; x: number; y: number } | null {
    if (!this.w.dangerAt) return null;
    const d = this.w.dangerAt(p.x, p.y);
    if (!d) return null;
    return Math.max(Math.abs(d.x - p.x), Math.abs(d.y - p.y)) <= radius ? d : null;
  }

  /** Already moving away from this danger — the current
   * target is farther from it than the person is. */
  private fleeingFrom(p: Person, danger: { x: number; y: number }): boolean {
    if (!p.target) return false;
    const d0 = Math.hypot(p.x - danger.x, p.y - danger.y);
    const d1 = Math.hypot(p.target.x - danger.x, p.target.y - danger.y);
    return d1 > d0 + 1;
  }

  /** Flee a danger: home is safety when it lies farther
   * from the danger than the person does, otherwise walk
   * away from it. Returns false when no way out is found. */
  private goFlee(p: Person, danger: { kind: string; x: number; y: number }): boolean {
    const myDist = Math.hypot(p.x - danger.x, p.y - danger.y);
    const homeDist = Math.hypot(p.homeX - danger.x, p.homeY - danger.y);
    if (homeDist > myDist + 2) {
      this.goHome(p);
      return true;
    }
    let dx = p.x - danger.x;
    let dy = p.y - danger.y;
    if (dx === 0 && dy === 0) {
      const a = this.rng() * Math.PI * 2;
      dx = Math.cos(a);
      dy = Math.sin(a);
    }
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    for (const dist of [10, 6, 14]) {
      const spot = this.nearWalkable(Math.round(p.x + dx * dist), Math.round(p.y + dy * dist), 4);
      if (!spot) continue;
      const path = this.findPath({ x: p.x, y: p.y }, spot, 20000, p);
      if (!path || path.length === 0) continue;
      p.target = spot;
      p.path = path;
      p.pathI = 0;
      p.state = 'walk';
      p.wait = 4;
      return true;
    }
    return false;
  }

  /** Anyone else of this settlement within `radius` tiles. */
  private someoneNear(p: Person, radius: number): boolean {
    return this.people.some((q) => q !== p && q.site === p.site && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= radius);
  }

  /** Walk to the nearest person at this settlement — the
   * lonely person's answer to having nobody in reach.
   * Returns false when nobody is close enough to walk to. */
  private goSeekCompany(p: Person): boolean {
    let best: Person | null = null;
    let bestD = Infinity;
    for (const q of this.people) {
      if (q === p || q.site !== p.site) continue;
      const d = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y));
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
    if (!best || bestD > 40) return false;
    if (bestD <= 2) {
      p.state = 'idle';
      p.wait = 4;
      return true;
    }
    const dest = this.nearWalkable(best.x, best.y, 1) ?? { x: best.x, y: best.y };
    const path = this.findPath({ x: p.x, y: p.y }, dest, 20000, p);
    if (!path || path.length === 0) return false;
    p.target = dest;
    p.path = path;
    p.pathI = 0;
    p.state = 'walk';
    p.wait = 4;
    return true;
  }

  /** The urgent wants, in the same priority order as the
   * needs above: safety, belonging, rest. Returns true
   * when the person starts doing something about a want. */
  private doWant(p: Person): boolean {
    // Safety: a live danger nearby makes anyone flee; an
    // afraid person with no danger in sight still seeks
    // shelter at home instead of working in the open.
    const danger = this.dangerNear(p, 8);
    if (danger) {
      if (this.goFlee(p, danger)) return true;
    } else if (p.attitude === 'afraid' || (p.want?.name === 'safety' && (p.want.urgency ?? 0) >= 60)) {
      if (p.state !== 'toHome' && p.state !== 'toRest' && p.state !== 'rest') {
        this.goHome(p);
        return true;
      }
    }
    // Belonging: a lonely person with nobody in reach
    // walks to the nearest person at their settlement —
    // company is found, not waited for. (A courting
    // person already seeks their partner; leave that be.)
    if (p.courting === null
      && (p.attitude === 'lonely' || (p.want?.name === 'belonging' && (p.want.urgency ?? 0) >= 55))
      && !this.someoneNear(p, 3)) {
      if (this.goSeekCompany(p)) return true;
    }
    // Rest: stress has built up and rest is the driving
    // want — withdraw to recover instead of working on.
    if (p.want?.name === 'rest' && (p.want.urgency ?? 0) >= 60) {
      this.goRest(p);
      return true;
    }
    return false;
  }

  // — The brain: one general decision engine (Milestone 2) —

  /** Pick what to do next, by urgency: eat what you carry,
   * drink, eat, warm up, rest, keep the fire fed, work for
   * wood, learn, live. */
  private decide(p: Person): void {
    // High accumulated stress changes priorities after survival needs:
    // tired, overwhelmed people withdraw to recover instead of pursuing
    // ambitious projects. Critical hunger/thirst/warmth checks remain above.
    if ((p.stress ?? 0) >= 82 && p.needs.energy < 68) { this.goRest(p); return; }
    // Social first: lonely people seek company; calm people can also teach.
    if (this.social(p)) return;
    // Eat what you carry before walking anywhere — bread
    // first (it restores the most), then foraged food.
    if ((p.bread > 0 || p.food > 0) && p.needs.hunger < 70) {
      p.state = 'eat';
      return;
    }
    // Eat from the granary before walking out to gather:
    // stored food feeds the hungry first. Only at home —
    // the granary is at the site, not in a pocket.
    if (this.eatStored(p)) return;
    // Carry the harvest home: grain in hand goes to the
    // granary, not into the woods.
    if (p.grain > 0) {
      this.goHome(p);
      return;
    }
    if (p.needs.thirst < 25) {
      if (this.goDrink(p)) return;
    }
    if (p.needs.hunger < 30) {
      if (this.goGather(p)) return;
      if (this.goHuntAnimal(p)) return;
      if (this.goButcherAnimal(p)) return;
    }
    if (p.needs.warmth < 25) {
      if (this.goFire(p)) return;
      this.goRest(p);
      return;
    }
    if (p.needs.energy < 25) {
      this.goRest(p);
      return;
    }
    // Wants steer what happens next: fear flees danger,
    // loneliness seeks company, built-up stress rests.
    // (Needs above stay authoritative — a starving person
    // still eats first.)
    if (this.doWant(p)) return;
    // Jailed (Valdrin V3 justice): the prisoner still eats,
    // drinks and rests — the needs above come first — but
    // does no work and goes nowhere.
    if (p.jailedUntil > this.lastDay) {
      p.state = 'idle';
      p.wait = 4;
      return;
    }
    // Decree 'rest' (Valdrin V3 governance): the realm
    // calls a rest day — people go home and rest instead
    // of working. Needs above still come first.
    const gov = this.governance.get(p.site);
    if (gov?.decree === 'rest') {
      this.goRest(p);
      return;
    }
    // Breeding: a mother in the last month of pregnancy
    // stays close to home instead of wandering off to work.
    if (p.pregnant && this.lastDay >= p.pregnant.dueDay - 30
      && Math.max(Math.abs(p.x - p.homeX), Math.abs(p.y - p.homeY)) > 6) {
      this.goHome(p);
      return;
    }
    // Military orders never outrank survival needs. Once those are
    // handled, the citizen returns to their assigned garrison post.
    if (p.militaryPost) {
      if (p.x !== p.militaryPost.x || p.y !== p.militaryPost.y) {
        // This point in decide() is reached only after higher-priority
        // needs have been handled, so resume the march from here.
        p.state='idle';p.target=null;p.path=[];p.pathI=0;
        this.orderPersonTo(p.id,p.militaryPost.x,p.militaryPost.y);
      } else p.state = 'guard';
      return;
    }
    // Keep the fire fed if I carry wood.
    const fire = this.fireAtSite(p.site);
    if (fire && fire.lit && fire.fuel < 12 && p.carried >= FIRE_REFUEL_WOOD) {
      if (this.goFire(p)) return;
    }
    // Learn first, while the lesson is underfoot: a person
    // standing next to sharp stone notices it before they
    // walk off to chop — observation is passive, work can
    // wait one decision. (tryLearn returns false unless a
    // lesson is actually open, so work still runs normally.)
    if (this.tryLearn(p)) return;
    if (p.knowledge.levelOf('hunting') >= 3 && this.rng() < 0.22 && this.goHuntAnimal(p)) return;
    // A journey interrupted (hunger, a site-full move)
    // resumes its leg before anything else is chosen.
    if (this.resumeJourney(p)) return;
    if (this.doCivicWork(p)) return;
    // A life goal steers the day (Empty Island): the person
    // chooses work and journeys that serve it — build a
    // house, learn a craft, raise a family, see the far
    // coast, found a settlement, master a trade.
    if ((p.stress ?? 0) < 72 && p.attitude !== 'afraid' && p.attitude !== 'sad' && this.doGoalWork(p)) return;
    // Work (Valdrin V3 governance): the realm's wages and
    // decree steer which job a person picks — the brain
    // still decides, the law only shifts the weights.
    // Highest wage first; a decree puts its own trade at
    // the front of the queue. Milling, baking and fruit
    // stay after the trades, as before.
    if (p.knowledge.levelOf('animal-husbandry') >= 3 && this.goCaptureAnimal(p)) return;
    if (this.doWork(p)) return;
    // Walls and castles (Empty Island): after the day's
    // work, surplus wood and stone go to the settlement's
    // defences — a palisade tile, or the keep.
    if (this.doWallWork(p)) return;
    if (this.doCastleWork(p)) return;
    // Mill grain to flour, at home (hand-milling is a
    // sit-down job, not a walk).
    if (
      p.knowledge.levelOf('farming') >= 4 &&
      this.farm.granary(p.site).grain >= MILL_GRAIN &&
      Math.max(Math.abs(p.x - p.homeX), Math.abs(p.y - p.homeY)) <= 6
    ) {
      p.state = 'mill';
      p.millLeft = MILL_STEPS;
      return;
    }
    // Bake bread at the fire, if there is flour to bake.
    if (
      this.farm.granary(p.site).flour >= 1 &&
      (p.knowledge.levelOf('farming') >= 4 || p.knowledge.levelOf('cooking') >= 3)
    ) {
      if (this.goFire(p)) return;
    }
    // Peckish, and fruit is in season nearby: pick it.
    if (p.needs.hunger < 40) {
      if (this.goPickFruit(p)) return;
    }
    // Live: drift off, or stand and watch the site.
    // Breeding: a courting person spends time with their
    // partner when nothing else is pressing — walk to them
    // when apart, stand beside them when close. Work still
    // wins most decisions (the pull only fires here, after
    // every need and job above has had its say).
    if (p.courting !== null) {
      const partner = this.people.find((q) => q.id === p.courting);
      if (partner && partner.site === p.site) {
        const d = Math.max(Math.abs(partner.x - p.x), Math.abs(partner.y - p.y));
        if (d > 2 && this.rng() < 0.6) {
          const dest = this.nearWalkable(partner.x, partner.y, 1) ?? { x: partner.x, y: partner.y };
          const path = this.findPath({ x: p.x, y: p.y }, dest, 20000, p);
          if (path) {
            p.target = dest;
            p.path = path;
            p.pathI = 0;
            p.state = 'walk';
            if (path.length === 0) { p.state = 'idle'; p.wait = 4; }
            return;
          }
        } else if (d <= 2) {
          p.state = 'idle';
          p.wait = 4;
          return;
        }
      }
    }
    // Curiosity: a person whose driving want is knowledge
    // explores instead of standing idle — new places are
    // where lessons live.
    const curious = p.want?.name === 'knowledge' && (p.want.urgency ?? 0) >= 55;
    if (curious || this.rng() < 0.45) {
      if (!this.wander(p)) {
        p.state = 'idle';
        p.wait = 4;
      }
    } else {
      p.state = 'idle';
      p.wait = 4;
    }
  }

  /** Work, in the order the realm's wages and decree set
   * (Valdrin V3 governance): highest wage first, a decree's
   * trade at the front. Returns true when a job starts.
   * With default wages the order is exactly the pre-V3
   * one (farm, smithing, mining, wood). */
  private doWork(p: Person): boolean {
    const gov = this.governance.get(p.site);
    const wages = gov?.wages ?? DEFAULT_WAGES;
    const decree = gov?.decree ?? 'none';
    const order: Trade[] = [...TRADES].sort((a, b) => wages[b] - wages[a] || TRADES.indexOf(a) - TRADES.indexOf(b));
    const decreeFirst: Trade | null = decree === 'build' ? 'wood' : decree === 'war' ? 'smithing' : decree === 'harvest' ? 'farming' : null;
    const workOrder = decreeFirst ? [decreeFirst, ...order.filter((t) => t !== decreeFirst)] : order;
    for (const trade of workOrder) {
      if (trade === 'farming' && this.doFarmWork(p)) return true;
      if (trade === 'mining' && this.doMineWork(p)) return true;
      if (trade === 'smithing' && this.doIndustryWork(p)) return true;
      if (trade === 'wood' && this.doWoodWork(p)) return true;
    }
    return false;
  }

  /** Farm work: harvest what is ripe, sow what is tilled,
   * start a field, plant an orchard — food before timber. */
  private doFarmWork(p: Person): boolean {
    if (p.knowledge.levelOf('farming') < 3) return false;
    if (this.goHarvestField(p)) return true;
    if (this.goSow(p)) return true;
    if (this.startField(p)) return true;
    if (this.goPlantOrchard(p)) return true;
    if (p.knowledge.levelOf('animal-husbandry') >= 3 && this.goCaptureAnimal(p)) return true;
    return false;
  }

  /** Industry work (Milestone 6): stone, furnace, smelting,
   * tools — the settlement's metal age, in dependency
   * order. Fire and mining must be known before any of it
   * opens. */
  private doIndustryWork(p: Person): boolean {
    const furnace = this.industry.furnaceAtSite(p.site);
    const canIndustry = p.knowledge.levelOf('fire') >= 3 && p.knowledge.levelOf('mining') >= 3;
    if (!furnace && canIndustry) {
      // No furnace yet: gather stone, then build it.
      if (p.stone >= FURNACE_STONE && p.carried >= FURNACE_WOOD) {
        if (this.buildFurnace(p)) return true;
      } else if (p.stone < FURNACE_STONE) {
        if (this.goGatherStone(p)) return true;
      }
      // (Wood short: the wood branch chops.)
    }
    if (furnace && p.knowledge.levelOf('smelting') >= 3) {
      // A stalled furnace needs fuel before anything else.
      if (this.industry.jobStalled(furnace) && (p.carried > 0 || this.industry.stock(p.site).charcoal > 0 || this.industry.stock(p.site).oreCoal > 0)) {
        if (this.goFurnace(p, 'smelt')) return true;
      }
      // Load a smelt when the store holds the ore for it.
      if (!furnace.job && this.smeltJobFor(p) !== null) {
        if (this.goFurnace(p, 'smelt')) return true;
      }
      // Make a better tool at the furnace, when the store
      // holds an ingot for it.
      if (this.toolJobFor(p) !== null) {
        if (this.goFurnace(p, 'tool')) return true;
      }
    }
    return false;
  }

  /** Mine ore when the store is running low. */
  private doMineWork(p: Person): boolean {
    if (p.knowledge.levelOf('mining') < 3) return false;
    if (this.industry.totalOre(p.site) >= 6) return false;
    return this.goMine(p);
  }

  /** Wood: needed for huts, for experiments, and to feed
   * the fire — chop when any of those is open. */
  private doWoodWork(p: Person): boolean {
    const fire = this.fireAtSite(p.site);
    const needsTent = p.knowledge.levelOf('tent-making') >= 3 && this.tentsAt(p.site) < TENTS_PER_SITE && p.carried < TENT_WOOD;
    const needsHouseWood = this.canBuildPermanentHouse(p) && this.hutsAt(p.site) < HUTS_PER_SITE && p.carried < HUT_WOOD;
    if (needsTent || needsHouseWood || this.needsWood(p) || (fire && fire.lit && fire.fuel < 12) || this.wallNeeded(p.site)) { this.pickTree(p); return true; }
    if (this.canBuildPermanentHouse(p) && this.hutsAt(p.site) < HUTS_PER_SITE && p.carried >= HUT_WOOD && p.stone < HUT_STONE) return this.goGatherStone(p);
    return false;
  }

  /** Does this person need wood for a pending experiment?
   * Fire takes 5 wood to try, wooden tools 2 — and the
   * observation that starts either one needs the wood in
   * hand first. */
  private needsWood(p: Person): boolean {
    const sc = p.knowledge.levelOf('stone-cutting');
    const wt = p.knowledge.levelOf('wooden-tools');
    const fr = p.knowledge.levelOf('fire');
    if (fr >= 1 && fr <= 2 && p.carried < FIRE_WOOD) return true;
    if (wt >= 1 && wt <= 2 && p.carried < 2) return true;
    const tent = p.knowledge.levelOf('tent-making');
    if (fr >= 3 && tent >= 1 && tent <= 2 && p.carried < TENT_WOOD) return true;
    if (fr >= 3 && tent === 0 && this.fireAtSite(p.site) && p.carried < TENT_WOOD) return true;
    if (tent >= 3 && this.tentsAt(p.site) < TENTS_PER_SITE && p.carried < TENT_WOOD) return true;
    if (this.canBuildPermanentHouse(p) && this.hutsAt(p.site) < HUTS_PER_SITE && p.carried < HUT_WOOD) return true;
    if (sc >= 4 && fr === 0 && p.carried < FIRE_WOOD) return true;
    if (sc >= 3 && wt === 0 && p.carried < 2) return true;
    // A furnace takes 5 wood: chop for it while the stone
    // is already gathered and the furnace is not built.
    if (
      fr >= 3 &&
      p.knowledge.levelOf('mining') >= 3 &&
      !this.industry.furnaceAtSite(p.site) &&
      p.stone >= FURNACE_STONE &&
      p.carried < FURNACE_WOOD
    ) {
      return true;
    }
    return false;
  }

  /** Teaching and sharing with a neighbour within 3 tiles.
   * Returns true if the person stays put for it. */
  private social(p: Person): boolean {
    const nb = this.people.find(
      (q) => q !== p && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 3,
    );
    if (!nb) return false;
    // Cross-race prejudice (Valdrin V2): teaching and gossip
    // flow less freely between races (x0.7 on the roll).
    const crossRace = p.race !== nb.race ? 0.7 : 1;
    // Cross-faith wariness (Valdrin V3): people of rival
    // beliefs teach and gossip less freely (x0.8).
    const crossFaith = p.faith !== null && nb.faith !== null && p.faith !== nb.faith ? 0.8 : 1;
    // Cross-dialect distance (Specieon): people whose
    // settlements have drifted into different dialects
    // teach and gossip less freely (x0.8) — the same
    // penalty as a rival faith, because the words themselves
    // have grown apart.
    const pDialect = this.dialects.get(p.site);
    const nbDialect = this.dialects.get(nb.site);
    const crossDialect = pDialect !== undefined && nbDialect !== undefined && pDialect !== nbDialect ? 0.8 : 1;
    // Share food with a hungry neighbour (cooperation).
    if (p.food >= 2 && nb.needs.hunger < 20 && p.traits.cooperation >= 40 && this.rng() < p.traits.cooperation / 200) {
      p.food -= 1;
      nb.food += 1;
      p.state = 'idle';
      p.wait = 2;
      return true;
    }
    // Teach something I know well (sociability). Only one
    // lesson per decision — teaching takes a moment.
    // Special traits: a scarred teacher is far more likely
    // to be the one teaching, and their lessons reach one
    // knowledge level higher than the normal teach cap.
    if (this.rng() < (p.traits.sociability / 100) * 0.5 * crossRace * crossFaith * crossDialect + teachChanceBonus(p.special)) {
      for (const def of DISCOVERIES) {
        const mine = p.knowledge.levelOf(def.id);
        if (mine < def.teachMin) continue;
        if (nb.knowledge.levelOf(def.id) >= Math.min(def.teachGives + teachGivesBonus(p.special), mine - 1)) continue;
        const res = nb.knowledge.teachFrom(p.knowledge, def.id, nb.traits.memory, this.rng, teachGivesBonus(p.special));
        if (res.taught) {
          p.teaches++;
          this.developMind(p, 2);
          this.developMind(nb, 8);
          p.state = 'idle';
          p.wait = 2;
          return true;
        }
      }
    }
    // Gossip: tell a neighbour a place-name they don't know
    // yet. Names spread person to person, like knowledge —
    // a lone explorer's name only shows on the map once
    // they have told someone.
    if (this.names && this.rng() < (p.traits.sociability / 100) * 0.5 * crossRace * crossFaith * crossDialect) {
      if (this.names.gossip(p.id, nb.id, this.rng) !== null) {
        p.state = 'idle';
        p.wait = 2;
        return true;
      }
    }
    return false;
  }

  /** Walk to water and drink. Finds the nearest water tile
   * within WATER_RADIUS of the person — not of home, so a
   * thirsty person drinks where they stand instead of
   * idling when home is far away — and an approach tile
   * beside it. Returns false if there is no water in reach. */
  private goDrink(p: Person): boolean {
    // One failed BFS that exhausted the region proves the
    // rest of this call's attempts unreachable — the region
    // is shared across water tiles (same start, same
    // walker). See findFirstApproach.
    const region = { seen: null as TileSet | null };
    for (let r = 1; r <= WATER_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const wx = p.x + dx;
          const wy = p.y + dy;
          const t = this.w.terrainAt(wx, wy);
          if (t !== 'water' && t !== 'shallow') continue;
          // An approach tile beside the water.
          const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
          const targets: Array<{ x: number; y: number }> = [];
          for (const d of dirs) {
            const ax = wx + d.x;
            const ay = wy + d.y;
            if (!this.walkable(ax, ay)) continue;
            targets.push({ x: ax, y: ay });
          }
          const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, region);
          if (!hit) continue;
          const path = hit.path;
          p.target = { x: hit.target.x, y: hit.target.y };
          p.path = path;
          p.pathI = 0;
          p.state = 'toWater';
          if (path.length === 0) p.state = 'drink';
          return true;
        }
      }
    }
    return false;
  }

  /** Walk to nearby wildlife for a learned hunt or capture. */
  private goAnimal(p: Person, capture: boolean): boolean {
    if (!this.w.animalsNear) return false;
    const animals = this.w.animalsNear(p.x, p.y, capture ? 18 : FOOD_RADIUS)
      .filter(a => a.alive && !a.domesticated && (capture
        ? ['rabbit','deer','boar','bird'].includes(a.species)
        : ['rabbit','deer','boar','bird','fish'].includes(a.species)));
    animals.sort((a,b) => Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y));
    for (const animal of animals.slice(0,8)) {
      const dirs=[{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}];
      const targets=dirs.map(d=>({x:animal.x+d.x,y:animal.y+d.y})).filter(t=>this.walkable(t.x,t.y));
      const hit=this.findFirstApproach({x:p.x,y:p.y},targets,20000,p,{seen:null});
      if(!hit) continue;
      p.target={x:animal.x,y:animal.y,animalId:animal.id,captureAnimal:capture};
      p.path=hit.path;p.pathI=0;p.state='toAnimal';
      if(hit.path.length===0) p.state=capture?'captureAnimal':'huntAnimal';
      return true;
    }
    return false;
  }

  private goHuntAnimal(p: Person): boolean {
    if (p.knowledge.levelOf('hunting') < 3 || (!p.tool || p.tool === 'none')) return false;
    return this.goAnimal(p,false);
  }

  private goButcherAnimal(p: Person): boolean {
    if (p.knowledge.levelOf('animal-husbandry') < 3 || !this.w.animalsNear) return false;
    const animals = this.w.animalsNear(p.x, p.y, FOOD_RADIUS).filter(a =>
      a.alive && a.domesticated && a.ownerSite === p.site && ['rabbit','deer','boar','bird'].includes(a.species));
    const herdCount = (species:string) => animals.filter(a=>a.species===species).length;
    animals.sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y));
    for (const animal of animals) {
      if (herdCount(animal.species) <= 2) continue;
      const dirs=[{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}];
      const targets=dirs.map(d=>({x:animal.x+d.x,y:animal.y+d.y})).filter(t=>this.walkable(t.x,t.y));
      const hit=this.findFirstApproach({x:p.x,y:p.y},targets,20000,p,{seen:null});
      if(!hit) continue;
      p.target={x:animal.x,y:animal.y,animalId:animal.id,butcherAnimal:true};
      p.path=hit.path;p.pathI=0;p.state='toAnimal';
      if(hit.path.length===0) p.state='butcherAnimal';
      return true;
    }
    return false;
  }

  private goCaptureAnimal(p: Person): boolean {
    if (p.knowledge.levelOf('animal-husbandry') < 3 || p.carried < 1) return false;
    return this.goAnimal(p,true);
  }

  /** Walk to the nearest edible plant and gather it —
   * nearest to the person, not to home, for the same reason
   * as goDrink. */
  private goGather(p: Person): boolean {
    const found = this.findFoodNear(p.x, p.y, FOOD_RADIUS);
    if (!found) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = found.x + d.x;
      const ay = found.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: found.x, y: found.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toFood';
      if (path.length === 0) {
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
      }
      return true;
    }
    return false;
  }

  /** Walk home to the doorstep and rest. */
  private goRest(p: Person): void {
    const path = this.findPath({ x: p.x, y: p.y }, { x: p.doorX, y: p.doorY }, 20000, p);
    p.target = { x: p.doorX, y: p.doorY };
    p.path = path ?? [];
    p.pathI = 0;
    p.state = 'toRest';
    if (p.path.length === 0) p.state = 'rest';
  }

  /** Walk to the site's fire and warm up (or relight it, or
   * feed it). Returns false if there is no fire at the site,
   * or if it is out and this person cannot relight it. */
  private goFire(p: Person): boolean {
    const fire = this.fireAtSite(p.site);
    if (!fire) return false;
    if (!fire.lit && !(p.knowledge.levelOf('fire') >= 3 && p.carried >= FIRE_RELIGHT_WOOD)) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = fire.x + d.x;
      const ay = fire.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: hit.target.x, y: hit.target.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toFire';
      if (path.length === 0) this.arriveFire(p);
      return true;
    }
    return false;
  }

  /** Arrived at the fire: relight it if it went out and I
   * know fire and carry wood, then warm up beside it — or
   * bake, if there is flour to bake and I know how. */
  private arriveFire(p: Person): void {
    const fire = this.fireAt(p.x, p.y, 2);
    if (fire && !fire.lit && p.knowledge.levelOf('fire') >= 3 && p.carried >= FIRE_RELIGHT_WOOD) {
      p.carried -= FIRE_RELIGHT_WOOD;
      fire.lit = true;
      fire.fuel = 10;
      this.version++;
    }
    if (
      fire &&
      fire.lit &&
      this.farm.granary(p.site).flour >= 1 &&
      (p.knowledge.levelOf('farming') >= 4 || p.knowledge.levelOf('cooking') >= 3)
    ) {
      p.state = 'bake';
      p.bakeLeft = BAKE_STEPS;
      return;
    }
    p.state = 'warm';
  }

  /** A lit fire within r tiles of (x, y), or null. */
  private fireAt(x: number, y: number, r: number): Fire | null {
    for (const f of this.fires) {
      if (Math.max(Math.abs(f.x - x), Math.abs(f.y - y)) <= r) return f;
    }
    return null;
  }

  private fireAtSite(site: number): Fire | null {
    return this.fires.find((f) => f.site === site) ?? null;
  }

  /** Eat one carried food unit. Bread first — it is already
   * cooked and restores the most hunger, no fire needed.
   * Beside a lit fire the meal is cooked: twice the hunger,
   * and cooking is learned by doing (3 cooked meals to
   * discover it, then practice). */
  private eatMeal(p: Person): void {
    if (p.bread > 0) {
      p.bread -= 1;
      // Special traits: a rat gets half as much again from
      // the same food, so they eat less often.
      p.needs.hunger = this.clampNeed(p.needs.hunger + BREAD_HUNGER * mealMul(p.special));
      return;
    }
    if (p.food <= 0) return;
    p.food -= 1;
    const nearFire = this.fireAt(p.x, p.y, 1);
    const cooked = !!nearFire && nearFire.lit;
    if (cooked) {
      const mult = 2 + skillLevel(p.skills.cooking) * 0.1;
      p.needs.hunger = this.clampNeed(p.needs.hunger + MEAL_HUNGER * mult * mealMul(p.special));
      p.cookedMeals++;
      this.gainSkill(p, 'cooking', 5);
      if (p.knowledge.levelOf('cooking') === 0) p.knowledge.observe('cooking');
      else if (p.cookedMeals >= 3 && p.knowledge.levelOf('cooking') < 3) p.knowledge.setLevel('cooking', 3);
      else p.knowledge.practice('cooking', 5);
    } else {
      p.needs.hunger = this.clampNeed(p.needs.hunger + MEAL_HUNGER * mealMul(p.special));
    }
  }

  // — Farming (Milestone 5) —

  /** Seeds in hand, both varieties. */
  private seedsTotal(p: Person): number {
    return p.seeds.wheat + p.seeds.barley;
  }

  /** Ground temperature 0..1 — warm ground grows crops,
   * freezing ground grows nothing. Stubs assume 0.5. */
  private tempAt(x: number, y: number): number {
    return this.w.temperatureAt ? this.w.temperatureAt(x, y) : 0.5;
  }

  /** Eat from the site granary: bread first (best food),
   * then raw grain. Only at home, only when hungry. Returns
   * true if the person ate and stays put this decision. */
  private eatStored(p: Person): boolean {
    if (p.needs.hunger >= 70) return false;
    if (Math.max(Math.abs(p.x - p.homeX), Math.abs(p.y - p.homeY)) > 4) return false;
    const g = this.farm.granary(p.site);
    if (g.bread >= 1) {
      this.farm.take(p.site, 'bread', 1);
      p.needs.hunger = this.clampNeed(p.needs.hunger + BREAD_HUNGER);
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (g.grain >= 1) {
      this.farm.take(p.site, 'grain', 1);
      p.needs.hunger = this.clampNeed(p.needs.hunger + MEAL_HUNGER);
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    return false;
  }

  /** Walk home to the doorstep (to store grain, rest, mill). */
  private goHome(p: Person): void {
    const path = this.findPath({ x: p.x, y: p.y }, { x: p.doorX, y: p.doorY }, 20000, p);
    p.target = { x: p.doorX, y: p.doorY };
    p.path = path ?? [];
    p.pathI = 0;
    p.state = 'toHome';
    if (p.path.length === 0) this.arriveHome(p);
  }

  /** A ripe field crop at this site, within reach of home. */
  private ripeFieldCrop(site: number): { x: number; y: number } | null {
    for (const t of this.farm.fieldTiles(site)) {
      const pl = this.w.plantAt(t.x, t.y);
      if (pl && pl.kind === 'crop' && pl.stage === 'mature') return { x: t.x, y: t.y };
    }
    return null;
  }

  /** Walk to a ripe field crop and harvest it. */
  private goHarvestField(p: Person): boolean {
    const crop = this.ripeFieldCrop(p.site);
    if (!crop) return false;
    if (Math.max(Math.abs(crop.x - p.homeX), Math.abs(crop.y - p.homeY)) > HOME_RADIUS + 6) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = crop.x + d.x;
      const ay = crop.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: crop.x, y: crop.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toCrop';
      if (path.length === 0) {
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
      }
      return true;
    }
    return false;
  }

  /** A field tile with no crop on it yet, at this site. */
  private unsownFieldTile(site: number): { x: number; y: number; variety: CropVariety } | null {
    for (const t of this.farm.fieldTiles(site)) {
      if (!this.w.plantAt(t.x, t.y)) return t;
    }
    return null;
  }

  /** Walk to the field to sow seed. */
  private goSow(p: Person): boolean {
    if (this.seedsTotal(p) <= 0) return false;
    const tile = this.unsownFieldTile(p.site);
    if (!tile) return false;
    const path = this.findPath({ x: p.x, y: p.y }, { x: tile.x, y: tile.y }, 20000, p);
    if (!path) return false;
    p.target = { x: tile.x, y: tile.y };
    p.path = path;
    p.pathI = 0;
    p.state = 'toField';
    if (path.length === 0) p.state = 'sow';
    return true;
  }

  /** Sow one seed on a field tile within 2 of the person.
   * Returns false when there is nothing left to sow. A field
   * has one variety — the seed sown matches the field. */
  private sowOne(p: Person): boolean {
    if (this.seedsTotal(p) <= 0) return false;
    if (!this.w.sowAt) return false;
    for (const t of this.farm.fieldTiles(p.site)) {
      if (Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)) > 2) continue;
      if (this.w.plantAt(t.x, t.y)) continue;
      if (t.variety === 'barley' && p.seeds.barley <= 0) continue;
      if (t.variety === 'wheat' && p.seeds.wheat <= 0) continue;
      const planted = this.w.sowAt(t.x, t.y, 'crop', { variety: t.variety, cultivated: true });
      if (!planted) continue;
      if (t.variety === 'barley') p.seeds.barley--;
      else p.seeds.wheat--;
      this.gainSkill(p, 'farming', 5);
      this.farmPractice(p, 5);
      this.version++;
      return true;
    }
    return false;
  }

  /** Practice the farming discovery (Discovered -> Practiced
   * -> Mastered) without duplicating the practice() guard. */
  private farmPractice(p: Person, xp: number): void {
    if (p.knowledge.levelOf('farming') >= 3) p.knowledge.practice('farming', xp);
  }

  /** Till a field near home and sow the first seeds in it.
   * Returns true when a field now exists at the site. */
  private startField(p: Person): boolean {
    if (this.farm.fieldsAt(p.site).length > 0) return false;
    if (this.seedsTotal(p) < FARM_SEEDS) return false;
    const spot = this.findFieldSpot(p.homeX, p.homeY, p.site);
    if (!spot) return false;
    const variety = p.seeds.barley >= p.seeds.wheat && p.seeds.barley > 0 ? 'barley' : 'wheat';
    this.farm.addField(p.site, spot, variety);
    // The first seeds go in at once — the experiment IS the
    // planting, not a promise to plant later.
    let sown = 0;
    for (const t of spot) {
      if (sown >= FARM_SEEDS) break;
      if (this.seedsTotal(p) <= 0) break;
      if (!this.w.sowAt) break;
      if (variety === 'barley' && p.seeds.barley <= 0) continue;
      if (variety === 'wheat' && p.seeds.wheat <= 0) continue;
      const planted = this.w.sowAt(t.x, t.y, 'crop', { variety, cultivated: true });
      if (!planted) continue;
      if (variety === 'barley') p.seeds.barley--;
      else p.seeds.wheat--;
      sown++;
    }
    this.gainSkill(p, 'farming', 10);
    this.farmPractice(p, 10);
    this.version++;
    // Walk there to sow the rest.
    if (this.seedsTotal(p) > 0) {
      const path = this.findPath({ x: p.x, y: p.y }, { x: spot[0].x, y: spot[0].y }, 20000, p);
      if (path) {
        p.target = { x: spot[0].x, y: spot[0].y };
        p.path = path;
        p.pathI = 0;
        p.state = 'toField';
        if (path.length === 0) p.state = 'sow';
        return true;
      }
    }
    return true;
  }

  /** A rectangle of tillable ground near home: grass or dirt,
   * walkable, no tree, no hut, no other field. Tried big to
   * small — a 5x3 field first, a 3x2 patch as a fallback.
   * And warm: a crop in freezing ground never matures
   * inside its 30-day life, so a farmer does not waste seed
   * on ground colder than 0.4 (the crop needs that warmth
   * to ripen in time). Temperature is smooth, so the rect's
   * centre stands in for the whole rect. */
  private findFieldSpot(hx: number, hy: number, site: number): Array<{ x: number; y: number }> | null {
    for (const [w, h] of FIELD_SIZES) {
      const cands: Array<{ x: number; y: number; score: number }> = [];
      for (let y = hy - 9; y <= hy + 9; y++) {
        for (let x = hx - 9; x <= hx + 9; x++) {
          let ok = true;
          for (let dy = 0; dy < h && ok; dy++) {
            for (let dx = 0; dx < w && ok; dx++) {
              const tx = x + dx;
              const ty = y + dy;
              const t = this.w.terrainAt(tx, ty);
              if (t !== 'grass' && t !== 'dirt') ok = false;
              else if (!this.walkable(tx, ty)) ok = false;
              else if (this.farm.fieldAt(tx, ty)) ok = false;
              else if (this.huts.some((ht) => Math.max(Math.abs(ht.x - tx), Math.abs(ht.y - ty)) <= 1)) ok = false;
            }
          }
          if (!ok) continue;
          const temp = this.tempAt(x + Math.floor(w / 2), y + Math.floor(h / 2));
          if (temp < 0.4) continue;
          const d = Math.max(Math.abs(x + w / 2 - hx), Math.abs(y + h / 2 - hy));
          cands.push({ x, y, score: -d + this.rng() * 2 + temp * 5 });
        }
      }
      if (cands.length === 0) continue;
      cands.sort((a, b) => b.score - a.score);
      const pick = cands[0];
      const tiles: Array<{ x: number; y: number }> = [];
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) tiles.push({ x: pick.x + dx, y: pick.y + dy });
      }
      return tiles;
    }
    return null;
  }

  /** Where the granary building stands: a walkable tile near
   * home, not on a hut, fire or field. */
  private findGranarySpot(site: number): void {
    const home = this.sites[site];
    if (!home) return;
    for (let r = 2; r <= 5; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = home.x + dx;
          const y = home.y + dy;
          if (!this.walkable(x, y)) continue;
          if (this.farm.fieldAt(x, y)) continue;
          this.farm.setGranarySpot(site, x, y);
          return;
        }
      }
    }
  }

  /** Walk to a spot near home and plant a fruit seed there.
   * The warmest of a dozen candidate spots wins: a tree in
   * freezing ground never grows at all, so a planter does
   * not waste a seed on it. One pathfind, to the winner. */
  private goPlantOrchard(p: Person): boolean {
    if (!p.fruitSeed || p.fruitSeed.n <= 0) return false;
    if (!this.w.sowAt) return false;
    let best: { x: number; y: number; temp: number } | null = null;
    for (let tries = 0; tries < 12; tries++) {
      const x = p.homeX + Math.floor(this.rng() * 13) - 6;
      const y = p.homeY + Math.floor(this.rng() * 13) - 6;
      if (!this.walkable(x, y)) continue;
      if (this.farm.fieldAt(x, y)) continue;
      if (this.farm.orchardAt(x, y)) continue;
      const pl = this.w.plantAt(x, y);
      if (pl && pl.kind === 'tree') continue;
      const temp = this.tempAt(x, y);
      if (temp < 0.15) continue;
      if (!best || temp > best.temp) best = { x, y, temp };
    }
    if (!best) return false;
    const path = this.findPath({ x: p.x, y: p.y }, { x: best.x, y: best.y }, 20000, p);
    if (!path) return false;
    p.target = { x: best.x, y: best.y };
    p.path = path;
    p.pathI = 0;
    p.state = 'toOrchard';
    if (path.length === 0) p.state = 'plantTree';
    return true;
  }

  /** Plant the carried fruit seed on the target tile. */
  private finishPlantTree(p: Person): void {
    if (!p.target || !p.fruitSeed || p.fruitSeed.n <= 0 || !this.w.sowAt) return;
    const planted = this.w.sowAt(p.target.x, p.target.y, 'tree', {
      species: p.fruitSeed.species as TreeSpecies,
      cultivated: true,
    });
    if (planted) {
      this.farm.plantOrchard(p.site, p.target.x, p.target.y, p.fruitSeed.species as TreeSpecies);
      p.fruitSeed.n--;
      if (p.fruitSeed.n <= 0) p.fruitSeed = null;
      this.gainSkill(p, 'farming', 10);
      this.farmPractice(p, 10);
      this.version++;
    }
    p.target = null;
  }

  /** A mature fruit tree fruiting right now, within r tiles. */
  private findFruitNear(x: number, y: number, r: number): { x: number; y: number } | null {
    const season = seasonOfDay(this.lastDay);
    for (let rad = 1; rad <= r; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const pl = this.w.plantAt(x + dx, y + dy);
          if (!pl || pl.kind !== 'tree' || pl.stage !== 'mature' || !pl.species) continue;
          if (FRUIT_SEASON[pl.species] !== season) continue;
          if ((pl.lastPickDay ?? 0) > 0 && this.lastDay - pl.lastPickDay < FRUIT_REGROW_DAYS) continue;
          return { x: x + dx, y: y + dy };
        }
      }
    }
    return null;
  }

  /** Walk to a fruiting tree and pick its fruit. */
  private goPickFruit(p: Person): boolean {
    if (!this.w.pickFruitAt) return false;
    const found = this.findFruitNear(p.x, p.y, FOOD_RADIUS);
    if (!found) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = found.x + d.x;
      const ay = found.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: found.x, y: found.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toFruit';
      if (path.length === 0) p.state = 'pickFruit';
      return true;
    }
    return false;
  }

  /** Pick the fruit off the target tree: food to eat, and a
   * seed to plant as an orchard tree. */
  private finishPickFruit(p: Person): void {
    if (!p.target || !this.w.pickFruitAt) return;
    const got = this.w.pickFruitAt(p.target.x, p.target.y);
    if (got) {
      p.food += got.food;
      if (!p.fruitSeed) p.fruitSeed = { species: got.species, n: 0 };
      if (p.fruitSeed.species === got.species) p.fruitSeed.n += FRUIT_SEEDS_PER_PICK;
      else if (p.fruitSeed.n === 0) p.fruitSeed = { species: got.species, n: FRUIT_SEEDS_PER_PICK };
      this.gainSkill(p, 'gathering', 5);
      p.target = null;
    }
  }

  /** Mill grain into flour at home: 2 grain in, 2 flour in
   * the granary. Hand-milling is slow work, not a machine. */
  private doMill(p: Person): boolean {
    if (p.knowledge.levelOf('farming') < 4) return false;
    if (this.farm.take(p.site, 'grain', MILL_GRAIN) < MILL_GRAIN) return false;
    this.farm.store(p.site, 'flour', MILL_GRAIN);
    this.gainSkill(p, 'farming', 5);
    this.farmPractice(p, 5);
    this.version++;
    return true;
  }

  /** Bake bread at the fire: 1 flour in, 1 bread in the
   * granary. Bread is the best food in the game so far. */
  private doBake(p: Person): boolean {
    const fire = this.fireAtSite(p.site);
    if (!fire || !fire.lit) return false;
    if (p.knowledge.levelOf('farming') < 4 && p.knowledge.levelOf('cooking') < 3) return false;
    if (this.farm.take(p.site, 'flour', 1) < 1) return false;
    this.farm.store(p.site, 'bread', 1);
    this.gainSkill(p, 'cooking', 10);
    this.farmPractice(p, 5);
    this.version++;
    return true;
  }

  // — Learning: observation and experimentation (Milestone 3) —

  /** How often this person tries an experiment, per
   * decision: curious, ambitious people try; cautious people
   * hold back. */
  private experimentRate(p: Person): number {
    // Special traits: a miracle-born person tries things
    // more often, a zombie less — the same rate the brain
    // already rolls against.
    // Mood changes the willingness to take intellectual risks.
    // Curious or hopeful people experiment more; fear, sadness and
    // stress make uncertain attempts less appealing.
    const moodFactor = p.attitude === 'curious' ? 1.35
      : p.attitude === 'hopeful' ? 1.15
      : p.attitude === 'afraid' ? 0.55
      : p.attitude === 'sad' ? 0.7
      : p.attitude === 'stressed' ? 0.65
      : p.attitude === 'angry' ? 0.85 : 1;
    const stressFactor = Math.max(0.35, 1 - (p.stress ?? 0) / 160);
    return Math.min(0.95, Math.max(
      0.05,
      ((p.traits.curiosity + p.traits.ambition) / 200) * (1 - p.traits.caution / 200),
    ) * moodFactor * stressFactor * learnRateMul(p.special));
  }

  /** Is any tile adjacent to the person this terrain? */
  private adjacentTerrain(p: Person, t: Terrain): boolean {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (this.w.terrainAt(p.x + dx, p.y + dy) === t) return true;
      }
    }
    return false;
  }

  /** Is a plant of this kind adjacent to the person (growing
   * or mature — a seed underfoot teaches nothing)? */
  private adjacentPlant(p: Person, kind: string): boolean {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const pl = this.w.plantAt(p.x + dx, p.y + dy);
        if (pl && pl.kind === kind && pl.stage !== 'seed' && pl.stage !== 'dead') return true;
      }
    }
    return false;
  }

  /** Within r tiles of home (Chebyshev). */
  private nearHome(p: Person, r: number): boolean {
    return Math.max(Math.abs(p.x - p.homeX), Math.abs(p.y - p.homeY)) <= r;
  }

  /** Chops to fell a tree with this person's tool. */
  private chopsFor(p: Person): number {
    return CHOPS_BY_TOOL[p.tool];
  }

  /** Wood this person can carry (strength helps). */
  private carryCap(p: Person): number {
    return MAX_CARRY + Math.floor(p.traits.strength / 25);
  }

  /** Observe or experiment while idle. Returns true if the
   * person stays put learning — they linger at the rock, or
   * with wood in hand, trying things, instead of walking
   * off to chop. */
  private tryLearn(p: Person): boolean {
    const fm = p.knowledge.levelOf('farming');
    const nearbyAnimals = this.w.animalsNear?.(p.x, p.y, 5) ?? [];
    const tracking = p.knowledge.levelOf('animal-tracking');
    const hunting = p.knowledge.levelOf('hunting');
    if (nearbyAnimals.some(a => a.alive && !a.domesticated)) {
      if (tracking === 0) { p.observeProg++; if (p.observeProg >= this.observeThreshold(p)) { p.knowledge.observe('animal-tracking'); p.observeProg=0; } p.state='idle'; p.wait=1; return true; }
      if (tracking <= 2 && this.rng() < this.experimentRate(p)) { this.runExperiment(p,'animal-tracking'); p.state='idle'; p.wait=1; return true; }
      if (tracking >= 3 && hunting === 0) { p.observeProg++; if (p.observeProg >= this.observeThreshold(p)) { p.knowledge.observe('hunting'); p.observeProg=0; } p.state='idle'; p.wait=1; return true; }
      if (tracking >= 3 && hunting <= 2 && this.rng() < this.experimentRate(p)) { this.runExperiment(p,'hunting'); p.state='idle'; p.wait=1; return true; }
    }
    const sameSpeciesHerd = nearbyAnimals.some(a => a.alive && !a.domesticated &&
      nearbyAnimals.filter(b => b.alive && !b.domesticated && b.species === a.species).length >= 2);
    const husbandry = p.knowledge.levelOf('animal-husbandry');
    if (sameSpeciesHerd && hunting >= 3 && husbandry === 0) {
      p.observeProg++; if (p.observeProg >= this.observeThreshold(p)) { p.knowledge.observe('animal-husbandry'); p.observeProg=0; }
      p.state='idle'; p.wait=1; return true;
    }
    if (sameSpeciesHerd && husbandry >= 1 && husbandry <= 2 && p.carried >= 1 && this.rng() < this.experimentRate(p)) {
      this.runExperiment(p,'animal-husbandry'); p.state='idle'; p.wait=1; return true;
    }
    const nearCrop = this.adjacentPlant(p, 'crop');
    // Farming: notice wild grain, then try planting seed.
    if (nearCrop && fm === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('farming');
        p.observeProg = 0;
      }
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (nearCrop && fm >= 1 && fm <= 2 && this.seedsTotal(p) >= FARM_SEEDS && this.nearHome(p, 6)) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'farming');
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    const sc = p.knowledge.levelOf('stone-cutting');
    const nearRock = this.adjacentTerrain(p, 'rock');
    // Stone cutting: notice sharp stones, then knap them.
    if (nearRock && sc === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('stone-cutting');
        p.observeProg = 0;
      }
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (nearRock && (sc === 1 || sc === 2)) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'stone-cutting');
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    // Wooden tools: carrying wood, knowing stone-cutting.
    const wt = p.knowledge.levelOf('wooden-tools');
    if (p.carried >= 2 && sc >= 3 && wt === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('wooden-tools');
        p.observeProg = 0;
      }
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (p.carried >= 2 && wt >= 1 && wt <= 2) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'wooden-tools');
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    // Fire: carrying wood, stone-cutting practiced.
    const fr = p.knowledge.levelOf('fire');
    if (p.carried >= FIRE_WOOD && sc >= 4 && fr === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('fire');
        p.observeProg = 0;
      }
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (p.carried >= FIRE_WOOD && fr >= 1 && fr <= 2) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'fire');
      p.state = 'idle'; p.wait = 1; return true;
    }
    const tm = p.knowledge.levelOf('tent-making');
    if (fr >= 3 && this.fireAtSite(p.site) && p.carried >= TENT_WOOD && tm === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) { p.knowledge.observe('tent-making'); p.observeProg = 0; }
      p.state = 'idle'; p.wait = 1; return true;
    }
    if (fr >= 3 && p.carried >= TENT_WOOD && tm >= 1 && tm <= 2) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'tent-making');
      p.state = 'idle'; p.wait = 1; return true;
    }
    // Mining: a deposit underfoot is worth noticing, then
    // trying — but only once stone tools are known.
    const mn = p.knowledge.levelOf('mining');
    const dep = this.nearDeposit(p);
    if (dep && sc >= 3 && mn === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('mining');
        p.observeProg = 0;
      }
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    if (dep && mn >= 1 && mn <= 2 && sc >= 3) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'mining');
      p.state = 'idle';
      p.wait = 1;
      return true;
    }
    // Smelting: at the furnace, with ore in hand or stored
    // and fire known. The furnace stands near home.
    const sm = p.knowledge.levelOf('smelting');
    const furnace = this.industry.furnaceAtSite(p.site);
    if (furnace && mn >= 3 && fr >= 3 && (this.oreTotal(p) > 0 || this.industry.totalOre(p.site) > 0) && this.nearHome(p, 8)) {
      if (sm === 0) {
        p.observeProg++;
        if (p.observeProg >= this.observeThreshold(p)) {
          p.knowledge.observe('smelting');
          p.observeProg = 0;
        }
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
      if (sm >= 1 && sm <= 2) {
        if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'smelting');
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
    }
    // Bronze: copper and tin ore together, smelting known.
    const br = p.knowledge.levelOf('bronze');
    if (furnace && sm >= 3 && this.hasOre(p, 'copper') && this.hasOre(p, 'tin') && this.nearHome(p, 8)) {
      if (br === 0) {
        p.observeProg++;
        if (p.observeProg >= this.observeThreshold(p)) {
          p.knowledge.observe('bronze');
          p.observeProg = 0;
        }
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
      if (br >= 1 && br <= 2) {
        if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'bronze');
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
    }
    // Iron smelting: iron ore in hand, smelting practiced.
    const ir = p.knowledge.levelOf('iron-smelting');
    if (furnace && sm >= 4 && this.hasOre(p, 'iron') && this.nearHome(p, 8)) {
      if (ir === 0) {
        p.observeProg++;
        if (p.observeProg >= this.observeThreshold(p)) {
          p.knowledge.observe('iron-smelting');
          p.observeProg = 0;
        }
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
      if (ir >= 1 && ir <= 2) {
        if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'iron-smelting');
        p.state = 'idle';
        p.wait = 1;
        return true;
      }
    }
    // Watercraft knowledge emerges only at a real shoreline. A person
    // must first notice and experiment with floating materials; only a
    // settlement with a completed dock can develop boatbuilding.
    const nearWater = this.adjacentTerrain(p, 'water') || this.adjacentTerrain(p, 'shallow');
    const floating = p.knowledge.levelOf('floating');
    if (nearWater && floating === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('floating');
        p.observeProg = 0;
      }
      p.state = 'idle'; p.wait = 1; return true;
    }
    if (nearWater && floating >= 1 && floating <= 2 && p.carried >= 1) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'floating');
      p.state = 'idle'; p.wait = 1; return true;
    }
    const hasDock = this.projects.some(q => q.site === p.site && q.kind === 'dock' && q.phase === 'completed');
    const boatbuilding = p.knowledge.levelOf('boatbuilding');
    if (hasDock && nearWater && floating >= 3 && p.knowledge.levelOf('wooden-tools') >= 3 && boatbuilding === 0) {
      p.observeProg++;
      if (p.observeProg >= this.observeThreshold(p)) {
        p.knowledge.observe('boatbuilding');
        p.observeProg = 0;
      }
      p.state = 'idle'; p.wait = 1; return true;
    }
    if (hasDock && nearWater && boatbuilding >= 1 && boatbuilding <= 2 && p.carried >= 4) {
      if (this.rng() < this.experimentRate(p)) this.runExperiment(p, 'boatbuilding');
      p.state = 'idle'; p.wait = 1; return true;
    }
    return false;
  }

  /** Steps of watching before an observation lands: curious
   * people notice faster (3 steps) than incurious ones (9). */
  /** Trade affinities (Valdrin V2): elves learn woodcraft
   * and gathering faster; humans learn farming, cooking
   * and metalcraft faster. Real XP multipliers, not labels. */
  /** Experience changes the person, not just a skill number. Repeated
   * work, experiments and study gradually develop intelligence. The
   * growth is slow, capped, and inherited by future children through
   * the normal genetic trait roll. */
  private developMind(p: Person, experience: number): void {
    if (experience <= 0) return;
    const curiosityFactor = 0.65 + p.traits.curiosity / 200;
    p.learningXp += experience * curiosityFactor;
    while (p.learningXp >= 100) {
      p.learningXp -= 100;
      p.traits.intelligence = Math.min(99, p.traits.intelligence + 1);
    }
  }

  private gainSkill(p: Person, id: SkillId, xp: number): void {
    // Special traits: a miracle-born person learns much
    // faster, a zombie slower — through the one skill path.
    const earned = Math.round(xp * (SKILL_AFFINITY[p.race][id] ?? 1) * learnRateMul(p.special));
    p.skills[id] += earned;
    this.developMind(p, earned * 0.75);
  }

  private observeThreshold(p: Person): number {
    // Elves notice faster: fewer observations to learn
    // (knowledge affinity, Valdrin V2).
    const base = Math.max(3, 10 - Math.floor(p.traits.curiosity / 15));
    const t = p.race === 'elf' ? Math.max(2, Math.round(base * 0.8)) : base;
    // Special traits: a miracle-born person clicks sooner,
    // a zombie later; a scarred teacher nearby takes one
    // observation off for everyone around them.
    return Math.max(2, t + observeDelta(p.special, this.nearScarOfDivinity(p)));
  }

  /** One real experiment attempt. Success grants the thing:
   * stone flakes (tool), a wooden axe (tool, costs 2 wood),
   * a campfire at the site (costs 5 wood), or a tilled field
   * with the first seeds in it (costs 3 seeds). Failure still
   * teaches toolmaking a little. */
  private runExperiment(p: Person, disc: string): { success: boolean; level: number } {
    if (disc === 'farming' && this.seedsTotal(p) < FARM_SEEDS) {
      return { success: false, level: p.knowledge.levelOf(disc) };
    }
    const res = p.knowledge.attempt(disc, p.traits, skillLevel(p.skills.toolmaking), this.rng);
    p.experimentsAttempted++;
    this.gainSkill(p, 'toolmaking', 5);
    this.developMind(p, res.success ? 12 : 3);
    if (!res.success) return res;
    // Special traits: practice lands harder for a
    // miracle-born person, lighter for a zombie.
    const prac = Math.round(10 * learnRateMul(p.special));
    if (disc === 'stone-cutting') {
      p.tool = 'stone';
      p.knowledge.practice('stone-cutting', prac);
    } else if (disc === 'wooden-tools') {
      p.tool = 'wood';
      p.carried = Math.max(0, p.carried - 2);
      this.gainSkill(p, 'toolmaking', 10);
      p.knowledge.practice('wooden-tools', prac);
    } else if (disc === 'fire') {
      this.buildFire(p);
      p.knowledge.practice('fire', prac);
    } else if (disc === 'tent-making') {
      p.carried = Math.max(0, p.carried - 1); p.knowledge.practice('tent-making', prac);
    } else if (disc === 'farming') {
      this.startField(p);
      p.knowledge.practice('farming', prac);
    } else if (disc === 'animal-tracking') {
      this.gainSkill(p, 'gathering', 8);
      p.knowledge.practice('animal-tracking', prac);
    } else if (disc === 'hunting') {
      this.gainSkill(p, 'gathering', 12);
      p.knowledge.practice('hunting', prac);
    } else if (disc === 'animal-husbandry') {
      p.carried = Math.max(0, p.carried - 1);
      p.knowledge.practice('animal-husbandry', prac);
    } else if (disc === 'mining') {
      p.knowledge.practice('mining', prac);
    } else if (disc === 'smelting') {
      p.knowledge.practice('smelting', prac);
    } else if (disc === 'bronze') {
      p.knowledge.practice('bronze', prac);
    } else if (disc === 'floating') {
      // A small piece of wood is the first buoyancy experiment.
      p.carried = Math.max(0, p.carried - 1);
      this.gainSkill(p, 'woodworking', 5);
      p.knowledge.practice('floating', prac);
    } else if (disc === 'boatbuilding') {
      // The first successful boatbuilding experiment consumes a
      // real bundle of timber; later civic work builds the vessel.
      p.carried = Math.max(0, p.carried - 4);
      this.gainSkill(p, 'woodworking', 10);
      p.knowledge.practice('boatbuilding', prac);
    } else if (disc === 'iron-smelting') {
      p.knowledge.practice('iron-smelting', prac);
    }
    return res;
  }

  /** Build a campfire near the site centre (5 wood). */
  private buildFire(p: Person): void {
    if (p.carried < FIRE_WOOD) return;
    for (let r = 1; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = p.homeX + dx;
          const y = p.homeY + dy;
          if (!this.walkable(x, y)) continue;
          p.carried -= FIRE_WOOD;
          this.fires.push({ id: this.nextFire++, x, y, site: p.site, fuel: FIRE_FUEL_START, lit: true, day: this.lastDay });
          tileSetAdd(this.fireTiles, x, y);
          this.version++;
          return;
        }
      }
    }
  }

  /** Campfires burn 1 fuel per game-hour while lit; at 0
   * the fire goes out (embers — someone who knows fire can
   * relight it with wood). */
  private burnFires(): void {
    for (const f of this.fires) {
      if (!f.lit) continue;
      f.fuel -= 1;
      if (f.fuel <= 0) {
        f.fuel = 0;
        f.lit = false;
        this.version++;
      }
    }
  }

  private arrive(p: Person): void {
    switch (p.state) {
      case 'toTree': {
        // Beside the tree: start chopping.
        p.state = 'chop';
        p.chopLeft = this.chopsFor(p);
        break;
      }
      case 'toHome': {
        this.arriveHome(p);
        break;
      }
      case 'toBuild': {
        p.state = 'build';
        p.buildLeft = this.buildStepsFor(p);
        break;
      }
      case 'toProject': { p.state='buildProject'; p.buildLeft=10; break; }
      case 'toAnimal': {
        const animal = p.target?.animalId === undefined ? null : this.w.animalsNear?.(p.x, p.y, 3).find(a => a.id === p.target!.animalId) ?? null;
        if (!animal) { p.target = null; this.decide(p); }
        else p.state = p.knowledge.levelOf('animal-husbandry') >= 3 && !animal.domesticated ? 'captureAnimal' : 'huntAnimal';
        break;
      }
      case 'toFood': {
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
        break;
      }
      case 'toWater': {
        p.state = 'drink';
        break;
      }
      case 'toRest': {
        p.state = 'rest';
        break;
      }
      case 'toFire': {
        this.arriveFire(p);
        break;
      }
      case 'toField': {
        p.state = 'sow';
        break;
      }
      case 'toCrop': {
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
        break;
      }
      case 'toFruit': {
        p.state = 'pickFruit';
        break;
      }
      case 'toOrchard': {
        p.state = 'plantTree';
        break;
      }
      case 'toDeposit': {
        if (!this.beginMine(p)) this.decide(p);
        break;
      }
      case 'toRock': {
        p.state = 'gatherStone';
        p.gatherLeft = STONE_STEPS;
        break;
      }
      case 'toFurnace': {
        this.arriveFurnace(p);
        break;
      }
      case 'walk': {
        p.state = p.militaryPost ? 'guard' : 'idle';
        if (p.wait <= 0) p.wait = 2;
        break;
      }
      case 'travel': {
        // Reached the end of a journey leg: board the ship,
        // settle in as a visitor, or finish the trip home.
        this.arriveJourney(p);
        break;
      }
      // 'buildWall' / 'buildCastle': the path ended beside
      // the tile — the step() countdown builds it; the
      // state stays as set.
      default:
        break;
    }
  }

  // — Industry (Milestone 6): mining, furnaces, smelting,
  // metal tools, professions —

  /** The deposit element name (Cu, Sn, Fe, C) this person
   * can mine as ore, or null for other elements. */
  private oreKindFor(element: string): OreKind | null {
    if (element === 'Cu') return 'copper';
    if (element === 'Sn') return 'tin';
    if (element === 'Fe') return 'iron';
    if (element === 'C') return 'coal';
    return null;
  }

  /** Ore this person carries, all kinds together. */
  private oreTotal(p: Person): number {
    return p.ore.copper + p.ore.tin + p.ore.iron + p.ore.coal;
  }

  /** Ore of a kind the person carries or the site has stored. */
  private hasOre(p: Person, kind: OreKind): boolean {
    if (p.ore[kind] > 0) return true;
    const key = (`ore${kind[0].toUpperCase()}${kind.slice(1)}`) as MetalStockKind;
    return this.industry.stock(p.site)[key] > 0;
  }

  /** A mineable deposit within 3 tiles of the person, or null. */
  private nearDeposit(p: Person): { element: string; remaining: number } | null {
    if (!this.w.depositAt) return null;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const dep = this.w.depositAt(p.x + dx, p.y + dy);
        if (dep && dep.remaining > 0 && this.oreKindFor(dep.element)) return dep;
      }
    }
    return null;
  }

  /** The nearest mineable deposit of a needed kind within
   * MINE_RADIUS of home, preferring copper, then tin, then
   * iron, then coal. Copper stops the search as soon as it
   * is found — nothing outranks it. */
  private findDepositNear(hx: number, hy: number): { x: number; y: number; element: string } | null {
    if (!this.w.depositAt) return null;
    const order: OreKind[] = ['copper', 'tin', 'iron', 'coal'];
    const byKind = new Map<OreKind, { x: number; y: number; element: string }>();
    for (let r = 1; r <= MINE_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const dep = this.w.depositAt(hx + dx, hy + dy);
          if (!dep || dep.remaining <= 0) continue;
          const kind = this.oreKindFor(dep.element);
          if (!kind || byKind.has(kind)) continue;
          byKind.set(kind, { x: hx + dx, y: hy + dy, element: dep.element });
        }
      }
      if (byKind.has('copper')) return byKind.get('copper')!;
    }
    for (const kind of order) {
      if (byKind.has(kind)) return byKind.get(kind)!;
    }
    return null;
  }

  /** Walk to a deposit and start mining it. */
  private goMine(p: Person): boolean {
    const dep = this.findDepositNear(p.homeX, p.homeY);
    if (!dep) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = dep.x + d.x;
      const ay = dep.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: dep.x, y: dep.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toDeposit';
      if (path.length === 0) this.beginMine(p);
      return true;
    }
    return false;
  }

  /** Start mining the deposit in p.target (called on
   * arrival beside it, or immediately when already there). */
  private beginMine(p: Person): boolean {
    if (!p.target || !this.w.depositAt) return false;
    const dep = this.w.depositAt(p.target.x, p.target.y);
    if (!dep || dep.remaining <= 0 || !this.oreKindFor(dep.element)) return false;
    p.state = 'mine';
    p.mineLeft = MINE_STEPS_BY_PICK[p.pick];
    return true;
  }

  /** One unit of ore comes out of the deposit. */
  private finishMineUnit(p: Person): void {
    if (!p.target || !this.w.mineAt) {
      this.decide(p);
      return;
    }
    const res = this.w.mineAt(p.target.x, p.target.y, 1);
    if (res.element && res.extracted > 0) {
      const kind = this.oreKindFor(res.element);
      if (kind) p.ore[kind] += res.extracted;
      this.gainSkill(p, 'mining', 25);
      p.knowledge.practice('mining', 10);
      // Wages (Valdrin V3): a mined unit of ore is a unit
      // of mining work.
      p.workDone.mining++;
    }
    const dep = this.w.depositAt ? this.w.depositAt(p.target.x, p.target.y) : null;
    if (this.oreTotal(p) >= ORE_CAP || !dep || dep.remaining <= 0) {
      p.target = null;
      this.goHome(p);
      return;
    }
    p.mineLeft = MINE_STEPS_BY_PICK[p.pick];
  }

  /** Walk to rock terrain and gather stone for the furnace. */
  private goGatherStone(p: Person): boolean {
    for (let r = 1; r <= ROCK_RADIUS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = p.homeX + dx;
          const y = p.homeY + dy;
          if (this.w.terrainAt(x, y) !== 'rock') continue;
          const path = this.findPath({ x: p.x, y: p.y }, { x, y }, 20000, p);
          if (!path) continue;
          p.target = { x, y };
          p.path = path;
          p.pathI = 0;
          p.state = 'toRock';
          if (path.length === 0) {
            p.state = 'gatherStone';
            p.gatherLeft = STONE_STEPS;
          }
          return true;
        }
      }
    }
    return false;
  }

  /** Stone comes off the rock: 2 per gather, cap 10. */
  private finishGatherStone(p: Person): void {
    p.stone = Math.min(STONE_CAP, p.stone + STONE_PER_GATHER);
    if(this.assignedProject(p)&&p.stone>=STONE_PER_GATHER){this.goHome(p);return;}
    if (p.stone >= STONE_CAP) {
      this.decide(p);
      return;
    }
    p.gatherLeft = STONE_STEPS;
  }

  /** A furnace spot: walkable ground near home, not a field
   * or the granary spot, and not a tree. */
  private findFurnaceSpot(site: number): { x: number; y: number } | null {
    const home = this.sites[site];
    if (!home) return null;
    const gran = this.farm.granarySpot(site);
    for (let r = 2; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = home.x + dx;
          const y = home.y + dy;
          if (!this.walkable(x, y)) continue;
          if (this.farm.fieldAt(x, y)) continue;
          if (gran && gran.x === x && gran.y === y) continue;
          return { x, y };
        }
      }
    }
    return null;
  }

  /** Can this person build a furnace now? Fire and mining
   * known, stone and wood in hand, no furnace at the site. */
  private canBuildFurnace(p: Person): boolean {
    return (
      p.knowledge.levelOf('fire') >= 3 &&
      p.knowledge.levelOf('mining') >= 3 &&
      !this.industry.furnaceAtSite(p.site) &&
      p.stone >= FURNACE_STONE &&
      p.carried >= FURNACE_WOOD
    );
  }

  /** Start building a furnace at the site. */
  private buildFurnace(p: Person): boolean {
    if (!this.canBuildFurnace(p)) return false;
    if (!this.findFurnaceSpot(p.site)) return false;
    p.state = 'buildFurnace';
    p.buildLeft = 3;
    return true;
  }

  /** The furnace is built: stone and wood are spent, the
   * furnace stands. */
  private finishBuildFurnace(p: Person): void {
    if (!this.canBuildFurnace(p)) return;
    const spot = this.findFurnaceSpot(p.site);
    if (!spot) return;
    p.stone -= FURNACE_STONE;
    p.carried -= FURNACE_WOOD;
    this.industry.addFurnace(p.site, spot.x, spot.y);
    tileSetAdd(this.furnaceTiles, spot.x, spot.y);
    p.knowledge.practice('smelting', 5);
    this.version++;
  }

  /** Walk to the site furnace for a smelt or a tool. */
  private goFurnace(p: Person, errand: 'smelt' | 'tool'): boolean {
    const f = this.industry.furnaceAtSite(p.site);
    if (!f) return false;
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = f.x + d.x;
      const ay = f.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: f.x, y: f.y };
      p.path = path;
      p.pathI = 0;
      p.furnaceErrand = errand;
      p.state = 'toFurnace';
      if (path.length === 0) this.arriveFurnace(p);
      return true;
    }
    return false;
  }

  /** Beside the furnace: smelt a load, or make a tool. */
  private arriveFurnace(p: Person): void {
    if (p.furnaceErrand === 'tool') {
      p.state = 'makeTool';
      p.makeLeft = 2;
    } else {
      p.state = 'smelt';
    }
    p.furnaceErrand = null;
  }

  /** Which smelt this person would load, by what the store
   * holds and what they know: iron first (when the hot fuel
   * is there), then bronze, copper, tin — charcoal last,
   * only when iron ore is waiting for a hot fire. */
  private smeltJobFor(p: Person): SmeltKind | null {
    const stock = this.industry.stock(p.site);
    if (p.knowledge.levelOf('iron-smelting') >= 3 && stock.oreIron > 0 && stock.charcoal >= 4) return 'iron';
    if (p.knowledge.levelOf('bronze') >= 3 && stock.oreCopper > 0 && stock.oreTin > 0) return 'bronze';
    if (p.knowledge.levelOf('smelting') >= 3 && stock.oreCopper > 0) return 'copper';
    if (p.knowledge.levelOf('smelting') >= 3 && stock.oreTin > 0) return 'tin';
    if (p.knowledge.levelOf('smelting') >= 3 && stock.charcoal < 2 && stock.oreIron > 0 && p.carried >= 4) return 'charcoal';
    return null;
  }

  /** Which tool this person would make: the best metal tier
   * the store holds an ingot for and they know, when their
   * axe or pick is behind that tier. Picks first — the mine
   * needs them more than the forest does. */
  private toolJobFor(p: Person): { kind: 'axe' | 'pick'; tier: 'copper' | 'bronze' | 'iron' } | null {
    const stock = this.industry.stock(p.site);
    let best: 'copper' | 'bronze' | 'iron' | null = null;
    if (p.knowledge.levelOf('iron-smelting') >= 3 && stock.iron > 0) best = 'iron';
    else if (p.knowledge.levelOf('bronze') >= 3 && stock.bronze > 0) best = 'bronze';
    else if (p.knowledge.levelOf('smelting') >= 3 && stock.copper > 0) best = 'copper';
    if (!best) return null;
    if (p.knowledge.levelOf('mining') >= 3 && TOOL_TIER[p.pick] < TOOL_TIER[best]) return { kind: 'pick', tier: best };
    if (TOOL_TIER[p.tool] < TOOL_TIER[best]) return { kind: 'axe', tier: best };
    return null;
  }

  /** Load a smelt job into the furnace (the real load path
   * — the probe hook calls this directly, the brain calls
   * it after walking to the furnace). Fuel first (the whole
   * job's hours; hot fuel for iron), then the ore. Returns
   * true when a job started. */
  private loadSmelt(p: Person, f: Furnace, kind: SmeltKind): boolean {
    const r = SMELT_RECIPES[kind];
    if (kind === 'charcoal' && p.carried < r.chargeWood) return false;
    const need = r.hours;
    const hotOnly = r.needsHot;
    let loaded = 0;
    if (!hotOnly && p.carried > 0) {
      const wood = Math.min(p.carried, need);
      p.carried -= wood;
      loaded += this.industry.addFuel(f, 'wood', wood);
    }
    if (loaded < need) {
      const ch = this.industry.take(p.site, 'charcoal', Math.ceil((need - loaded) / 3));
      if (ch > 0) loaded += this.industry.addFuel(f, 'charcoal', ch);
    }
    if (loaded < need) {
      const coal = this.industry.take(p.site, 'oreCoal', Math.ceil((need - loaded) / 3));
      if (coal > 0) loaded += this.industry.addFuel(f, 'coal', coal);
    }
    if (loaded < need) return false;
    for (const [ore, n] of Object.entries(r.ore) as Array<[OreKind, number]>) {
      const key = (`ore${ore[0].toUpperCase()}${ore.slice(1)}`) as MetalStockKind;
      if (this.industry.stock(p.site)[key] < n) return false;
    }
    if (kind === 'charcoal') p.carried -= r.chargeWood;
    const res = this.industry.loadJob(f, kind, p.id);
    if (!res.ok) return false;
    this.gainSkill(p, 'smelting', 10);
    p.knowledge.practice('smelting', 10);
    return true;
  }

  /** One step beside the furnace: refuel a stalled job, or
   * load a new one. Returns true when it sent the person
   * off to do something else itself (chop wood for fuel);
   * false when the brain should pick the next job. */
  private doSmeltStep(p: Person): boolean {
    const f = this.industry.furnaceAtSite(p.site);
    if (!f) return false;
    // A stalled job: feed it from stored charcoal and coal
    // ore first (a hot job takes hot fuel only), then from
    // carried wood.
    if (this.industry.jobStalled(f)) {
      const hotOnly = !!f.job && SMELT_RECIPES[f.job.kind].needsHot;
      const need = f.job ? f.job.stepsLeft : 0;
      let loaded = 0;
      if (loaded < need) {
        const ch = this.industry.take(p.site, 'charcoal', Math.ceil((need - loaded) / 3));
        if (ch > 0) loaded += this.industry.addFuel(f, 'charcoal', ch);
      }
      if (loaded < need) {
        const coal = this.industry.take(p.site, 'oreCoal', Math.ceil((need - loaded) / 3));
        if (coal > 0) loaded += this.industry.addFuel(f, 'coal', coal);
      }
      if (!hotOnly && loaded < need && p.carried > 0) {
        const wood = Math.min(p.carried, need - loaded);
        p.carried -= wood;
        loaded += this.industry.addFuel(f, 'wood', wood);
      }
      if (loaded <= 0) {
        // Nothing to feed it with: go chop wood.
        this.pickTree(p);
        return true;
      }
      return false;
    }
    // No job running: load the best one the store supports.
    const kind = this.smeltJobFor(p);
    if (!kind) return false;
    if (!this.loadSmelt(p, f, kind)) {
      // The ore is there but the fuel is not: go chop wood.
      this.pickTree(p);
      return true;
    }
    return false;
  }

  /** Make the tool this person needs, at the furnace. */
  private doMakeTool(p: Person): void {
    const job = this.toolJobFor(p);
    if (!job) return;
    if (this.industry.take(p.site, job.tier, TOOL_INGOT_COST) < TOOL_INGOT_COST) return;
    if (job.kind === 'pick') {
      p.pick = job.tier;
      p.pickWear = PICK_DURABILITY[job.tier];
    } else {
      p.tool = job.tier;
      p.toolWear = TOOL_DURABILITY[job.tier];
    }
    this.gainSkill(p, 'smithing', 25);
    const disc = job.tier === 'bronze' ? 'bronze' : job.tier === 'iron' ? 'iron-smelting' : 'smelting';
    p.knowledge.practice(disc, 10);
    p.knowledge.practice('toolmaking', 5);
    // Wages (Valdrin V3): a finished tool is a unit of
    // smithing work.
    p.workDone.smithing++;
  }

  /** One game-hour of heat for every furnace; the loader
   * earns smelting practice when their job completes. */
  private tickFurnaces(): void {
    for (const f of this.industry.furnaces) {
      const kind = f.job?.kind ?? null;
      const loaderId = this.industry.tickHour(f);
      if (loaderId !== null && kind) {
        const loader = this.people.find((q) => q.id === loaderId);
        if (loader) {
          this.gainSkill(loader, 'smelting', 10);
          const disc = kind === 'bronze' ? 'bronze' : kind === 'iron' ? 'iron-smelting' : 'smelting';
          loader.knowledge.practice(disc, 10);
          // Wages (Valdrin V3): a finished smelt is a unit
          // of smithing work.
          loader.workDone.smithing++;
        }
        this.version++;
      }
    }
  }

  /** Advance every furnace by n game-hours (probe only):
   * the same tickHour the frame loop runs, just faster. */
  advanceFurnaceHours(n: number): void {
    for (let i = 0; i < Math.max(0, Math.floor(n)); i++) this.tickFurnaces();
  }

  /** The best non-metal tool this person actually knows
   * how to make: a wooden axe if they know wooden tools,
   * stone flakes if they know stone-cutting, bare hands
   * otherwise. A worn-out metal tool falls back to this. */
  private fallbackTool(p: Person): Tool {
    if (p.knowledge.levelOf('wooden-tools') >= 3) return 'wood';
    if (p.knowledge.levelOf('stone-cutting') >= 3) return 'stone';
    return 'none';
  }

  /** This person's profession: the skill they have
   * practiced most, once it reaches level 1. Professions
   * emerge from practice, never from assignment. */
  professionOf(p: Person): string {
    const names: Record<SkillId, string> = {
      gathering: 'Gatherer',
      woodworking: 'Woodworker',
      toolmaking: 'Toolmaker',
      cooking: 'Cook',
      farming: 'Farmer',
      mining: 'Miner',
      smelting: 'Smelter',
      smithing: 'Blacksmith',
    };
    let best: SkillId | null = null;
    let bestLevel = 0;
    for (const sid of SKILL_IDS) {
      const lv = skillLevel(p.skills[sid]);
      if (lv > bestLevel) {
        bestLevel = lv;
        best = sid;
      }
    }
    return best && bestLevel >= 1 ? names[best] : 'Settler';
  }

  /** Wander: pick a random walkable spot near home, walk
   * there, and stand around for a while. This is what makes
   * the site look lived-in between jobs — people drift to
   * different spots at different times instead of marching
   * straight from tree to hut and back. */
  private wander(p: Person): boolean {
    const spot = this.nearWalkable(
      p.homeX + Math.floor(this.rng() * 17) - 8,
      p.homeY + Math.floor(this.rng() * 17) - 8,
      4,
    );
    if (!spot) return false;
    const path = this.findPath({ x: p.x, y: p.y }, spot, 20000, p);
    if (!path || path.length === 0) return false;
    p.path = path;
    p.pathI = 0;
    p.state = 'walk';
    p.target = { x: spot.x, y: spot.y };
    p.wait = 4 + Math.floor(this.rng() * 7);
    return true;
  }

  private arriveHome(p: Person): void {
    if (this.deliverProjectMaterials(p)) { p.state='idle'; p.wait=1; return; }
    // Ore goes into the site metal store — the furnace
    // draws on it, and the map overlay reads it.
    let storedOre = 0;
    for (const kind of ['copper', 'tin', 'iron', 'coal'] as const) {
      if (p.ore[kind] > 0) {
        const key = (`ore${kind[0].toUpperCase()}${kind.slice(1)}`) as MetalStockKind;
        this.industry.store(p.site, key, p.ore[kind]);
        storedOre += p.ore[kind];
        p.ore[kind] = 0;
      }
    }
    if (storedOre > 0) this.version++;
    // The harvest goes into the granary first — a granary
    // appears at the site the first time grain is stored.
    if (p.grain > 0) {
      this.farm.store(p.site, 'grain', p.grain);
      p.grain = 0;
      if (!this.farm.granarySpot(p.site)) this.findGranarySpot(p.site);
      this.version++;
    }
    const tentReady = p.knowledge.levelOf('tent-making') >= 3 && this.tentsAt(p.site) < TENTS_PER_SITE && p.carried >= TENT_WOOD;
    const houseReady = this.canBuildPermanentHouse(p) && this.hutsAt(p.site) < HUTS_PER_SITE && p.carried >= HUT_WOOD && p.stone >= HUT_STONE;
    if (tentReady || houseReady) {
      const tent = tentReady;
      const spot = this.findHutSpot(p.homeX, p.homeY, p.site);
      const approach = spot ? this.adjacentWalkable(spot.x, spot.y) : null;
      const path = spot && approach ? this.findPath({ x: p.x, y: p.y }, approach, 20000, p) : null;
      if (spot && approach && path) {
        p.target = { x: spot.x, y: spot.y, flip: spot.flip, ...(tent ? { tent: true } : {}) };
        p.path = path; p.pathI = 0; p.state = path.length > 0 ? 'toBuild' : 'build';
        p.buildLeft = path.length > 0 ? 0 : this.buildStepsFor(p);
        if (path.length === 0) p.wait = 0;
      } else { p.target = null; p.state = 'idle'; p.wait = 8; }
    } else if (p.carried >= this.carryCap(p)) {
      // Hands full and nowhere to build: rest at home until
      // the site grows (or a new site opens).
      p.state = 'idle';
      p.wait = 10;
    } else {
      // Back home: decide what the person needs next — the
      // brain runs here, not a fixed return to the trees.
      this.decide(p);
    }
  }

  /** Pick an unclaimed tree within HOME_RADIUS of home,
   * walk to a tile beside it, and chop. Several people
   * working at once must not all take the same tree and
   * the same path: the pick is random among the ~6 nearest
   * unclaimed trees, and the approach tile is shuffled. */
  private pickTree(p: Person): void {
    const cands: Array<{ x: number; y: number }> = [];
    for (let r = 1; r <= HOME_RADIUS && cands.length < 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = p.homeX + dx;
          const ty = p.homeY + dy;
          const pl = this.w.plantAt(tx, ty);
          if (!pl || pl.kind !== 'tree' || pl.stage === 'seed' || pl.stage === 'dead') continue;
          if (this.claimed.has(key(tx, ty))) continue;
          cands.push({ x: tx, y: ty });
        }
      }
    }
    // Random among the nearest few, not the single nearest —
    // that is what sent everyone to the same tree in a line.
    // (Candidates arrive in ring order, nearest first, so
    // trimming to 8 keeps the walks short.)
    const near = cands.slice(0, 8);
    for (let i = near.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [near[i], near[j]] = [near[j], near[i]];
    }
    // One shared BFS frontier for the whole pick (same
    // start, same walker, world unchanged within the call):
    // a fresh capped BFS per attempt re-explored the same
    // region up to 32 times when the trees sat across a
    // river. See findFirstApproachShared.
    const bfs = this.newSharedBfs({ x: p.x, y: p.y }, p);
    for (const { x: tx, y: ty } of near) {
      // A walkable tile beside the tree to chop from, in a
      // shuffled order so two people at one tree approach
      // from different sides.
      const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
      for (let i = dirs.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
      }
      const targets: Array<{ x: number; y: number }> = [];
      for (const d of dirs) {
        const ax = tx + d.x;
        const ay = ty + d.y;
        if (!this.walkable(ax, ay)) continue;
        targets.push({ x: ax, y: ay });
      }
      const hit = this.findFirstApproachShared(targets, bfs);
      if (!hit) continue;
      this.claimed.set(key(tx, ty), p.id);
      p.target = { x: tx, y: ty };
      p.path = hit.path;
      p.pathI = 0;
      p.state = 'toTree';
      if (hit.path.length === 0) {
        p.state = 'chop';
        p.chopLeft = this.chopsFor(p);
      }
      return;
    }
    // No tree in reach — the patch is worked out (it regrows
    // through the sim). Wander nearby and try again later.
    const spot = this.nearWalkable(p.homeX + Math.floor(this.rng() * 11) - 5, p.homeY + Math.floor(this.rng() * 11) - 5, 4);
    if (spot) {
      const hit = this.findFirstApproachShared([spot], bfs);
      if (hit && hit.path.length > 0) {
        p.path = hit.path;
        p.pathI = 0;
        p.state = 'walk';
        p.wait = 6;
        return;
      }
    }
    p.state = 'idle';
    p.wait = 8;
  }

  private finishChop(p: Person): void {
    if (p.target) {
      this.claimed.delete(key(p.target.x, p.target.y));
      const yld = this.w.harvestAt(p.target.x, p.target.y);
      if (yld) {
        // A skilled woodworker wastes less wood, and a
        // strong swing splits the trunk cleanly (+1).
        const bonus = skillLevel(p.skills.woodworking) + (p.traits.strength >= 70 ? 1 : 0);
        p.carried = Math.min(this.carryCap(p), p.carried + yld.wood + bonus);
        this.gainSkill(p, 'woodworking', 10);
        p.knowledge.practice('wooden-tools', 5);
        // Wages (Valdrin V3): a felled tree is a unit of
        // wood work, paid by the realm.
        p.workDone.wood++;
      }
      p.target = null;
    }
    p.state = (this.assignedProject(p) ? p.carried >= 5 : p.carried >= HUT_WOOD) ? 'toHome' : 'toTree';
    if (p.state === 'toHome') {
      // Walk home to this person's own doorstep, not the
      // site centre — that is what bunched everyone onto
      // one tile.
      const path = this.findPath({ x: p.x, y: p.y }, { x: p.doorX, y: p.doorY }, 20000, p);
      p.path = path ?? [];
      p.pathI = 0;
      if (p.path.length === 0) this.arriveHome(p);
    }
  }

  /** Pick an edible plant within FOOD_RADIUS of the person
   * and walk to a tile beside it to gather. Returns false
   * if nothing edible is in reach. */
  private pickFood(p: Person): boolean {
    const found = this.findFoodNear(p.x, p.y, FOOD_RADIUS);
    if (!found) {
      p.state = 'idle';
      p.wait = 8;
      return false;
    }
    const dirs = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    const targets: Array<{ x: number; y: number }> = [];
    for (const d of dirs) {
      const ax = found.x + d.x;
      const ay = found.y + d.y;
      if (!this.walkable(ax, ay)) continue;
      targets.push({ x: ax, y: ay });
    }
    const hit = this.findFirstApproach({ x: p.x, y: p.y }, targets, 20000, p, { seen: null });
    if (hit) {
      const path = hit.path;
      p.target = { x: found.x, y: found.y };
      p.path = path;
      p.pathI = 0;
      p.state = 'toFood';
      if (path.length === 0) {
        p.state = 'gather';
        p.gatherLeft = GATHER_STEPS_BY_TOOL[p.tool];
      }
      return true;
    }
    p.state = 'idle';
    p.wait = 8;
    return false;
  }

  /** Pick water within WATER_RADIUS of home and walk to a
   * tile beside it to drink. Returns false if there is no
   * water in reach. */
  private pickWater(p: Person): boolean {
    return this.goDrink(p);
  }

  private finishGather(p: Person): void {
    if (p.target) {
      const yld = this.w.harvestAt(p.target.x, p.target.y);
      if (yld) {
        if (yld.kind === 'crop') {
          // Grain, not berries: a field crop goes home as
          // grain for the granary; a wild crop is eaten as
          // food. Either way the harvester keeps seeds to
          // plant — that is how farming spreads.
          const bonus = skillLevel(p.skills.gathering);
          const variety = yld.variety ?? 'wheat';
          if (this.farm.fieldAt(p.target.x, p.target.y)) {
            p.grain += yld.food + bonus;
            this.gainSkill(p, 'farming', 10);
            this.farmPractice(p, 10);
            // Wages (Valdrin V3): a harvested field crop
            // is a unit of farming work.
            p.workDone.farming++;
          } else {
            p.food += yld.food + bonus;
          }
          if (variety === 'barley') p.seeds.barley += SEEDS_PER_HARVEST;
          else p.seeds.wheat += SEEDS_PER_HARVEST;
          this.gainSkill(p, 'gathering', 10);
        } else {
          // A skilled gatherer finds more food on the plant.
          p.food += yld.food + skillLevel(p.skills.gathering);
          this.gainSkill(p, 'gathering', 10);
        }
      }
      p.target = null;
    }
    // Fed enough to carry on, or still hungry: decide.
    this.decide(p);
  }

  /** Build steps for a hut: metal tools raise a house
   * faster — copper or bronze in two steps, iron in one. */
  private buildStepsFor(p: Person): number { return p.target?.tent ? TENT_BUILD_STEPS : BUILD_STEPS; }

  private finishBuild(p: Person): void {
    let filled = false;
    const isTent = !!p.target?.tent;
    const spot = p.target && this.walkable(p.target.x, p.target.y)
      ? { x: p.target.x, y: p.target.y, flip: !!p.target.flip }
      : null;
    if (spot && isTent && (p.knowledge.levelOf('tent-making') < 3 || p.carried < TENT_WOOD || this.tentsAt(p.site) >= TENTS_PER_SITE)) {
      p.target = null; p.state = 'idle'; p.wait = 8; return;
    }
    if (spot && !isTent && (!this.canBuildPermanentHouse(p) || p.carried < HUT_WOOD || p.stone < HUT_STONE || this.hutsAt(p.site) >= HUTS_PER_SITE)) {
      p.target = null; p.state = 'idle'; p.wait = 8; return;
    }
    if (spot && isTent) {
      this.tents.push({ id: this.nextTent++, x: spot.x, y: spot.y, site: p.site, flip: spot.flip });
      tileSetAdd(this.tentTiles, spot.x, spot.y); this.version++;
      p.carried = Math.max(0, p.carried - TENT_WOOD); p.target = null; this.decide(p); return;
    }
    if (spot) {
      // A town clears the ground it builds on: a bush or
      // flower under the hut is harvested away.
      const pl = this.w.plantAt(spot.x, spot.y);
      if (pl && pl.kind !== 'tree') this.w.harvestAt(spot.x, spot.y);
      this.huts.push({
        id: this.nextHut++,
        x: spot.x,
        y: spot.y,
        site: p.site,
        flip: spot.flip,
        // A bronze or iron tool builds a stone-and-timber
        // house instead of a log hut.
        sturdy: p.tool === 'bronze' || p.tool === 'iron',
      });
      tileSetAdd(this.hutTiles, spot.x, spot.y);
      // The ground under the new building wears to dirt
      // (Valdrin V1 scars): the hut tile and its four
      // neighbours, worn in over the next two days. A hut
      // rebuilt on a healing scar re-wears it.
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const k = `${spot.x + dx},${spot.y + dy}`;
        const ex = this.scars.get(k);
        if (ex) ex.goneDay = null;
        else this.scars.set(k, { builtDay: this.lastDay, goneDay: null });
      }
      this.version++;
      p.carried = Math.max(0, p.carried - HUT_WOOD);
      p.stone = Math.max(0, p.stone - HUT_STONE);
      p.target = null;
      // A full site moves the tribe on (siteFull walks them
      // to the new site) — do not decide over that move. But
      // if no new site could be found, the tribe stays: the
      // builder must decide something else, or they build a
      // hut every step at the same full site forever.
      filled = this.hutsAt(p.site) >= HUTS_PER_SITE;
      const moved = filled ? this.siteFull(p.site) : false;
      if (filled && !moved) {
        p.state = 'idle';
        p.wait = 10;
        return;
      }
    } else {
      // The chosen site became invalid: keep the wood for another attempt.
      p.target = null;
      p.state = 'idle';
      p.wait = 10;
      return;
    }
    // Hut built: decide what the person needs next.
    if (!filled) this.decide(p);
  }

  /** A free spot for a hut near a site centre. The old ring
   * scan returned the first spot in fixed dx/dy order, so
   * every hut landed at the same relative offsets — perfect
   * rows. Now: gather the candidates in radius 2..9, score
   * them for clustering near this site's existing huts (a
   * village grows around its first huts, with irregular
   * gaps), and pick randomly among the best — never a grid. */
  private findHutSpot(hx: number, hy: number, site: number): { x: number; y: number; flip: boolean } | null {
    const cands: Array<{ x: number; y: number; score: number }> = [];
    for (let r = 2; r <= 9; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = hx + dx;
          const y = hy + dy;
          if (!this.walkable(x, y)) continue;
          const pl = this.w.plantAt(x, y);
          if (pl && pl.kind === 'tree') continue;
          if (this.huts.some((h) => Math.max(Math.abs(h.x - x), Math.abs(h.y - y)) <= 1)) continue;
          // Never a third hut in a row: skip a spot that is
          // collinear with any two huts already at this site
          // (same row, column or diagonal). The jitter alone
          // only makes rows unlikely — this makes them
          // impossible.
          let inRow = false;
          const mine = this.huts.filter((h) => h.site === site);
          for (let i = 0; i < mine.length && !inRow; i++) {
            for (let j = i + 1; j < mine.length && !inRow; j++) {
              const a = mine[i], b = mine[j];
              if ((b.x - a.x) * (y - a.y) === (b.y - a.y) * (x - a.x)) inRow = true;
            }
          }
          if (inRow) continue;
          // Cluster near an existing hut of this site (within
          // 4 tiles), but not at a fixed distance from it —
          // the jitter below is what breaks the rows.
          let near = 0;
          for (const h of this.huts) {
            if (h.site !== site) continue;
            const d = Math.max(Math.abs(h.x - x), Math.abs(h.y - y));
            if (d <= 4) near = Math.max(near, 5 - d);
          }
          cands.push({ x, y, score: near * 2 - r * 0.15 + this.rng() * 1.6 });
        }
      }
    }
    if (cands.length === 0) return null;
    cands.sort((a, b) => b.score - a.score);
    const top = cands.slice(0, Math.min(6, cands.length));
    const pick = top[Math.floor(this.rng() * top.length)];
    return { x: pick.x, y: pick.y, flip: this.rng() < 0.5 };
  }

  private hutsAt(site: number): number {
    let n = 0; for (const h of this.huts) if (h.site === site) n++; return n;
  }
  private tentsAt(site: number): number { let n = 0; for (const t of this.tents) if (t.site === site) n++; return n; }
  private canBuildPermanentHouse(p: Person): boolean {
    const metalTool = p.tool === 'copper' || p.tool === 'bronze' || p.tool === 'iron';
    const metalKnowledge = p.knowledge.levelOf('smelting') >= 3 || p.knowledge.levelOf('bronze') >= 3 || p.knowledge.levelOf('iron-smelting') >= 3;
    return metalTool && metalKnowledge;
  }

  /** Settlements are named by the people living in them:
   * the residents name their settlement (and the chunk,
   * area and continent around it) once a town is established.
   * Camps and early villages remain unnamed. Residents are
   * the people whose home is this site and who are standing
   * within 12 tiles of it. */
  private nameSettlements(day: number): void {
    const names = this.names;
    if (!names) return;
    for (let idx = 0; idx < this.sites.length; idx++) {
      const site = this.sites[idx];
      // Camps and early settlements remain unnamed. People only
      // name a place after it has genuinely matured into a town
      // (12 residents or 90 days under the current tier rules).
      if (this.siteTier(idx, day) < 2) continue;
      const residents = this.people.filter(
        (p) => p.site === idx && Math.max(Math.abs(p.x - site.x), Math.abs(p.y - site.y)) <= 12,
      );
      if (residents.length === 0) continue;
      const ids = residents.map((p) => p.id);
      if (!names.siteGivenName(idx)) {
        names.nameSite(idx, site.x, site.y, day, ids);
      } else {
        for (const id of ids) names.learnSite(idx, id);
      }
    }
  }

  /** A person arrives somewhere new: they name the land
   * they step onto if it is still unnamed, learn the names
   * already given there, and learn the name of any
   * settlement they are standing beside. */
  private notePosition(p: Person): void {
    const names = this.names;
    if (!names) return;
    names.visit(p.x, p.y, this.lastDay, p.id);
    for (let idx = 0; idx < this.sites.length; idx++) {
      const site = this.sites[idx];
      if (Math.max(Math.abs(p.x - site.x), Math.abs(p.y - site.y)) <= 12) {
        names.learnSite(idx, p.id);
      }
    }
  }

  /** A site with 4 huts is full: a new person founds a new
   * site (the tribe grows), and the people here walk to it —
   * the frontier moves on. Returns false when no new site
   * can be found — the tribe stays, and the caller must not
   * leave the builder in 'build' state (it would build a
   * hut every step, forever). */
  private siteFull(siteIdx: number): boolean {
    const old = this.sites[siteIdx];
    if (!old) return false;
    const next = this.findSite(old.x, old.y, 30, 80);
    if (!next) return false;
    const newIdx = this.sites.length;
    this.sites.push({ ...next, foundedDay: this.lastDay });
    if (this.people.length < PEOPLE_MAX) {
      this.spawnPerson(next, newIdx);
    }
    for (const p of this.people) {
      if (p.site !== siteIdx) continue;
      // Moving on abandons any tree they were chopping.
      if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
      p.target = null;
      p.site = newIdx;
      p.homeX = next.x;
      p.homeY = next.y;
      // Empty Island — the move completes a
      // 'found-settlement' goal for anyone holding one.
      p.movedToNewSite = true;
      const door = this.doorstepFor(next.x, next.y);
      p.doorX = door.x;
      p.doorY = door.y;
      p.state = 'toHome';
      const path = this.findPath({ x: p.x, y: p.y }, { x: next.x, y: next.y }, 20000, p);
      p.path = path ?? [];
      p.pathI = 0;
    }
    return true;
  }

  // — Trails: wear where people walk —

  private wear(x: number, y: number): void {
    const t = this.w.terrainAt(x, y);
    if (t !== 'grass' && t !== 'dirt' && t !== 'sand') return;
    const k = key(x, y);
    const before = this.trails.get(k) ?? 0;
    const after = Math.min(1, before + TRAIL_GAIN);
    this.trails.set(k, after);
    if (before < TRAIL_SHOW && after >= TRAIL_SHOW) this.version++;
    // Empty Island — a trail walked enough becomes a
    // MAINTAINED road: it joins the road set and never
    // fades. Journeys between settlements wear roads in.
    if (before < ROAD_WEAR && after >= ROAD_WEAR) this.roads.add(k);
    if (this.trails.size > 8000) {
      // Prune the faintest trails first.
      for (const [kk, v] of this.trails) {
        if (v < 0.3) this.trails.delete(kk);
        if (this.trails.size <= 8000) break;
      }
    }
  }

  private decayTrails(): void {
    for (const [k, v] of this.trails) {
      // Maintained roads never fade below the floor — the
      // settlement keeps them clear.
      if (this.roads.has(k)) {
        if (v < ROAD_FLOOR) this.trails.set(k, ROAD_FLOOR);
        continue;
      }
      const nv = v * TRAIL_DECAY;
      if (nv < 0.05) this.trails.delete(k);
      else this.trails.set(k, nv);
    }
  }

  trailWearAt(x: number, y: number): number {
    return this.trails.get(key(x, y)) ?? 0;
  }
  /** Test setup: set a trail's wear directly (probe only). */
  setTrailWear(x: number, y: number, wear: number): boolean {
    const t = this.w.terrainAt(x, y);
    if (t !== 'grass' && t !== 'dirt' && t !== 'sand') return false;
    const k = key(x, y);
    this.trails.set(k, Math.max(0, Math.min(1, wear)));
    if (wear >= ROAD_WEAR) this.roads.add(k);
    return true;
  }
  /** Is this tile a maintained road? (Empty Island.) */
  isRoad(x: number, y: number): boolean {
    return this.roads.has(key(x, y));
  }
  /** Maintained road tiles in a rectangle (map + globe). */
  roadsIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const k of this.roads) {
      const [x, y] = k.split(',').map(Number);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push({ x, y });
    }
    return out;
  }
  /** All journeys currently under way. */
  journeys(): Array<{ id: number; name: string; destSite: number; homeSite: number; phase: string; bySea: boolean; cargoGrain: number; cargoBread: number }> {
    return this.people.filter((p) => p.journey !== null).map((p) => ({
      id: p.id, name: p.name, destSite: p.journey!.destSite, homeSite: p.journey!.homeSite,
      phase: p.journey!.phase, bySea: p.journey!.route.length > 0,
      cargoGrain: p.journey!.cargoGrain, cargoBread: p.journey!.cargoBread,
    }));
  }

  // — Empty Island: life goals, walls, castles, roads,
  // journeys. Everything here extends the existing brain
  // and the existing world data — no parallel registry. —
  // NPC-led civic projects: residents deliberate, vote, gather and haul
  // materials, then build at the site. Completed projects are permanent.
  private assignedProject(p:Person):InfrastructureProject|null {
    return this.projects.find(q=>q.site===p.site&&q.phase!=='completed'&&q.phase!=='rejected'&&q.workerIds.includes(p.id))??null;
  }
  private planInfrastructure(day:number):void {
    // Existing proposals continue their discussion on separate game-days.
    for(const q of this.projects.filter(project=>project.phase==='proposed')){
      const residents=this.people.filter(p=>p.site===q.site&&p.ageDays>=16*120);
      const result=advanceCivicDeliberation(q,day,residents);
      if(result==='approved'){
        const workers=[...residents].filter(p=>!p.militaryPost&&!p.journey&&p.pregnant===null)
          .sort((a,b)=>(b.traits.strength+b.traits.cooperation+b.traits.intelligence)-(a.traits.strength+a.traits.cooperation+a.traits.intelligence))
          .slice(0,Math.min(3,residents.length)).map(p=>p.id);
        if(workers.length){
          q.phase='collecting';q.approvedDay=day;q.workerIds=workers;
          this.constructionEvents.push({project:{...q,workerIds:[...q.workerIds],builderIds:[],discussedBy:[...q.discussedBy]},event:'approved'});
          this.version++;
        } else { q.phase='rejected'; this.version++; }
      } else if(result==='rejected'){q.phase='rejected';this.version++;}
    }
    for(let site=0;site<this.sites.length;site++){
      const home=this.sites[site],residents=this.people.filter(p=>p.site===site&&p.ageDays>=16*120);
      if(!home||residents.length<6||this.hutsAt(site)<2||this.projects.some(q=>q.site===site&&q.phase!=='completed'&&q.phase!=='rejected'))continue;
      const options:any[]=[];let bridge:any=null;
      for(let r=5;r<=16;r++)for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
        if(Math.max(Math.abs(dx),Math.abs(dy))!==r)continue;
        const x=home.x+dx,y=home.y+dy,t=this.w.terrainAt(x,y);if(t!=='water'&&t!=='shallow')continue;
        const h=this.walkable(x-1,y)&&this.walkable(x+1,y),v=this.walkable(x,y-1)&&this.walkable(x,y+1);if(!h&&!v)continue;
        const other=this.sites.filter((_,i)=>i!==site).reduce((m,s)=>Math.min(m,Math.hypot(s.x-x,s.y-y)),Infinity);
        const priority=100-r*3+(other<45?35:other<80?12:0);
        if(!bridge||priority>bridge.priority)bridge={kind:'bridge',site,x,y,dx:h?1:0,dy:v&&!h?1:0,len:1,woodRequired:12,stoneRequired:4,workRequired:50,priority,reason:other<80?'A river interrupts a route toward another settlement; a crossing would reconnect travel and trade.':'Residents reach this riverbank often; a permanent crossing would make travel safer.'};
      }
      if(bridge&&!this.projects.some(q=>q.site===site&&q.kind==='bridge'&&q.phase!=='rejected'))options.push(bridge);
      if(residents.length>=8){
        let dock:any=null;
        for(let r=2;r<=10;r++)for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
          if(Math.max(Math.abs(dx),Math.abs(dy))!==r)continue;
          const x=home.x+dx,y=home.y+dy;if(!this.walkable(x,y))continue;
          const d=[{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}].find(v=>{const t=this.w.terrainAt(x+v.x,y+v.y);return t==='water'||t==='shallow';});
          if(!d)continue;const priority=75-r*4+(this.sites.length>1?20:0);
          if(!dock||priority>dock.priority)dock={kind:'dock',site,x,y,dx:d.x,dy:d.y,len:3,woodRequired:14,stoneRequired:0,workRequired:45,priority,reason:this.sites.length>1?'A navigable shore could support trade and sea travel between communities.':'A usable shoreline could support fishing, landing and future sea travel.'};
        }
        if(dock&&!this.projects.some(q=>q.site===site&&q.kind==='dock'&&q.phase!=='rejected'))options.push(dock);
      }
      // A vessel is a civic construction project, not a map decoration.
      // It can only be proposed after the settlement has built a dock
      // and at least one resident has mastered the boatbuilding discovery.
      const completedDock=this.projects.find(q=>q.site===site&&q.kind==='dock'&&q.phase==='completed');
      const boatbuilder=residents.some(p=>p.knowledge.levelOf('boatbuilding')>=3);
      if(completedDock&&boatbuilder&&!this.projects.some(q=>q.site===site&&q.kind==='ship'&&q.phase!=='rejected')){
        options.push({kind:'ship',site,x:completedDock.x,y:completedDock.y,dx:completedDock.dx,dy:completedDock.dy,len:3,woodRequired:30,stoneRequired:0,workRequired:90,priority:88,reason:'The settlement has learned boatbuilding and has a completed port. Residents propose crafting a vessel from gathered timber.'});
      }
      options.sort((a,b)=>b.priority-a.priority||a.kind.localeCompare(b.kind));const choice=options[0];if(!choice)continue;
      const meeting=[...residents].sort((a,b)=>(b.traits.cooperation+b.traits.intelligence+b.traits.ambition)-(a.traits.cooperation+a.traits.intelligence+a.traits.ambition)).slice(0,Math.min(8,residents.length));
      const q:InfrastructureProject={...choice,id:this.nextProject++,phase:'proposed',createdDay:day,approvedDay:0,completedDay:null,deliberationDays:0,lastDeliberationDay:0,meetingIds:meeting.map(p=>p.id),woodDelivered:0,stoneDelivered:0,workDone:0,votesFor:0,votesAgainst:0,discussedBy:meeting.map(p=>p.name),workerIds:[],builderIds:[]};
      this.projects.push(q);this.version++;
    }
  }
  private deliverProjectMaterials(p:Person):boolean {
    const q=this.assignedProject(p);if(!q)return false;
    const wood=Math.min(p.carried,Math.max(0,q.woodRequired-q.woodDelivered));
    const stone=Math.min(p.stone,Math.max(0,q.stoneRequired-q.stoneDelivered));if(wood+stone===0)return false;
    q.woodDelivered+=wood;q.stoneDelivered+=stone;p.carried-=wood;p.stone-=stone;this.version++;return true;
  }
  private doCivicWork(p:Person):boolean {
    const q=this.assignedProject(p);if(!q)return false;
    if(q.woodDelivered<q.woodRequired){if(p.carried>0){this.goHome(p);return true;}this.pickTree(p);return true;}
    if(q.stoneDelivered<q.stoneRequired){if(p.stone>0){this.goHome(p);return true;}if(!this.goGatherStone(p)){p.state='idle';p.wait=12;}return true;}
    const a=this.adjacentWalkable(q.x,q.y);if(!a){p.state='idle';p.wait=12;return true;}
    if(p.x===a.x&&p.y===a.y){q.phase='building';if(!q.builderIds.includes(p.id))q.builderIds.push(p.id);p.target={x:q.x,y:q.y};p.state='buildProject';p.buildLeft=10;return true;}
    const path=this.findPath({x:p.x,y:p.y},a,30000,p);if(!path){p.state='idle';p.wait=12;return true;}
    p.target={x:q.x,y:q.y};p.path=path;p.pathI=0;p.state='toProject';if(!path.length){p.state='buildProject';p.buildLeft=10;}return true;
  }
  private finishProjectWork(p:Person):void {
    const q=this.assignedProject(p);if(!q){p.state='idle';p.target=null;return;}
    q.workDone=Math.min(q.workRequired,q.workDone+10);p.state='idle';p.target=null;p.wait=1;
    if(q.workDone>=q.workRequired){q.phase='completed';q.completedDay=this.lastDay;this.constructionEvents.push({project:{...q,workerIds:[...q.workerIds],builderIds:[...q.builderIds],discussedBy:[...q.discussedBy]},event:'completed'});this.version++;}
  }
  infrastructureProjects():InfrastructureProject[]{return this.projects.map(q=>({...q,workerIds:[...q.workerIds],builderIds:[...q.builderIds],discussedBy:[...q.discussedBy]}));}
  serializeConstruction():InfrastructureProject[]{return this.infrastructureProjects();}
  restoreConstruction(items:InfrastructureProject[]):void {this.projects=items.map(q=>({...q,workerIds:[...(q.workerIds??[])],builderIds:[...(q.builderIds??[])],discussedBy:[...(q.discussedBy??[])]}));this.nextProject=Math.max(1,...this.projects.map(q=>q.id+1));}
  drainConstructionEvents():Array<{project:InfrastructureProject;event:'approved'|'completed'}>{const out=this.constructionEvents;this.constructionEvents=[];return out;}


  /** Ship routes as main.ts computes them (valdrin.ts):
   * set once a day so journeys can ride a ship. */
  setShipRoutes(routes: ShipRouteIn[]): void {
    this.shipRoutes = routes;
  }

  /** Completed goals since the last drain — main.ts
   * chronicles them. */
  drainGoalEvents(): Array<{ id: number; name: string; kind: GoalKind; day: number }> {
    const out = this.goalEvents;
    this.goalEvents = [];
    return out;
  }

  /** Probe only: give a person a goal directly. */
  setGoal(id: number, kind: GoalKind): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    const detail = kind === 'learn-craft'
      ? (DISCOVERIES.find((d) => { const l = p.knowledge.levelOf(d.id); return l >= 1 && l < 3; })?.id ?? 'farming')
      : kind === 'master-trade'
        ? 'farming'
        : kind === 'build-house' || kind === 'found-settlement'
          ? 'a house of their own'
          : kind === 'raise-family'
            ? 'a family'
            : 'the far coast';
    p.goal = { kind, detail, startedDay: this.lastDay };
    return true;
  }

  /** Pick a life goal from the person's own state: the
   * highest-scored aim wins; ties break by kind name, so
   * the pick is deterministic for a given state. */
  private pickGoal(p: Person): void {
    // A fresh goal starts clean: a settlement move in the
    // past does not complete a goal picked afterwards.
    p.movedToNewSite = false;
    const t = p.traits;
    const huts = this.hutsAt(p.site);
    const scores: Array<[GoalKind, number, string]> = [];
    if (huts < HUTS_PER_SITE) {
      scores.push(['build-house', t.ambition * 0.6 + (100 - p.needs.warmth) * 0.2, 'a house of their own']);
    }
    const half = DISCOVERIES.find((d) => { const l = p.knowledge.levelOf(d.id); return l >= 1 && l < 3; });
    if (half) scores.push(['learn-craft', t.curiosity + t.intelligence * 0.5, half.id]);
    if (p.courting === null && p.ageDays >= 16 * 120 && p.ageDays < 50 * 120) {
      scores.push(['raise-family', t.sociability + t.ambition * 0.4, 'a family']);
    }
    if (p.journeysDone === 0 && this.sites.length > 1) {
      scores.push(['see-far-coast', t.curiosity, 'the far coast']);
    }
    if (huts >= HUTS_PER_SITE) {
      scores.push(['found-settlement', t.ambition + t.curiosity * 0.5, 'a new settlement']);
    }
    const practised = (['farming', 'mining', 'smithing', 'wood'] as Trade[]).find((tr) => {
      const sk: SkillId = tr === 'wood' ? 'woodworking' : tr;
      return skillLevel(p.skills[sk]) >= 1 && skillLevel(p.skills[sk]) < 3;
    });
    if (practised) scores.push(['master-trade', t.ambition + t.creativity * 0.5, practised]);
    if (scores.length === 0) return;
    scores.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    p.goal = { kind: scores[0][0], detail: scores[0][2], startedDay: this.lastDay };
  }

  /** Check a held goal for completion; a goal that has
   * run 120 days without progress is set aside — people
   * change their minds. */
  private checkGoal(p: Person): void {
    const g = p.goal;
    if (!g) return;
    let done = false;
    switch (g.kind) {
      case 'build-house':
        done = this.hutsAt(p.site) >= HUTS_PER_SITE;
        break;
      case 'learn-craft': {
        const d = DISCOVERIES.find((x) => x.id === g.detail);
        done = !!d && p.knowledge.levelOf(d.id) >= 3;
        break;
      }
      case 'raise-family':
        done = p.courting !== null || p.pregnant !== null;
        break;
      case 'see-far-coast':
        done = p.journeysDone > 0;
        break;
      case 'found-settlement':
        done = p.movedToNewSite;
        break;
      case 'master-trade': {
        const sk: SkillId = g.detail === 'wood' ? 'woodworking' : (g.detail as SkillId);
        done = skillLevel(p.skills[sk]) >= 3;
        break;
      }
    }
    if (!done) {
      if (this.lastDay - g.startedDay > 120) p.goal = null;
      return;
    }
    p.goalsDone.push({ kind: g.kind, day: this.lastDay });
    const rec = this.lives.get(p.id);
    if (rec) rec.goals.push({ kind: g.kind, day: this.lastDay });
    this.goalEvents.push({ id: p.id, name: p.name, kind: g.kind, day: this.lastDay });
    p.goal = null;
    p.movedToNewSite = false;
  }

  /** The nearest other adult at this person's settlement
   * (for the 'raise-family' goal: seek company). */
  private nearestAdultAtSite(p: Person): Person | null {
    let best: Person | null = null;
    let bestD = Infinity;
    for (const q of this.people) {
      if (q.id === p.id || q.site !== p.site || q.ageDays < 16 * 120) continue;
      const d = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y));
      if (d < bestD) { bestD = d; best = q; }
    }
    return best;
  }

  /** The nearest other settlement, or null. */
  private nearestOtherSite(siteIdx: number): number | null {
    const s = this.sites[siteIdx];
    if (!s) return null;
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.sites.length; i++) {
      if (i === siteIdx) continue;
      const d = Math.hypot(this.sites[i].x - s.x, this.sites[i].y - s.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** The farthest settlement from this one. */
  private farthestSite(siteIdx: number): number | null {
    const s = this.sites[siteIdx];
    if (!s) return null;
    let best: number | null = null;
    let bestD = -1;
    for (let i = 0; i < this.sites.length; i++) {
      if (i === siteIdx) continue;
      const d = Math.hypot(this.sites[i].x - s.x, this.sites[i].y - s.y);
      if (d > bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Walk toward the thing a craft needs to be learned
   * near: wild grain for farming, rock for stone-cutting,
   * a tree for wooden tools, a deposit for mining, a fire
   * or furnace for fire, cooking and metalcraft. */
  private seekLearning(p: Person, discId: string): boolean {
    let target: { x: number; y: number } | null = null;
    if (discId === 'farming' || discId === 'wooden-tools') {
      const want = discId === 'farming' ? 'crop' : 'tree';
      let bestD = Infinity;
      for (let dy = -20; dy <= 20 && !target; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
          const x = p.x + dx, y = p.y + dy;
          const pl = this.w.plantAt(x, y);
          if (!pl || pl.kind !== want) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          if (d < bestD) { bestD = d; target = { x, y }; }
        }
      }
      if (target) target = this.nearWalkable(target.x, target.y, 1) ?? target;
    } else if (discId === 'stone-cutting') {
      let bestD = Infinity;
      for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
          const x = p.x + dx, y = p.y + dy;
          if (this.w.terrainAt(x, y) !== 'rock') continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          if (d < bestD) { bestD = d; target = { x, y }; }
        }
      }
    } else if (discId === 'mining') {
      if (!this.w.depositAt) return false;
      let bestD = Infinity;
      for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
          const x = p.x + dx, y = p.y + dy;
          if (!this.w.depositAt(x, y)) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          if (d < bestD) { bestD = d; target = { x, y }; }
        }
      }
      if (target) target = this.nearWalkable(target.x, target.y, 1) ?? target;
    } else {
      // Fire, cooking, smelting, bronze, iron: the fire or
      // the furnace is where the learning happens.
      const fire = this.fireAtSite(p.site);
      const furn = this.industry.furnaces.find((f) => f.site === p.site);
      target = furn ? { x: furn.x, y: furn.y } : fire ? { x: fire.x, y: fire.y } : null;
      if (target) target = this.nearWalkable(target.x, target.y, 1) ?? target;
    }
    if (!target) return false;
    if (Math.max(Math.abs(target.x - p.x), Math.abs(target.y - p.y)) <= 1) return false;
    const path = this.findPath({ x: p.x, y: p.y }, target, 20000, p);
    if (!path || path.length === 0) return false;
    p.path = path; p.pathI = 0; p.state = 'walk'; p.wait = 2;
    return true;
  }

  /** A journey interrupted (hunger, a site-full move, a
   * god-tool nudge) resumes its current leg instead of
   * stranding the traveller: the visit continues, the
   * walk re-paths, the ship is boarded again. A leg with
   * no route at all ends the journey. */
  private resumeJourney(p: Person): boolean {
    const j = p.journey;
    if (!j) return false;
    if (p.state === 'travel' || p.state === 'visit' || p.state === 'sail') return false;
    if (j.phase === 'visit') { p.state = 'visit'; p.wait = 1; return true; }
    if (j.phase === 'sail-out' || j.phase === 'sail-home') {
      if (j.route.length === 0) { p.journey = null; return false; }
      const board = j.phase === 'sail-out' ? j.route[0] : j.route[j.route.length - 1];
      const spot = this.nearWalkable(board.x, board.y, 2);
      if (!spot) { p.journey = null; return false; }
      if (spot.x === p.x && spot.y === p.y) { p.state = 'sail'; return true; }
      const path = this.findPath({ x: p.x, y: p.y }, spot, JOURNEY_MAX_NODES, p);
      if (!path || path.length === 0) { p.journey = null; return false; }
      p.path = path; p.pathI = 0; p.state = 'travel';
      return true;
    }
    const target = j.phase === 'out' ? this.sites[j.destSite] : this.sites[j.homeSite];
    if (!target) { p.journey = null; return false; }
    const door = this.doorstepFor(target.x, target.y);
    const path = this.findPath({ x: p.x, y: p.y }, door, JOURNEY_MAX_NODES, p);
    if (!path || path.length === 0) { p.journey = null; return false; }
    p.path = path; p.pathI = 0; p.state = 'travel';
    return true;
  }

  /** A life goal steers the day: the person chooses work
   * and journeys that serve it, through the same decide()
   * everyone uses. Returns true when it set a state. */
  private doGoalWork(p: Person): boolean {
    const g = p.goal;
    if (!g) return false;
    switch (g.kind) {
      case 'build-house':
      case 'found-settlement': {
        if (this.hutsAt(p.site) < HUTS_PER_SITE && this.canBuildPermanentHouse(p)) {
          if (p.carried >= HUT_WOOD && p.stone >= HUT_STONE) { this.goHome(p); return true; }
          return this.doWoodWork(p);
        }
        if (this.tentsAt(p.site) < TENTS_PER_SITE && p.knowledge.levelOf('tent-making') >= 3) {
          if (p.carried >= TENT_WOOD) { this.goHome(p); return true; }
          return this.doWoodWork(p);
        }
        return false;
      }
      case 'learn-craft': {
        const disc = DISCOVERIES.find((d) => d.id === g.detail);
        if (!disc || p.knowledge.levelOf(disc.id) >= 3) return false;
        if (this.tryLearn(p)) return true;
        return this.seekLearning(p, disc.id);
      }
      case 'raise-family': {
        if (p.courting !== null) return false;
        const other = this.nearestAdultAtSite(p);
        if (!other) return false;
        const d = Math.max(Math.abs(other.x - p.x), Math.abs(other.y - p.y));
        if (d <= 2) return false;
        const adj = this.nearWalkable(other.x, other.y, 2);
        if (!adj) return false;
        const path = this.findPath({ x: p.x, y: p.y }, adj, 20000, p);
        if (!path || path.length === 0) return false;
        p.path = path; p.pathI = 0; p.state = 'walk'; p.wait = 2;
        return true;
      }
      case 'see-far-coast': {
        if (p.journey) return false;
        const dest = this.farthestSite(p.site);
        if (dest === null) return false;
        return this.startJourney(p, dest, true);
      }
      case 'master-trade': {
        const trade = g.detail as Trade;
        if (trade === 'farming') return this.doFarmWork(p);
        if (trade === 'mining') return this.doMineWork(p);
        if (trade === 'smithing') return this.doIndustryWork(p);
        if (trade === 'wood') return this.doWoodWork(p);
        return false;
      }
    }
    return false;
  }

  // — Walls and castles —

  /** The palisade ring for a site: tiles at Chebyshev
   * radius WALL_RADIUS that can hold a wall (dry land,
   * no tree, no hut/fire/furnace), minus the two gate
   * tiles. Deterministic for a given site. */
  wallRing(siteIdx: number): Array<{ x: number; y: number }> {
    const s = this.sites[siteIdx];
    if (!s) return [];
    const gates = this.wallGates(siteIdx);
    const gateKeys = new Set(gates.map((g) => key(g.x, g.y)));
    const out: Array<{ x: number; y: number }> = [];
    for (let dy = -WALL_RADIUS; dy <= WALL_RADIUS; dy++) {
      for (let dx = -WALL_RADIUS; dx <= WALL_RADIUS; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== WALL_RADIUS) continue;
        const x = s.x + dx, y = s.y + dy;
        if (gateKeys.has(key(x, y))) continue;
        if (!this.wallTileOk(x, y)) continue;
        out.push({ x, y });
      }
    }
    return out;
  }

  /** A tile can hold a wall: dry land, no tree standing
   * on it, no hut, fire or furnace. */
  private wallTileOk(x: number, y: number): boolean {
    const t = this.w.terrainAt(x, y);
    if (t === 'water' || t === 'shallow') return false;
    const pl = this.w.plantAt(x, y);
    if (pl && pl.kind === 'tree') return false;
    if (this.huts.some((h) => h.x === x && h.y === y)) return false;
    if (this.fires.some((f) => f.x === x && f.y === y)) return false;
    if (this.industry.furnaces.some((f) => f.x === x && f.y === y)) return false;
    return true;
  }

  /** The two gates: the midpoints of two sides of the
   * ring, picked by seed hash — the only way through the
   * wall. A side whose midpoint cannot hold a wall has a
   * natural gap instead. If NO side midpoint can hold a
   * wall (coast, forest), the gate falls back to any
   * valid ring tile, so the wall always has a way
   * through instead of sealing the settlement shut. */
  wallGates(siteIdx: number): Array<{ x: number; y: number }> {
    const s = this.sites[siteIdx];
    if (!s) return [];
    const sides = [
      { x: 0, y: -WALL_RADIUS },
      { x: WALL_RADIUS, y: 0 },
      { x: 0, y: WALL_RADIUS },
      { x: -WALL_RADIUS, y: 0 },
    ];
    const h = mulberry32(this.seed ^ (siteIdx * 7919 + 13));
    const first = Math.floor(h() * 4);
    let second = Math.floor(h() * 4);
    if (second === first) second = (second + 2) % 4;
    const out: Array<{ x: number; y: number }> = [];
    for (const i of [first, second]) {
      const gx = s.x + sides[i].x, gy = s.y + sides[i].y;
      if (this.wallTileOk(gx, gy)) out.push({ x: gx, y: gy });
    }
    if (out.length === 0) {
      for (let dy = -WALL_RADIUS; dy <= WALL_RADIUS && out.length === 0; dy++) {
        for (let dx = -WALL_RADIUS; dx <= WALL_RADIUS; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== WALL_RADIUS) continue;
          if (this.wallTileOk(s.x + dx, s.y + dy)) { out.push({ x: s.x + dx, y: s.y + dy }); break; }
        }
      }
    }
    return out;
  }

  /** Wall state for a site: built/total/complete + gates. */
  wallAt(siteIdx: number): { built: number; total: number; complete: boolean; gates: Array<{ x: number; y: number }> } {
    const ring = this.wallRing(siteIdx);
    const built = this.walls.get(siteIdx);
    const n = built ? ring.filter((t) => built.has(key(t.x, t.y))).length : 0;
    return { built: n, total: ring.length, complete: ring.length > 0 && n >= ring.length, gates: this.wallGates(siteIdx) };
  }

  /** Built wall tiles for a site (rendering + probes). */
  wallTilesList(siteIdx: number): Array<{ x: number; y: number }> {
    const ring = this.wallRing(siteIdx);
    const built = this.walls.get(siteIdx);
    if (!built) return [];
    return ring.filter((t) => built.has(key(t.x, t.y)));
  }

  /** A settlement qualifies for a palisade when it is a
   * real village (3+ huts, 6+ people) and the ring is not
   * yet complete. */
  wallNeeded(siteIdx: number): boolean {
    if (!this.sites[siteIdx]) return false;
    if (this.hutsAt(siteIdx) < WALL_MIN_HUTS) return false;
    const pop = this.people.filter((p) => p.site === siteIdx).length;
    if (pop < WALL_MIN_POP) return false;
    return !this.wallAt(siteIdx).complete;
  }

  private nextWallTile(siteIdx: number): { x: number; y: number } | null {
    const ring = this.wallRing(siteIdx);
    const built = this.walls.get(siteIdx);
    for (const t of ring) {
      if (!built || !built.has(key(t.x, t.y))) return t;
    }
    return null;
  }

  /** The four ring corners (tower positions for a castle):
   * the corners that are built wall tiles. */
  wallCorners(siteIdx: number): Array<{ x: number; y: number }> {
    const s = this.sites[siteIdx];
    if (!s) return [];
    const built = this.walls.get(siteIdx);
    if (!built) return [];
    const corners = [
      { x: s.x - WALL_RADIUS, y: s.y - WALL_RADIUS },
      { x: s.x + WALL_RADIUS, y: s.y - WALL_RADIUS },
      { x: s.x - WALL_RADIUS, y: s.y + WALL_RADIUS },
      { x: s.x + WALL_RADIUS, y: s.y + WALL_RADIUS },
    ];
    return corners.filter((c) => built.has(key(c.x, c.y)));
  }

  /** The castle at a site, if one is under construction or
   * standing. */
  castleAt(siteIdx: number): Castle | null {
    return this.castles.find((c) => c.site === siteIdx) ?? null;
  }

  castlesList(): Castle[] {
    return this.castles.map((c) => ({ ...c }));
  }

  /** A castle rises when the wall stands and the
   * settlement is large and rich enough: 12+ people and
   * 20+ grain in the granary. */
  castleNeeded(siteIdx: number): boolean {
    if (!this.sites[siteIdx]) return false;
    if (!this.wallAt(siteIdx).complete) return false;
    const pop = this.people.filter((p) => p.site === siteIdx).length;
    if (pop < CASTLE_MIN_POP) return false;
    if (this.farm.granary(siteIdx).grain < CASTLE_MIN_GRAIN) return false;
    return true;
  }

  /** Probe only: complete a site's wall at once. */
  forceWall(siteIdx: number): boolean {
    const ring = this.wallRing(siteIdx);
    if (ring.length === 0) return false;
    const set = new Set<string>();
    for (const t of ring) {
      set.add(key(t.x, t.y));
      tileSetAdd(this.barrierTiles, t.x, t.y);
    }
    this.walls.set(siteIdx, set);
    return true;
  }

  /** Probe only: complete a site's castle at once
   * (the wall is completed first). */
  forceCastle(siteIdx: number): boolean {
    if (!this.forceWall(siteIdx)) return false;
    if (this.castleAt(siteIdx)) {
      const c = this.castleAt(siteIdx)!;
      c.stone = CASTLE_STONE; c.wood = CASTLE_WOOD; c.builtDay = this.lastDay;
      tileSetAdd(this.barrierTiles, c.x, c.y);
      return true;
    }
    const keep = this.keepTile(siteIdx);
    if (!keep) return false;
    const castle: Castle = { site: siteIdx, x: keep.x, y: keep.y, stone: CASTLE_STONE, wood: CASTLE_WOOD, builtDay: this.lastDay };
    this.castles.push(castle);
    tileSetAdd(this.barrierTiles, keep.x, keep.y);
    return true;
  }

  /** The keep stands just off the settlement centre, on
   * the nearest walkable tile to a point 2 tiles out. */
  private keepTile(siteIdx: number): { x: number; y: number } | null {
    const s = this.sites[siteIdx];
    if (!s) return null;
    return this.nearWalkable(s.x + 2, s.y + 2, 3) ?? this.nearWalkable(s.x, s.y, 3);
  }

  /** Walk to a wall tile and build it (1 wood). Called
   * after doWork, so work comes first and walls are built
   * from surplus wood. */
  private doWallWork(p: Person): boolean {
    if (!this.wallNeeded(p.site)) return false;
    if (p.carried < 1) return false;
    const tile = this.nextWallTile(p.site);
    if (!tile) return false;
    const adj = this.adjacentWalkable(tile.x, tile.y);
    if (!adj) return false;
    if (adj.x === p.x && adj.y === p.y) {
      p.state = 'buildWall';
      p.buildLeft = 3;
      p.target = tile;
      return true;
    }
    const path = this.findPath({ x: p.x, y: p.y }, adj, 20000, p);
    if (!path || path.length === 0) return false;
    p.path = path; p.pathI = 0;
    p.state = 'buildWall';
    p.buildLeft = 3;
    p.target = tile;
    return true;
  }

  /** A walkable tile adjacent to a target (deterministic
   * order: N, E, S, W), so a builder stands beside what
   * they build instead of on it. */
  private adjacentWalkable(x: number, y: number): { x: number; y: number } | null {
    for (const d of [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }]) {
      if (this.walkable(x + d.x, y + d.y)) return { x: x + d.x, y: y + d.y };
    }
    return null;
  }

  private finishBuildWall(p: Person): void {
    const tile = p.target;
    p.target = null;
    p.state = 'idle';
    p.wait = 1;
    if (!tile || p.carried < 1) return;
    const set = this.walls.get(p.site) ?? new Set<string>();
    set.add(key(tile.x, tile.y));
    this.walls.set(p.site, set);
    tileSetAdd(this.barrierTiles, tile.x, tile.y);
    p.carried -= 1;
  }

  /** Walk to the keep and deliver carried stone and wood.
   * The keep is finished when 10 stone and 10 wood have
   * been delivered; then it blocks movement like a wall. */
  private doCastleWork(p: Person): boolean {
    const castle = this.castleAt(p.site);
    if (castle && castle.builtDay !== null) return false;
    if (!castle && !this.castleNeeded(p.site)) return false;
    const keep = castle ?? (() => {
      const k = this.keepTile(p.site);
      if (!k) return null;
      const c: Castle = { site: p.site, x: k.x, y: k.y, stone: 0, wood: 0, builtDay: null };
      this.castles.push(c);
      return c;
    })();
    if (!keep) return false;
    if (p.stone < 1 && p.carried < 1) return false;
    const adj = this.adjacentWalkable(keep.x, keep.y);
    if (!adj) return false;
    if (adj.x === p.x && adj.y === p.y) {
      p.state = 'buildCastle';
      p.buildLeft = 3;
      return true;
    }
    const path = this.findPath({ x: p.x, y: p.y }, adj, 20000, p);
    if (!path || path.length === 0) return false;
    p.path = path; p.pathI = 0;
    p.state = 'buildCastle';
    p.buildLeft = 3;
    return true;
  }

  private finishBuildCastle(p: Person): void {
    const castle = this.castleAt(p.site);
    p.state = 'idle';
    p.wait = 1;
    if (!castle || castle.builtDay !== null) return;
    castle.stone += p.stone;
    castle.wood += p.carried;
    p.stone = 0;
    p.carried = 0;
    if (castle.stone >= CASTLE_STONE && castle.wood >= CASTLE_WOOD) {
      castle.builtDay = this.lastDay;
      tileSetAdd(this.barrierTiles, castle.x, castle.y);
    }
  }

  // — Journeys (roads + travel) —

  /** Start a journey to another settlement. By sea the
   * person first walks to the ship's boarding tile, then
   * rides the route at ship speed. On foot they walk a
   * real BFS path and stay as a visitor. A trader takes
   * granary surplus (5 grain) to a settlement that is
   * short — real goods, moved by hand. */
  startJourney(p: Person, destSite: number | null, bySea: boolean): boolean {
    if (destSite === null || destSite === p.site) return false;
    if (!this.sites[destSite]) return false;
    if (p.journey) return false;
    const dest = this.sites[destSite];
    let cargoGrain = 0;
    const homeGranary = this.farm.granary(p.site);
    const destGranary = this.farm.granary(destSite);
    if (homeGranary.grain >= 15 && destGranary.grain < 5) {
      cargoGrain = this.farm.take(p.site, 'grain', 5);
    }
    if (bySea) {
      const r = this.shipRoutes.find((rt) => rt.homeSite === p.site);
      if (r && r.tiles.length > 2) {
        const end = r.tiles[r.tiles.length - 1];
        if (Math.hypot(end.x - dest.x, end.y - dest.y) <= 12) {
          const board = this.nearWalkable(r.tiles[0].x, r.tiles[0].y, 2);
          if (board) {
            p.journey = { destSite, homeSite: p.site, phase: 'sail-out', route: r.tiles, routePos: 0, cargoGrain, cargoBread: 0, wait: JOURNEY_VISIT_STEPS };
            if (board.x === p.x && board.y === p.y) {
              p.state = 'sail';
              return true;
            }
            const path = this.findPath({ x: p.x, y: p.y }, board, JOURNEY_MAX_NODES, p);
            if (!path || path.length === 0) { p.journey = null; return false; }
            p.path = path; p.pathI = 0; p.state = 'travel';
            return true;
          }
        }
      }
      // No usable sea route: fall back to the land road.
      bySea = false;
    }
    const door = this.doorstepFor(dest.x, dest.y);
    const path = this.findPath({ x: p.x, y: p.y }, door, JOURNEY_MAX_NODES, p);
    if (!path || path.length === 0) return false;
    p.journey = { destSite, homeSite: p.site, phase: 'out', route: [], routePos: 0, cargoGrain, cargoBread: 0, wait: JOURNEY_VISIT_STEPS };
    p.path = path; p.pathI = 0; p.state = 'travel';
    return true;
  }

  /** Probe only: force a journey now (land unless a ship
   * route serves the destination). */
  forceJourney(id: number, destSite: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    return this.startJourney(p, destSite, true);
  }

  /** Probe only: set the steps left visiting on a journey
   * (lets a test skip the long stay and watch the return). */
  setJourneyWait(id: number, n: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p || !p.journey) return false;
    p.journey.wait = Math.max(0, Math.floor(n));
    return true;
  }

  /** A journey leg has ended: the traveller arrives.
   * Outbound arrival makes them a visitor of the new
   * settlement (they count there, gossip there, learn
   * its faith); the walk home ends the journey. Cargo is
   * stored in the destination granary, and the path just
   * walked is worn in toward a road. */
  private arriveJourney(p: Person): void {
    const j = p.journey;
    if (!j) { p.state = 'idle'; return; }
    if (j.phase === 'sail-out' && j.route.length > 0) {
      // Reached the boarding tile: board the ship.
      p.state = 'sail';
      p.path = [];
      p.pathI = 0;
      return;
    }
    if (j.phase === 'out') {
      this.boostPath(p.path);
      if (j.cargoGrain > 0) { this.farm.store(j.destSite, 'grain', j.cargoGrain); j.cargoGrain = 0; }
      if (j.cargoBread > 0) { this.farm.store(j.destSite, 'bread', j.cargoBread); j.cargoBread = 0; }
      // Contact (Specieon): a traveller arriving is the
      // moment two settlements touch — the isolation clock
      // between them resets in Society.
      this.journeyArrivals.push({ fromSite: j.homeSite, toSite: j.destSite, day: this.lastDay });
      p.site = j.destSite;
      j.phase = 'visit';
      p.state = 'visit';
      p.wait = 1;
      return;
    }
    if (j.phase === 'home') {
      this.boostPath(p.path);
      p.site = j.homeSite;
      p.journey = null;
      p.journeysDone += 1;
      p.state = 'idle';
      p.wait = 1;
      return;
    }
    p.state = 'idle';
  }

  /** A journey wears its path toward a road: every tile
   * of the walked path gains wear, and tiles past the
   * road threshold become maintained roads. */
  private boostPath(path: Array<{ x: number; y: number }>): void {
    for (const t of path) {
      const k = key(t.x, t.y);
      const before = this.trails.get(k) ?? 0;
      const after = Math.min(1, before + 0.15);
      this.trails.set(k, after);
      if (before < ROAD_WEAR && after >= ROAD_WEAR) this.roads.add(k);
    }
  }

  /** The visit is over: head home — by ship if the
   * journey came by sea, on foot otherwise. */
  private leaveVisit(p: Person): void {
    const j = p.journey;
    if (!j) { p.state = 'idle'; return; }
    if (j.route.length > 0) {
      // Sail home along the same route, reversed.
      const board = this.nearWalkable(j.route[j.route.length - 1].x, j.route[j.route.length - 1].y, 2);
      if (board) {
        j.phase = 'sail-home';
        j.route = [...j.route].reverse();
        j.routePos = 0;
        if (board.x === p.x && board.y === p.y) { p.state = 'sail'; return; }
        const path = this.findPath({ x: p.x, y: p.y }, board, JOURNEY_MAX_NODES, p);
        if (path && path.length > 0) {
          p.path = path; p.pathI = 0; p.state = 'travel';
          return;
        }
      }
      j.route = [];
    }
    j.phase = 'home';
    const home = this.sites[j.homeSite];
    if (!home) { p.journey = null; p.state = 'idle'; return; }
    const door = this.doorstepFor(home.x, home.y);
    const path = this.findPath({ x: p.x, y: p.y }, door, JOURNEY_MAX_NODES, p);
    if (!path || path.length === 0) { p.journey = null; p.state = 'idle'; return; }
    p.path = path; p.pathI = 0; p.state = 'travel';
  }

  trailsIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number; wear: number }> {
    const out: Array<{ x: number; y: number; wear: number }> = [];
    for (const [k, v] of this.trails) {
      if (v < TRAIL_SHOW) continue;
      const [x, y] = k.split(',').map(Number);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push({ x, y, wear: v });
    }
    return out;
  }

  // — Test / probe controls —

  /** Teleport a person to a tile (probe only): clears their
   * path and state so the next step starts clean from there. */
  directPerson(id: number, x: number, y: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
    p.target = null;
    p.path = [];
    p.pathI = 0;
    p.x = x;
    p.y = y;
    p.prevX = x;
    p.prevY = y;
    p.rx = x;
    p.ry = y;
    p.homeX = x;
    p.homeY = y;
    const door = this.doorstepFor(x, y);
    p.doorX = door.x;
    p.doorY = door.y;
    p.state = 'idle';
    p.wait = 0;
    p.timer = 0;
    // Landing somewhere new: name it, or learn its name.
    this.notePosition(p);
    return true;
  }

  /** Walk a person to a tile and idle there (probe only). */
  sendPersonTo(id: number, x: number, y: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    const path = this.findPath({ x: p.x, y: p.y }, { x, y }, 20000, p);
    if (!path) return false;
    // Walking away abandons any tree they were chopping —
    // release the claim so another person can take it.
    if (p.target && p.state !== 'walk') this.claimed.delete(key(p.target.x, p.target.y));
    p.path = path;
    p.pathI = 0;
    p.state = 'walk';
    p.target = { x, y };
    return true;
  }

  /** Render list: the gliding render positions (rx/ry) for
   * the live pass, y-sorted by the caller like the plants.
   * bob drives the continuous leg swing. */
  renderList(): Array<{ id: number; x: number; y: number; facingX: number; tunic: string; name: string; state: PersonState; bob: number; ageDays: number; sex: 'female' | 'male'; race: Race; pregnant: boolean; target: {x:number;y:number;flip?:boolean;tent?:boolean}|null; buildLeft: number; carried: number }> {
    const out: Array<{ id: number; x: number; y: number; facingX: number; tunic: string; name: string; state: PersonState; bob: number; ageDays: number; sex: 'female' | 'male'; race: Race; pregnant: boolean; target: {x:number;y:number;flip?:boolean;tent?:boolean}|null; buildLeft: number; carried: number }> = [];
    for (const p of this.people) {
      out.push({
        id: p.id,
        x: p.rx,
        y: p.ry,
        facingX: p.facingX,
        tunic: p.tunic,
        name: p.name,
        state: p.state,
        bob: p.bob,
        ageDays: p.ageDays,
        sex: p.sex,
        race: p.race,
        pregnant: p.pregnant !== null,
        target: p.target ? { ...p.target } : null,
        buildLeft: p.buildLeft,
        carried: p.carried,
      });
    }
    return out;
  }

  /** Render positions (probe only): the gliding rx/ry the
   * figures actually draw at, for the smoothness checks. */
  peopleRender(): Array<{ id: number; rx: number; ry: number; x: number; y: number; state: PersonState }> {
    return this.people.map((p) => ({ id: p.id, rx: p.rx, ry: p.ry, x: p.x, y: p.y, state: p.state }));
  }

  /** Order an existing person to march to a world coordinate and
   * hold it. Their real survival needs can interrupt the order. */
  orderPersonTo(id:number,x:number,y:number):boolean {
    const p=this.people.find(q=>q.id===id);
    if(!p||!Number.isFinite(x)||!Number.isFinite(y))return false;
    const destination=this.nearWalkable(Math.round(x),Math.round(y),4);
    if(!destination)return false;
    const samePost=!!p.militaryPost&&p.militaryPost.x===destination.x&&p.militaryPost.y===destination.y;
    const careStates=['toFood','gather','toWater','drink','toRest','rest','eat','toFire','warm'];
    if(samePost&&(p.state==='walk'||p.state==='guard'||careStates.includes(p.state)))return true;
    p.militaryPost={...destination};
    // Let urgent care finish before changing a person's route.
    if(careStates.includes(p.state))return true;
    if(p.target)this.claimed.delete(key(p.target.x,p.target.y));
    const path=this.findPath({x:p.x,y:p.y},destination, 30000, p);
    if(!path)return false;
    p.target={...destination};
    p.path=path;p.pathI=0;p.wait=0;
    p.state=path.length?'walk':'guard';
    return true;
  }

  /** Release a citizen from their military post so their normal
   * survival/work brain can choose their next activity. */
  clearMilitaryPost(id:number):boolean {
    const p=this.people.find(q=>q.id===id);
    if(!p)return false;
    p.militaryPost=null;
    if(p.state==='walk'||p.state==='guard'){
      if(p.target)this.claimed.delete(key(p.target.x,p.target.y));
      p.target=null;p.path=[];p.pathI=0;p.state='idle';p.wait=0;
    }
    return true;
  }

  /** Send a person wandering now (probe only). */
  wanderPerson(id: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    if (p.target) this.claimed.delete(key(p.target.x, p.target.y));
    p.target = null;
    p.path = [];
    p.pathI = 0;
    return this.wander(p);
  }

  peopleList(): Array<{ id: number; name: string; surname: string; race: Race; ageDays: number; lifespanDays: number; sex: 'female' | 'male'; motherId: number | null; fatherId: number | null; x: number; y: number; state: PersonState; carried: number; homeX: number; homeY: number; site: number; food: number; grain: number; flour: number; bread: number; seeds: { wheat: number; barley: number }; tool: Tool; weapon: Weapon; armor: Armor; pick: Pick; ore: OreCarried; stone: number; militaryPost: {x:number;y:number}|null; profession: string; needs: Needs; coin: number; faith: FaithId; jailedUntil: number; workDone: Record<Trade, number>; special: SpecialTraitId[] }> {
    return this.people.map((p) => ({
      id: p.id,
      name: p.name,
      surname: p.surname,
      race: p.race,
      ageDays: p.ageDays,
      lifespanDays: p.lifespanDays,
      sex: p.sex,
      motherId: p.motherId,
      fatherId: p.fatherId,
      x: p.x,
      y: p.y,
      state: p.state,
      carried: p.carried,
      homeX: p.homeX,
      homeY: p.homeY,
      site: p.site,
      food: p.food,
      grain: p.grain,
      flour: p.flour,
      bread: p.bread,
      seeds: { ...p.seeds },
      tool: p.tool,
      weapon: p.weapon,
      armor: p.armor,
      militaryPost: p.militaryPost ? {...p.militaryPost} : null,
      pick: p.pick,
      ore: { ...p.ore },
      stone: p.stone,
      profession: this.professionOf(p),
      needs: { ...p.needs },
      coin: p.coin,
      faith: p.faith,
      jailedUntil: p.jailedUntil,
      workDone: { ...p.workDone },
      special: [...p.special],
    }));
  }

  hutsList(): Array<Hut & { tier: number }> {
    return this.huts.map((h) => ({ ...h, tier: this.siteTier(h.site, this.lastDay) }));
  }
  tentsList(): Tent[] { return this.tents.map((t) => ({ ...t })); }

  /** Destroy the hut on a tile (disaster: a tornado tears it
   * down). Returns true when a hut stood there. The site
   * keeps its people — they rebuild when they can. The scar
   * the hut wore into the ground starts healing (five days,
   * Valdrin V1) — the grass comes back. */
  removeHutAt(x: number, y: number): boolean {
    const i = this.huts.findIndex((h) => h.x === x && h.y === y);
    if (i < 0) return false;
    this.huts.splice(i, 1);
    tileSetDelete(this.hutTiles, x, y);
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const s = this.scars.get(`${x + dx},${y + dy}`);
      if (s && s.goneDay === null) s.goneDay = this.lastDay;
    }
    return true;
  }

  /** Settlement tier (Valdrin V1): 0 = new camp of huts,
   * 1 = established timber houses, 2 = half-timbered town.
   * A settlement grows up by age (30 / 90 days) or by
   * population (6 / 12 people homed there). */
  siteTier(siteIdx: number, day: number): number {
    const site = this.sites[siteIdx];
    if (!site) return 0;
    const pop = this.people.filter((p) => p.site === siteIdx).length;
    const age = day - site.foundedDay;
    // Tier 3 (Empty Island): a castle town — the wall
    // stands and the keep is built.
    const castle = this.castleAt(siteIdx);
    if (castle && castle.builtDay !== null) return 3;
    if (pop >= 12 || age >= 90) return 2;
    if (pop >= 6 || age >= 30) return 1;
    return 0;
  }

  /** Ground scars in a rectangle, with their current
   * strength: worn in over 2 days, healed over 5 days once
   * the building is gone (0 = fully healed, dropped). */
  scarsIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): Array<{ x: number; y: number; strength: number }> {
    const out: Array<{ x: number; y: number; strength: number }> = [];
    for (const [k, s] of this.scars) {
      const [x, y] = k.split(',').map(Number);
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      let strength = Math.min(1, (this.lastDay - s.builtDay) / 2);
      if (s.goneDay !== null) {
        strength *= Math.max(0, 1 - (this.lastDay - s.goneDay) / 5);
      }
      if (strength <= 0) continue;
      out.push({ x, y, strength });
    }
    return out;
  }

  siteList(): Array<{ x: number; y: number; name: string | null; foundedDay: number; tier: number }> {
    return this.sites.map((s, i) => ({
      ...s,
      name: this.names?.siteName(i) ?? null,
      tier: this.siteTier(i, this.lastDay),
    }));
  }

  firesList(): Fire[] {
    return this.fires.map((f) => ({ ...f }));
  }

  bonesList(): Bones[] {
    return this.bones.map((b) => ({ ...b }));
  }

  /** Full detail for one person — tap-to-inspect and tests. */
  personDetail(id: number): {
    id: number;
    name: string;
    surname: string;
    race: Race;
    life: LifeRecord | null;
    ageDays: number;
    lifespanDays: number;
    sex: 'female' | 'male';
    motherId: number | null;
    fatherId: number | null;
    x: number;
    y: number;
    state: PersonState;
    site: number;
    homeX: number;
    homeY: number;
    carried: number;
    food: number;
    grain: number;
    flour: number;
    bread: number;
    seeds: { wheat: number; barley: number };
    fruitSeed: { species: string; n: number } | null;
    tool: Tool;
    weapon: Weapon;
    armor: Armor;
    militaryPost: {x:number;y:number}|null;
    pick: Pick;
    toolWear: number;
    pickWear: number;
    stone: number;
    ore: OreCarried;
    profession: string;
    needs: Needs;
    traits: Traits;
    learningXp: number;
    skills: Array<{ id: SkillId; xp: number; level: number }>;
    knowledge: Array<{ id: string; name: string; level: number; levelName: string }>;
    chopLeft: number;
    gatherLeft: number;
    experimentsAttempted: number;
    teaches: number;
    cookedMeals: number;
    /** The settlement's name, once it is named and known. */
    siteName: string | null;
    /** Place-names this person knows. */
    placesKnown: Array<{ key: string; name: string }>;
    /** Race alleles (Breeding): one from each parent. */
    raceAlleles: [Race, Race];
    /** Courtship (Breeding): partner id + the day it started, or null. */
    courtship: { partnerId: number; startedDay: number } | null;
    /** Pregnancy (Breeding): due day + conception day, or null. */
    pregnant: { dueDay: number; conceivedDay: number } | null;
    /** Coin carried (Valdrin V3). */
    coin: number;
    /** Belief (Valdrin V3), or null. */
    faith: FaithId;
    /** Day until which the person is jailed (Valdrin V3), or 0. */
    jailedUntil: number;
    /** Work done since the last wage payment, by trade (Valdrin V3). */
    workDone: Record<Trade, number>;
    /** Special traits (WorldBox traits): rare flags with
     * real effects, carried by this person. */
    special: SpecialTraitId[];
    /** Life goal (Empty Island): the aim steering this
     * person, or null; completed goals; the journey they
     * are on, or null. */
    goal: { kind: GoalKind; label: string; detail: string; startedDay: number } | null;
    goalsDone: Array<{ kind: GoalKind; day: number }>;
    journey: { destSite: number; homeSite: number; phase: string; bySea: boolean; cargoGrain: number; cargoBread: number } | null;
    /** Completed round trips (Empty Island). */
    journeysDone: number;
  } | null {
    const p = this.people.find((q) => q.id === id);
    if (!p) return null;
    return {
      id: p.id,
      name: p.name,
      surname: p.surname,
      race: p.race,
      life: this.lifeRecord(id),
      ageDays: p.ageDays,
      lifespanDays: p.lifespanDays,
      sex: p.sex,
      motherId: p.motherId,
      fatherId: p.fatherId,
      x: p.x,
      y: p.y,
      state: p.state,
      site: p.site,
      homeX: p.homeX,
      homeY: p.homeY,
      carried: p.carried,
      food: p.food,
      grain: p.grain,
      flour: p.flour,
      bread: p.bread,
      seeds: { ...p.seeds },
      fruitSeed: p.fruitSeed ? { ...p.fruitSeed } : null,
      tool: p.tool,
      weapon: p.weapon,
      armor: p.armor,
      militaryPost: p.militaryPost ? {...p.militaryPost} : null,
      pick: p.pick,
      toolWear: p.toolWear,
      pickWear: p.pickWear,
      stone: p.stone,
      ore: { ...p.ore },
      profession: this.professionOf(p),
      needs: { ...p.needs },
      traits: { ...p.traits },
      learningXp: p.learningXp,
      skills: (Object.keys(p.skills) as SkillId[]).map((sid) => ({ id: sid, xp: p.skills[sid], level: skillLevel(p.skills[sid]) })),
      knowledge: p.knowledge.summary(),
      chopLeft: p.chopLeft,
      gatherLeft: p.gatherLeft,
      experimentsAttempted: p.experimentsAttempted,
      teaches: p.teaches,
      cookedMeals: p.cookedMeals,
      siteName: this.names?.siteName(p.site) ?? null,
      placesKnown: this.names ? this.names.knownPlaces(p.id) : [],
      raceAlleles: [...p.raceAlleles],
      courtship: p.courting !== null ? { partnerId: p.courting, startedDay: p.courtshipDay } : null,
      pregnant: p.pregnant ? { ...p.pregnant } : null,
      coin: p.coin,
      faith: p.faith,
      jailedUntil: p.jailedUntil,
      workDone: { ...p.workDone },
      goal: p.goal ? { kind: p.goal.kind, label: GOAL_LABEL[p.goal.kind], detail: p.goal.detail, startedDay: p.goal.startedDay } : null,
      goalsDone: p.goalsDone.map((g) => ({ ...g })),
      journey: p.journey ? { destSite: p.journey.destSite, homeSite: p.journey.homeSite, phase: p.journey.phase, bySea: p.journey.route.length > 0, cargoGrain: p.journey.cargoGrain, cargoBread: p.journey.cargoBread } : null,
      journeysDone: p.journeysDone,
      special: [...p.special],
    };
  }

  /** The person standing on (or beside) a tile, or null —
   * tap-to-inspect uses this. */
  personAt(tx: number, ty: number): number | null {
    let best: Person | null = null;
    let bestD = 1.6;
    for (const p of this.people) {
      const d = Math.hypot(p.x - tx, p.y - ty);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ? best.id : null;
  }

  // — Probe-only setters and forced actions (the sim never
  // calls these; they set up a state and let the real
  // systems run from there). —

  setPersonPsychology(id:number,stress:number,attitude:'content'|'curious'|'afraid'|'stressed'|'lonely'|'hopeful'|'angry'|'sad',topWant?:{name:string;urgency:number;reason:string}):boolean {
    const p=this.people.find(q=>q.id===id);if(!p)return false;
    p.stress=Math.max(0,Math.min(100,stress));p.attitude=attitude;
    if(topWant) p.want={name:topWant.name,urgency:Math.max(0,Math.min(100,topWant.urgency)),reason:topWant.reason};
    return true;
  }

  setPersonNeeds(id: number, patch: Partial<Needs>): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    Object.assign(p.needs, patch);
    for (const k of Object.keys(p.needs) as Array<keyof Needs>) {
      p.needs[k] = Math.max(0, Math.min(100, p.needs[k]));
    }
    return true;
  }

  setPersonKnowledge(id: number, disc: string, level: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.knowledge.setLevel(disc, level);
    return true;
  }

  setPersonTraits(id: number, patch: Partial<Traits>): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    Object.assign(p.traits, patch);
    return true;
  }

  /** Courtship (Breeding): mark two people as courting.
   * Called by Society when a courtship starts, and by the
   * probe to set one up. Both directions are recorded so
   * each partner walks to the other. */
  setCourtship(aId: number, bId: number, day: number): boolean {
    const a = this.people.find((q) => q.id === aId);
    const b = this.people.find((q) => q.id === bId);
    if (!a || !b) return false;
    a.courting = bId; a.courtshipDay = day;
    b.courting = aId; b.courtshipDay = day;
    return true;
  }

  /** Courtship (Breeding): clear a courtship for both partners. */
  clearCourtship(aId: number, bId: number): boolean {
    const a = this.people.find((q) => q.id === aId);
    const b = this.people.find((q) => q.id === bId);
    if (a && a.courting === bId) { a.courting = null; a.courtshipDay = 0; }
    if (b && b.courting === aId) { b.courting = null; b.courtshipDay = 0; }
    return !!(a || b);
  }

  /** Pregnancy (Breeding): mark a mother pregnant until
   * the due day. Called by Society at conception. */
  setPregnancy(motherId: number, dueDay: number, conceivedDay: number): boolean {
    const m = this.people.find((q) => q.id === motherId);
    if (!m || m.sex !== 'female') return false;
    m.pregnant = { dueDay, conceivedDay };
    return true;
  }

  /** Pregnancy (Breeding): clear a pregnancy (birth, or the
   * mother is gone). */
  clearPregnancy(motherId: number): boolean {
    const m = this.people.find((q) => q.id === motherId);
    if (!m) return false;
    m.pregnant = null;
    return true;
  }

  setPersonCarried(id: number, wood: number, food: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.carried = Math.max(0, wood);
    p.food = Math.max(0, food);
    return true;
  }

  // — Valdrin V3 kingdom hooks (called by main.ts from
  // KingdomSystems; the sim never calls these itself). —

  /** Kill a person with a forced death cause (justice,
   * plague): health drops to zero, die() runs on the next
   * tick and records the forced cause. */
  killPerson(id: number, cause: string): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.pendingDeathCause = cause;
    p.needs.health = 0;
    return true;
  }

  /** Jail a person until a day (justice): they still eat
   * and rest, but do no work and go nowhere. */
  jailPerson(id: number, untilDay: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.jailedUntil = Math.max(p.jailedUntil, Math.floor(untilDay));
    p.state = 'idle';
    p.wait = 4;
    p.target = null;
    p.path = [];
    p.pathI = 0;
    return true;
  }

  /** Exile a person to another settlement (justice): they
   * move house, lose their military post, and start over
   * there. */
  exilePerson(id: number, site: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p || site < 0 || site >= this.sites.length) return false;
    const dest = this.sites[site];
    const door = this.doorstepFor(dest.x, dest.y);
    p.site = site;
    p.homeX = dest.x;
    p.homeY = dest.y;
    p.doorX = door.x;
    p.doorY = door.y;
    p.militaryPost = null;
    p.courting = null;
    p.courtshipDay = 0;
    p.state = 'idle';
    p.wait = 4;
    p.target = null;
    p.path = [];
    p.pathI = 0;
    this.version++;
    return true;
  }

  /** Set a person's belief (faith spreads person to
   * person through the kingdom layer). */
  setFaith(id: number, faith: FaithId): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.faith = faith;
    return true;
  }

  // — Special traits (WorldBox traits): the player gives
  // and removes them from the tap-to-inspect card; births
  // rarely carry one. The life record keeps the current
  // set, so the chronicle remembers who carried what. —

  /** Replace a person's special traits outright (save
   * restore, probe setup). Unknown ids are dropped. */
  setSpecial(id: number, traits: SpecialTraitId[]): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.special = [...new Set(traits.filter((t) => SPECIAL_TRAIT_IDS.includes(t)))];
    const rec = this.lives.get(id);
    if (rec) rec.special = [...p.special];
    this.version++;
    return true;
  }

  /** Give one special trait (no-op if already carried). */
  giveSpecial(id: number, trait: SpecialTraitId): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p || !SPECIAL_TRAIT_IDS.includes(trait)) return false;
    if (p.special.includes(trait)) return true;
    p.special = [...p.special, trait];
    const rec = this.lives.get(id);
    if (rec) rec.special = [...p.special];
    this.version++;
    return true;
  }

  /** Remove one special trait (no-op if not carried). */
  removeSpecial(id: number, trait: SpecialTraitId): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p || !SPECIAL_TRAIT_IDS.includes(trait)) return false;
    if (!p.special.includes(trait)) return true;
    p.special = p.special.filter((t) => t !== trait);
    const rec = this.lives.get(id);
    if (rec) rec.special = [...p.special];
    this.version++;
    return true;
  }

  /** Step interval for one person, in game-minutes (probe
   * and test only): the same number the step timer runs on,
   * so a trait's speed effect is directly readable. */
  stepIntervalFor(id: number): number | null {
    const p = this.people.find((q) => q.id === id);
    return p ? this.stepInterval(p) : null;
  }

  /** Add (or take, with a negative n) coin. */
  addCoin(id: number, n: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.coin = Math.max(0, p.coin + Math.floor(n));
    return true;
  }

  /** Record how a dead person was laid to rest (burial):
   * the life record keeps it forever. */
  recordBurial(id: number, kind: 'burn' | 'grove'): boolean {
    const rec = this.lives.get(id);
    if (!rec) return false;
    rec.burial = kind;
    return true;
  }

  setPersonSeeds(id: number, wheat: number, barley: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.seeds = { wheat: Math.max(0, wheat), barley: Math.max(0, barley) };
    return true;
  }

  setPersonGrain(id: number, grain: number, flour: number, bread: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.grain = Math.max(0, grain);
    p.flour = Math.max(0, flour);
    p.bread = Math.max(0, bread);
    return true;
  }

  setPersonFruitSeed(id: number, species: string, n: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.fruitSeed = n > 0 ? { species, n: Math.floor(n) } : null;
    return true;
  }

  /** Set the ore a person carries (probe only). */
  setPersonOre(id: number, patch: Partial<OreCarried>): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    for (const k of Object.keys(patch) as Array<keyof OreCarried>) {
      p.ore[k] = Math.max(0, Math.floor(patch[k] ?? 0));
    }
    return true;
  }

  /** Set the stone a person carries (probe only). */
  setPersonStone(id: number, n: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.stone = Math.max(0, Math.floor(n));
    return true;
  }

  /** Set a person's axe and pick (probe only): a metal
   * tool starts at full durability unless given. */
  setPersonTool(id: number, tool: Tool, toolWear?: number, pick?: Pick, pickWear?: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    p.tool = tool;
    p.toolWear = toolWear ?? (tool === 'copper' ? TOOL_DURABILITY.copper : tool === 'bronze' ? TOOL_DURABILITY.bronze : tool === 'iron' ? TOOL_DURABILITY.iron : 0);
    if (pick !== undefined) {
      p.pick = pick;
      p.pickWear = pickWear ?? (pick === 'copper' ? PICK_DURABILITY.copper : pick === 'bronze' ? PICK_DURABILITY.bronze : pick === 'iron' ? PICK_DURABILITY.iron : 0);
    }
    return true;
  }

  /** Equip an existing citizen levy member using real carried
   * materials or ingots in their settlement store. One weapon and
   * one armour piece per person; no equipment is conjured. */
  armCitizen(id: number): { weapon: Weapon; armor: Armor } | null {
    const p = this.people.find(q => q.id === id);
    if (!p) return null;
    const stone = p.knowledge.levelOf('stone-cutting');
    const smelting = p.knowledge.levelOf('smelting');
    const bronze = p.knowledge.levelOf('bronze');
    const iron = p.knowledge.levelOf('iron-smelting');
    const smithing = skillLevel(p.skills.smithing);
    if (p.weapon === 'none') {
      if (iron >= 4 && smithing >= 2 && this.industry.take(p.site, 'iron', 1) === 1) p.weapon = 'iron-spear';
      else if (bronze >= 3 && smithing >= 1 && this.industry.take(p.site, 'bronze', 1) === 1) p.weapon = 'bronze-spear';
      else if (smelting >= 3 && smithing >= 1 && this.industry.take(p.site, 'copper', 1) === 1) p.weapon = 'copper-spear';
      else if (stone >= 3 && p.carried >= 2 && p.stone >= 1) { p.carried -= 2; p.stone -= 1; p.weapon = 'stone-spear'; }
    }
    if (p.armor === 'none') {
      const stock=this.industry.summary().stores.find(s=>s.site===p.site)?.stock;
      if (iron >= 4 && smithing >= 2 && (stock?.iron??0)>=2 && this.industry.take(p.site, 'iron', 2) === 2) p.armor = 'iron-mail';
      else if (bronze >= 3 && smithing >= 1 && (stock?.bronze??0)>=2 && this.industry.take(p.site, 'bronze', 2) === 2) p.armor = 'bronze-mail';
    }
    return { weapon: p.weapon, armor: p.armor };
  }

  /** Set a person's skill XP (probe only). */
  setPersonSkills(id: number, patch: Partial<Record<SkillId, number>>): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    for (const k of Object.keys(patch) as SkillId[]) {
      p.skills[k] = Math.max(0, Math.floor(patch[k] ?? 0));
    }
    return true;
  }

  /** Add stock to a site granary (probe only). */
  addGranary(site: number, kind: GranaryKind, n: number): boolean {
    if (site < 0 || site >= this.sites.length) return false;
    this.farm.store(site, kind, n);
    if (kind === 'grain' && !this.farm.granarySpot(site)) this.findGranarySpot(site);
    this.version++;
    return true;
  }

  /** Take stock from a site granary (Valdrin V3 taxes /
   * trade): returns how much was actually taken. */
  takeGranary(site: number, kind: GranaryKind, n: number): number {
    if (site < 0 || site >= this.sites.length) return 0;
    const taken = this.farm.take(site, kind, n);
    if (taken > 0) this.version++;
    return taken;
  }

  /** Study a topic preserved in a written book. The reader must
   * live at the book's settlement and satisfy the discovery's
   * prerequisite; reading advances the same Knowledge engine
   * used by observation, experimentation and practice. */
  studyFromBook(id:number,discoveryId:string,bookSite:number):
    {status:'observed'|'experimented'|'discovered'|'practiced'|'mastered'|'blocked'|'already-known'|'busy';level:number}|null {
    const p=this.people.find(q=>q.id===id);
    const def=DISCOVERIES.find(d=>d.id===discoveryId);
    if(!p||!def)return null;
    const level=p.knowledge.levelOf(discoveryId);
    if(p.site!==bookSite)return {status:'blocked',level};
    if(this.criticalNeed(p))return {status:'busy',level};
    // A deliberate reading command can interrupt ordinary work,
    // but never an urgent survival action.
    if(!['idle','rest','guard'].includes(p.state)){
      if(p.target)this.claimed.delete(key(p.target.x,p.target.y));
      p.target=null;p.path=[];p.pathI=0;p.state='idle';p.wait=0;
    }
    if(def.prereq&&p.knowledge.levelOf(def.prereq.id)<def.prereq.level)return {status:'blocked',level};
    if(level===0){
      p.knowledge.observe(discoveryId);this.developMind(p, 4);this.version++;
      return {status:'observed',level:1};
    }
    if(level===1||level===2){
      const result=p.knowledge.attempt(discoveryId,p.traits,skillLevel(p.skills.toolmaking),()=>this.rng());
      this.developMind(p, result.success ? 14 : 4);
      this.version++;
      return {status:result.success?'discovered':'experimented',level:result.level};
    }
    if(level===3||level===4){
      const next=p.knowledge.practice(discoveryId,50+p.traits.memory*0.4);
      this.developMind(p, 12);
      this.version++;
      return {status:next>level?(next>=5?'mastered':'practiced'):'practiced',level:next};
    }
    return {status:'already-known',level};
  }

  /** Load carried military rations from a real settlement granary.
   * Only citizens close to their home granary can draw supplies;
   * bread and fruit are removed from shared stores, not created. */
  issueMilitaryRations(id:number,amount=2):{bread:number;fruit:number}|null {
    const p=this.people.find(q=>q.id===id);
    if(!p||!Number.isFinite(amount)||amount<=0)return null;
    const spot=this.farm.granarySpot(p.site);
    if(!spot||Math.hypot(p.x-spot.x,p.y-spot.y)>18)return {bread:0,fruit:0};
    const room=Math.max(0,4-p.bread-p.food);
    const wanted=Math.min(room,Math.max(0,Math.floor(amount)));
    if(wanted<=0)return {bread:0,fruit:0};
    const bread=this.farm.take(p.site,'bread',wanted);
    const fruit=this.farm.take(p.site,'fruit',wanted-bread);
    p.bread+=bread;p.food+=fruit;
    if(bread+fruit>0)this.version++;
    return {bread,fruit};
  }

  /** The farm's fields, granaries and orchards (probe/inspect). */
  farmSummary(): ReturnType<Farm['summary']> {
    return this.farm.summary();
  }

  /** Add stock to a site metal store (probe only). */
  addMetal(site: number, kind: MetalStockKind, n: number): boolean {
    if (site < 0 || site >= this.sites.length) return false;
    this.industry.store(site, kind, n);
    this.version++;
    return true;
  }

  /** Take stock from a site metal store (Valdrin V3 taxes
   * / trade / minting): returns how much was taken. */
  takeMetal(site: number, kind: MetalStockKind, n: number): number {
    if (site < 0 || site >= this.sites.length) return 0;
    const taken = this.industry.take(site, kind, n);
    if (taken > 0) this.version++;
    return taken;
  }

  /** The industry's furnaces and metal stores (probe/inspect). */
  industrySummary(): ReturnType<Industry['summary']> {
    return this.industry.summary();
  }

  furnacesList(): Furnace[] {
    return this.industry.furnaces.map((f) => ({ ...f, job: f.job ? { ...f.job } : null }));
  }

  fieldAt(x: number, y: number): { site: number; variety: CropVariety } | null {
    return this.farm.fieldAt(x, y);
  }

  granaryAt(site: number): { grain: number; flour: number; bread: number; fruit: number; spot: { x: number; y: number } | null } {
    const g = this.farm.granary(site);
    return { ...g, spot: this.farm.granarySpot(site) };
  }

  /** One real mill session for a person (probe only): the
   * same doMill the brain runs. */
  millPerson(id: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    return this.doMill(p);
  }

  /** One real bake for a person (probe only): the same
   * doBake the brain runs at a lit fire. */
  bakePerson(id: number): boolean {
    const p = this.people.find((q) => q.id === id);
    if (!p) return false;
    return this.doBake(p);
  }

  /** Build a furnace for a person (probe only): the same
   * cost, spot and knowledge checks the brain runs, placed
   * at once. Returns the furnace, or null. */
  buildFurnacePerson(id: number): Furnace | null {
    const p = this.people.find((q) => q.id === id);
    if (!p || !this.canBuildFurnace(p)) return null;
    this.finishBuildFurnace(p);
    return this.industry.furnaceAtSite(p.site);
  }

  /** Load one real smelt for a person (probe only): the
   * same loadSmelt the brain runs at the furnace — fuel
   * first, then the ore. Returns null with no furnace. */
  smeltPerson(id: number, kind: SmeltKind): { ok: boolean; job: SmeltKind | null } | null {
    const p = this.people.find((q) => q.id === id);
    if (!p) return null;
    const f = this.industry.furnaceAtSite(p.site);
    if (!f) return null;
    const ok = this.loadSmelt(p, f, kind);
    return { ok, job: f.job ? f.job.kind : null };
  }

  /** Make one real metal tool for a person (probe only):
   * the same doMakeTool the brain runs at the furnace. */
  makeToolPerson(id: number): { tool: Tool; pick: Pick; toolWear: number; pickWear: number } | null {
    const p = this.people.find((q) => q.id === id);
    if (!p) return null;
    if (!this.industry.furnaceAtSite(p.site)) return null;
    this.doMakeTool(p);
    return { tool: p.tool, pick: p.pick, toolWear: p.toolWear, pickWear: p.pickWear };
  }

  /** One real experiment attempt for a person (probe only):
   * the same attempt() the brain runs, with the same success
   * chance and the same effects. */
  experimentPerson(id: number, disc: string): { success: boolean; level: number; tool: Tool } | null {
    const p = this.people.find((q) => q.id === id);
    if (!p) return null;
    const res = this.runExperiment(p, disc);
    return { success: res.success, level: res.level, tool: p.tool };
  }

  /** One real teaching attempt between two people (probe
   * only): the same teachFrom the brain runs when neighbours
   * meet. */
  teachPerson(teacherId: number, learnerId: number, disc: string): { taught: boolean; level: number } | null {
    const t = this.people.find((q) => q.id === teacherId);
    const l = this.people.find((q) => q.id === learnerId);
    if (!t || !l) return null;
    const res = l.knowledge.teachFrom(t.knowledge, disc, l.traits.memory, this.rng, teachGivesBonus(t.special));
    if (res.taught) t.teaches++;
    return res;
  }
}
