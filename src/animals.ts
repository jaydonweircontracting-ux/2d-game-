// animals.ts — persistent, deterministic wildlife and food-web simulation.
// Individuals live on the same seeded world as plants, climate and people.
// The model is intentionally regional and day-stepped: no per-frame animal AI.

import { hash2 } from './world';

export type AnimalSpecies = 'rabbit' | 'deer' | 'boar' | 'fox' | 'wolf' | 'bear' | 'bird' | 'fish' | 'insect';
export type AnimalDiet = 'herbivore' | 'omnivore' | 'carnivore';
export type AnimalState = 'forage' | 'drink' | 'flee' | 'hunt' | 'rest' | 'migrate' | 'dead' | 'court';

export interface Animal {
  id: number;
  /** Shared by animals born into the same wild herd/flock/school. */
  groupId: number;
  species: AnimalSpecies;
  domesticated: boolean;
  ownerSite: number | null;
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  age: number;
  hunger: number;
  thirst: number;
  health: number;
  energy: number;
  sex: 'female' | 'male';
  state: AnimalState;
  mateCooldown: number;
  alive: boolean;
  deadAt?: number;
  /** Pregnancy (Breeding): the day the young is born and
   * the father's id, or null. Mating starts it; the
   * offspring appears on the due day, not the same day. */
  pregnant: { dueDay: number; fatherId: number } | null;
  /** Courtship (Breeding): the female id this male is
   * approaching, or null. */
  courting: number | null;
}

export interface AnimalRender extends Animal {
  walking: boolean;
  heading: number;
  walkPhase: number;
}

interface AnimalVisual {
  x: number;
  y: number;
  heading: number;
  walkPhase: number;
  walking: boolean;
  targetX: number;
  targetY: number;
  roamCounter: number;
}

export interface AnimalWorld {
  terrainAt(x: number, y: number): string;
  biomeAt(x: number, y: number): string;
  temperatureAt(x: number, y: number): number;
  plantAt?(x: number, y: number): { stage: string; kind: string } | null;
}

export interface AnimalSpeciesInfo {
  diet: AnimalDiet;
  maturity: number;
  lifespan: number;
  speed: number;
  biomes: string[];
  prey: AnimalSpecies[];
  color: string;
  size: number;
}

export const ANIMAL_SPECIES: Record<AnimalSpecies, AnimalSpeciesInfo> = {
  rabbit: { diet: 'herbivore', maturity: 24, lifespan: 900, speed: 3, biomes: ['grassland','forest','denseForest','wetland','tundra'], prey: [], color: '#b99a70', size: 0.34 },
  deer: { diet: 'herbivore', maturity: 90, lifespan: 2200, speed: 4, biomes: ['grassland','forest','denseForest','wetland','tundra'], prey: [], color: '#a97845', size: 0.62 },
  boar: { diet: 'omnivore', maturity: 110, lifespan: 1800, speed: 3, biomes: ['forest','denseForest','grassland','wetland'], prey: ['rabbit'], color: '#695044', size: 0.58 },
  fox: { diet: 'carnivore', maturity: 100, lifespan: 1500, speed: 4, biomes: ['grassland','forest','denseForest','tundra'], prey: ['rabbit','bird'], color: '#d56e32', size: 0.42 },
  wolf: { diet: 'carnivore', maturity: 150, lifespan: 1900, speed: 5, biomes: ['forest','denseForest','grassland','tundra','snow'], prey: ['rabbit','deer','boar'], color: '#777b83', size: 0.58 },
  bear: { diet: 'omnivore', maturity: 240, lifespan: 4200, speed: 3, biomes: ['forest','denseForest','mountain','tundra'], prey: ['rabbit','deer','boar','fish'], color: '#59402f', size: 0.78 },
  bird: { diet: 'omnivore', maturity: 45, lifespan: 1100, speed: 5, biomes: ['grassland','forest','denseForest','wetland','beach','desert','tundra'], prey: ['insect'], color: '#d7d1b7', size: 0.24 },
  fish: { diet: 'omnivore', maturity: 60, lifespan: 1300, speed: 3, biomes: ['ocean','lake','freshwater'], prey: [], color: '#7bb7c8', size: 0.32 },
  insect: { diet: 'herbivore', maturity: 5, lifespan: 120, speed: 2, biomes: ['grassland','forest','denseForest','wetland','beach','desert','tundra'], prey: [], color: '#9b8b42', size: 0.12 },
};

const clamp = (v: number, lo = 0, hi = 100): number => Math.max(lo, Math.min(hi, v));
const key = (x: number, y: number): string => `${x},${y}`;

export interface WildlifeStats {
  day: number;
  total: number;
  bySpecies: Record<AnimalSpecies, number>;
  births: number;
  deaths: number;
  predation: number;
  starvation: number;
  /** Females currently carrying young (Breeding). */
  pregnant: number;
}

/** Gestation in days (Breeding): about half the species'
 * maturity — a rabbit carries for 12 days, a deer for 45,
 * a bear for 120. Minimum 5 days so even insects gestate. */
export function gestationDays(species: AnimalSpecies): number {
  return Math.max(5, Math.round(ANIMAL_SPECIES[species].maturity * 0.5));
}

/** Render scale by age (Breeding): young animals start at
 * 45% of adult size and grow to full size at maturity.
 * Exported so the renderer and tests read the same number. */
export function animalScale(age: number, maturity: number): number {
  if (age >= maturity) return 1;
  return 0.45 + 0.55 * (age / maturity);
}

export class Wildlife {
  private animals = new Map<number, Animal>();
  private visuals = new Map<number, AnimalVisual>();
  private nextId = 1;
  private nextGroupId = 1;
  private populatedRegions = new Set<string>();
  private lastDay = 0;
  private births = 0;
  private deaths = 0;
  private predation = 0;
  private starvation = 0;
  private readonly seed: number;
  private readonly world: AnimalWorld;

  constructor(seed: number, world: AnimalWorld, startX: number, startY: number) {
    this.seed = seed | 0;
    this.world = world;
    this.populate(startX, startY);
  }

  private random(id: number, day: number, salt = 0): number {
    return hash2(id * 17 + salt, day * 31 + salt * 7, this.seed ^ 0x71f15e);
  }

  private create(species: AnimalSpecies, x: number, y: number, age = 0, groupId = this.nextGroupId++): Animal {
    const id = this.nextId++;
    const a: Animal = {
      id, groupId, species, domesticated: false, ownerSite: null, homeX: Math.round(x), homeY: Math.round(y), x: Math.round(x), y: Math.round(y), age,
      hunger: 12 + this.random(id, 1) * 22,
      thirst: 10 + this.random(id, 2) * 22,
      health: 100, energy: 70 + this.random(id, 3) * 30,
      sex: this.random(id, 4) < 0.5 ? 'female' : 'male',
      state: 'rest', mateCooldown: 0, alive: true,
      pregnant: null, courting: null,
    };
    this.animals.set(id, a);
    this.visuals.set(id, { x: a.x, y: a.y, heading: 0, walkPhase: this.random(id, 0, 77) * Math.PI * 2, walking: false, targetX: a.x, targetY: a.y, roamCounter: 0 });
    return a;
  }

  private suitable(species: AnimalSpecies, x: number, y: number): boolean {
    const terrain = this.world.terrainAt(x, y);
    const biome = this.world.biomeAt(x, y);
    if (species === 'fish') return terrain === 'water' || terrain === 'shallow';
    if (terrain === 'water' || terrain === 'shallow' || terrain === 'rock') return false;
    return ANIMAL_SPECIES[species].biomes.includes(biome);
  }

  /** Seed a 480-tile region once. Wildlife is generated from the
   * world seed and region coordinates, so travelling far from the
   * starting area reveals new local ecosystems without duplicates. */
  private populateRegion(regionX: number, regionY: number): void {
    const cx = regionX * 480;
    const cy = regionY * 480;
    const radius = 232;
    const spacing = 24;
    const landCap = 12;
    const fishCap = 4;
    const insectCap = 4;
    const speciesFor = (biome: string, r: number): AnimalSpecies | null => {
      if (biome === 'desert' || biome === 'beach') return r < 0.65 ? 'bird' : null;
      if (biome === 'snow' || biome === 'tundra') return r < 0.38 ? 'rabbit' : r < 0.68 ? 'wolf' : r < 0.9 ? 'deer' : null;
      if (biome === 'mountain') return r < 0.35 ? 'bear' : r < 0.7 ? 'wolf' : null;
      if (biome === 'wetland') return r < 0.3 ? 'boar' : r < 0.55 ? 'deer' : r < 0.8 ? 'bird' : 'rabbit';
      return r < 0.27 ? 'rabbit' : r < 0.48 ? 'deer' : r < 0.62 ? 'boar'
        : r < 0.75 ? 'fox' : r < 0.86 ? 'wolf' : r < 0.94 ? 'bird' : 'bear';
    };

    let landCount = 0;
    for (let gy = -radius; gy <= radius && landCount < landCap; gy += spacing) {
      for (let gx = -radius; gx <= radius && landCount < landCap; gx += spacing) {
        const x = cx + gx + Math.floor(hash2(gx, gy, this.seed ^ regionX ^ 0x51a7) * 9) - 4;
        const y = cy + gy + Math.floor(hash2(gx, gy, this.seed ^ regionY ^ 0x51a8) * 9) - 4;
        if (hash2(gx, gy, this.seed ^ regionX ^ regionY ^ 0xa11a1) < 0.055) continue;
        const biome = this.world.biomeAt(x, y);
        const species = speciesFor(biome, hash2(gx, gy, this.seed ^ regionX ^ regionY ^ 0xa11a2));
        if (!species || !this.suitable(species, x, y)) continue;
        const groupSize = 2 + Math.floor(hash2(gx, gy, this.seed ^ regionX ^ regionY ^ 0xa11a4) * 2);
        const groupId = this.nextGroupId++;
        for (let n = 0; n < groupSize && landCount < landCap; n++) {
          const ox = n === 0 ? 0 : Math.round((hash2(gx + n, gy, this.seed ^ 0xa11a5) - 0.5) * 7);
          const oy = n === 0 ? 0 : Math.round((hash2(gx, gy + n, this.seed ^ 0xa11a6) - 0.5) * 7);
          const ax = x + ox, ay = y + oy;
          if (!this.suitable(species, ax, ay)) continue;
          const age = Math.floor(hash2(ax, ay, this.seed ^ 0xa11a3) * ANIMAL_SPECIES[species].maturity * 1.7);
          this.create(species, ax, ay, age, groupId);
          landCount++;
        }
      }
    }

    let fishCount = 0;
    for (let gy = -radius; gy <= radius && fishCount < fishCap; gy += 30) {
      for (let gx = -radius; gx <= radius && fishCount < fishCap; gx += 30) {
        const x = cx + gx, y = cy + gy;
        const t = this.world.terrainAt(x, y);
        if ((t !== 'water' && t !== 'shallow') || hash2(gx, gy, this.seed ^ regionX ^ regionY ^ 0xf15) < 0.9) continue;
        const groupId = this.nextGroupId++;
        const count = Math.min(2 + Math.floor(hash2(gx, gy, this.seed ^ 0xf16) * 2), fishCap - fishCount);
        for (let n = 0; n < count; n++) {
          const ax = x + n - 1, ay = y + (n % 2);
          if (this.suitable('fish', ax, ay)) { this.create('fish', ax, ay, 30, groupId); fishCount++; }
        }
      }
    }

    let insectCount = 0;
    for (let gy = -radius; gy <= radius && insectCount < insectCap; gy += 32) {
      for (let gx = -radius; gx <= radius && insectCount < insectCap; gx += 32) {
        const x = cx + gx, y = cy + gy;
        if (!this.suitable('insect', x, y) || hash2(gx, gy, this.seed ^ regionX ^ regionY ^ 0x1a5ec7) < 0.985) continue;
        const groupId = this.nextGroupId++;
        const count = Math.min(2, insectCap - insectCount);
        for (let n = 0; n < count; n++) {
          this.create('insect', x + n, y, 3, groupId);
          insectCount++;
        }
      }
    }
  }

  /** Populate the current region and its neighbours as the camera explores.
   * The infinite procedural world therefore has wildlife everywhere suitable
   * habitats exist, not just within a fixed radius of the starting spawn. */
  ensureRegion(x: number, y: number): void {
    const rx = Math.floor(x / 480);
    const ry = Math.floor(y / 480);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const key = `${rx + dx},${ry + dy}`;
      if (this.populatedRegions.has(key)) continue;
      this.populatedRegions.add(key);
      this.populateRegion(rx + dx, ry + dy);
    }
  }

  private populate(cx: number, cy: number): void {
    this.ensureRegion(cx, cy);
  }

  private nearbyWater(x: number, y: number): boolean {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const t = this.world.terrainAt(x + dx, y + dy);
      if (t === 'water' || t === 'shallow') return true;
    }
    return false;
  }

  private move(a: Animal, tx: number, ty: number, day: number): void {
    const info = ANIMAL_SPECIES[a.species];
    let bestX = a.x, bestY = a.y, best = -Infinity;
    for (let dy = -info.speed; dy <= info.speed; dy++) {
      for (let dx = -info.speed; dx <= info.speed; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > info.speed) continue;
        const x = a.x + dx, y = a.y + dy;
        if (!this.suitable(a.species, x, y)) continue;
        if (a.domesticated && Math.hypot(x - a.homeX, y - a.homeY) > 9 && Math.hypot(a.x - a.homeX, a.y - a.homeY) <= Math.hypot(x - a.homeX, y - a.homeY)) continue;
        const dist = Math.hypot(tx - x, ty - y);
        const score = -dist + this.random(a.id, day, dx * 13 + dy * 29) * 1.5;
        if (score > best) { best = score; bestX = x; bestY = y; }
      }
    }
    a.x = bestX; a.y = bestY;
  }

  private die(a: Animal, byPredator: boolean, starvation: boolean): void {
    if (!a.alive) return;
    a.alive = false; a.state = 'dead'; a.deadAt = this.lastDay + 1; this.deaths++;
    if (byPredator) this.predation++;
    if (starvation) this.starvation++;
  }

  private tick(a: Animal, day: number, live: Animal[]): void {
    if (!a.alive) return;
    const info = ANIMAL_SPECIES[a.species];
    const r = this.random(a.id, day);
    a.age++;
    a.hunger = clamp(a.hunger + (info.diet === 'carnivore' ? 5.2 : 4.2));
    a.thirst = clamp(a.thirst + 5.5);
    a.energy = clamp(a.energy + (r < 0.45 ? 5 : -2));
    if (a.mateCooldown > 0) a.mateCooldown--;

    // Severe weather/temperature gradually harms animals outside their tolerance.
    const temp = this.world.temperatureAt(a.x, a.y);
    if ((temp < 0.08 && a.species !== 'wolf' && a.species !== 'bear') || (temp > 0.96 && a.species === 'rabbit')) a.health -= 2;
    if (a.hunger >= 100 || a.thirst >= 100) a.health -= 8;
    if (a.health <= 0 || a.age > info.lifespan) { this.die(a, false, a.hunger >= 90); return; }
    // Captured livestock gradually return to the settlement's grazing range.
    if (a.domesticated && Math.hypot(a.x - a.homeX, a.y - a.homeY) > 8) this.move(a, a.homeX, a.homeY, day);

    // Predators select the closest eligible prey in their hunting radius.
    let huntedToday = false;
    if (info.prey.length) {
      let prey: Animal | null = null, dist = 7;
      for (const other of live) {
        if (!other.alive || !info.prey.includes(other.species)) continue;
        const d = Math.hypot(other.x - a.x, other.y - a.y);
        if (d < dist) { dist = d; prey = other; }
      }
      if (prey && dist <= 1.5 && this.random(a.id, day, 91) < 0.72) {
        this.die(prey, true, false);
        a.hunger = clamp(a.hunger - (prey.species === 'deer' ? 65 : 42));
        a.state = 'hunt'; huntedToday = true;
      } else if (prey && dist < 7 && a.energy > 15) {
        a.state = 'hunt'; huntedToday = true; this.move(a, prey.x, prey.y, day);
      }
    }

    // Flee from nearby predators.
    let fledToday = false;
    if (a.alive && info.diet !== 'carnivore') {
      const threat = live.find(o => o.alive && ANIMAL_SPECIES[o.species].prey.includes(a.species) && Math.hypot(o.x-a.x,o.y-a.y) < 5);
      if (threat) {
        a.state = 'flee'; fledToday = true;
        this.move(a, a.x + (a.x - threat.x) * 3, a.y + (a.y - threat.y) * 3, day);
      }
    }

    if (a.alive && a.thirst > 45) {
      if (this.nearbyWater(a.x, a.y)) { a.thirst = clamp(a.thirst - 65); a.state = 'drink'; }
      else this.move(a, a.x + (r < 0.5 ? 1 : -1) * 5, a.y + (r < 0.5 ? -1 : 1) * 5, day);
    }
    if (a.alive && a.hunger > 38 && info.diet !== 'carnivore') {
      const plant = this.world.plantAt?.(a.x, a.y);
      if (a.species === 'fish' && this.nearbyWater(a.x, a.y)) {
        a.hunger = clamp(a.hunger - 28); a.state = 'forage';
      } else if (plant && plant.stage !== 'dead') {
        a.hunger = clamp(a.hunger - (a.species === 'insect' ? 16 : plant.kind === 'tree' ? 22 : 34));
        a.state = 'forage';
      } else {
        this.move(a, a.x + Math.round((r - 0.5) * 8), a.y + Math.round((this.random(a.id, day, 17) - 0.5) * 8), day);
        const nearbyPlant = this.world.plantAt?.(a.x, a.y);
        if (nearbyPlant && nearbyPlant.stage !== 'dead') a.hunger = clamp(a.hunger - 26);
        a.state = 'forage';
      }
    } else if (a.alive && a.hunger > 38 && info.diet === 'omnivore' && this.random(a.id, day, 21) < 0.35) {
      a.hunger = clamp(a.hunger - 18); a.state = 'forage';
    }
    if (a.alive && a.energy < 20) a.state = 'rest';

    // Pregnancy (Breeding): a due mother gives birth now —
    // the young appears on the due day, not the day of
    // mating. The mother must still be alive and healthy
    // enough; a dead mother's pregnancy dies with her.
    if (a.alive && a.sex === 'female' && a.pregnant && day >= a.pregnant.dueDay && this.animals.size < 600) {
      const child = this.create(a.species, a.x + (r < 0.5 ? 1 : -1), a.y + (r < 0.5 ? -1 : 1), 0, a.groupId);
      child.domesticated = a.domesticated; child.ownerSite = a.ownerSite; child.homeX = a.homeX; child.homeY = a.homeY;
      child.hunger = 5; child.health = 100; child.energy = 80;
      a.pregnant = null; this.births++;
    }

    // Courtship (Breeding): a healthy adult male approaches
    // the nearest eligible female of his species and stays
    // near her — mating happens when he is close, it is not
    // a teleport. He does not court on a day he fled or
    // hunted (same-day flags, not the stale state field).
    if (a.alive && a.sex === 'male' && a.age >= info.maturity && a.mateCooldown === 0 && a.health > 65 && !fledToday && !huntedToday) {
      let female: Animal | null = null, dist = 13;
      for (const other of live) {
        if (!other.alive || other.species !== a.species || other.sex !== 'female') continue;
        if (other.age < info.maturity || other.mateCooldown !== 0 || other.health <= 65 || other.hunger >= 48 || other.pregnant) continue;
        const d = Math.hypot(other.x - a.x, other.y - a.y);
        if (d < dist) { dist = d; female = other; }
      }
      if (female) {
        a.courting = female.id;
        a.state = 'court';
        if (dist > 2) this.move(a, female.x, female.y, day);
      } else {
        a.courting = null;
      }
    }

    // Mate only when a healthy adult female has a nearby adult male.
    // Mating starts a pregnancy (Breeding) — the young is
    // born after the species' gestation, not on the spot.
    if (a.alive && a.sex === 'female' && a.age >= info.maturity && a.mateCooldown === 0 && !a.pregnant && a.health > 65 && a.hunger < 48 && this.random(a.id, day, 33) < 0.025 && this.animals.size < 600) {
      const mate = live.find(o => o.alive && o.species === a.species && o.sex === 'male' && o.age >= info.maturity && o.mateCooldown === 0 && Math.hypot(o.x-a.x,o.y-a.y) <= 4);
      if (mate) {
        a.pregnant = { dueDay: day + gestationDays(a.species), fatherId: mate.id };
        mate.courting = null;
        a.mateCooldown = 180; mate.mateCooldown = 180;
      }
    }
  }

  advanceToDay(day: number): void {
    const target = Math.max(1, Math.floor(day));
    if (target <= this.lastDay) return;
    for (let d = this.lastDay + 1; d <= target; d++) {
      const live = [...this.animals.values()].filter(a => a.alive);
      for (const a of live) this.tick(a, d, live);
      for (const [id, a] of this.animals) if (!a.alive && a.deadAt !== undefined && d - a.deadAt > 30) this.animals.delete(id);
      this.lastDay = d;
    }
  }

  spawn(species: AnimalSpecies, x: number, y: number): Animal | null {
    if (this.animals.size >= 600 || !this.suitable(species, Math.round(x), Math.round(y))) return null;
    return this.create(species, x, y, 0);
  }

  /** Probe only: move an animal to a tile (sets up
   * courtship/pregnancy observations without waiting for
   * two animals to wander into range). */
  teleportAnimal(id: number, x: number, y: number): boolean {
    const a = this.animals.get(id);
    if (!a || !a.alive || !this.suitable(a.species, Math.round(x), Math.round(y))) return false;
    a.x = Math.round(x); a.y = Math.round(y);
    this.visuals.set(id, { x: a.x, y: a.y, heading: 0, walkPhase: 0, walking: false, targetX: a.x, targetY: a.y, roamCounter: 0 });
    return true;
  }

  /** Probe only: start a pregnancy for a healthy adult
   * female now, bypassing the mating roll but not the
   * species' gestation. Returns the due day, or null. */
  forcePregnant(femaleId: number): { dueDay: number } | null {
    const a = this.animals.get(femaleId);
    if (!a || !a.alive || a.sex !== 'female' || a.age < ANIMAL_SPECIES[a.species].maturity || a.pregnant) return null;
    const dueDay = this.lastDay + gestationDays(a.species);
    a.pregnant = { dueDay, fatherId: -1 };
    a.mateCooldown = 180;
    return { dueDay };
  }

  /** Nearby living wildlife, used by the NPC learning and hunting systems. */
  nearby(x: number, y: number, radius: number): Animal[] {
    return [...this.animals.values()]
      .filter(a => a.alive && Math.hypot(a.x - x, a.y - y) <= radius)
      .map(a => ({ ...a }));
  }

  /** A successful hunt kills one nearby animal and returns real meat. */
  hunt(id: number, x: number, y: number): { food: number; species: AnimalSpecies } | null {
    const a = this.animals.get(id);
    if (!a || !a.alive || a.domesticated || Math.hypot(a.x - x, a.y - y) > 2.2) return null;
    const meat: Partial<Record<AnimalSpecies, number>> = {
      rabbit: 3, deer: 9, boar: 8, fox: 2, wolf: 2, bear: 10, bird: 1, fish: 2,
    };
    const food = meat[a.species] ?? 0;
    if (!food) return null;
    this.die(a, false, false);
    return { food, species: a.species };
  }

  /** Harvest surplus settlement livestock while preserving a breeding group. */
  slaughter(id: number, x: number, y: number, site: number): { food: number; species: AnimalSpecies } | null {
    const a = this.animals.get(id);
    if (!a || !a.alive || !a.domesticated || a.ownerSite !== site || Math.hypot(a.x - x, a.y - y) > 2.2) return null;
    const herd = [...this.animals.values()].filter(o => o.alive && o.domesticated && o.ownerSite === site && o.species === a.species);
    if (herd.length <= 2) return null; // keep a breeding pair
    const meat: Partial<Record<AnimalSpecies, number>> = { rabbit: 3, deer: 9, boar: 8, bird: 1 };
    const food = meat[a.species] ?? 0;
    if (!food) return null;
    this.die(a, false, false);
    return { food, species: a.species };
  }

  /** Capture a small, non-dangerous wild animal for a settlement's herd. */
  capture(id: number, x: number, y: number, site: number, homeX = x, homeY = y): boolean {
    const a = this.animals.get(id);
    if (!a || !a.alive || a.domesticated || Math.hypot(a.x - x, a.y - y) > 2.2) return false;
    if (!['rabbit', 'deer', 'boar', 'bird'].includes(a.species)) return false;
    a.domesticated = true;
    a.ownerSite = site;
    a.homeX = Math.round(homeX);
    a.homeY = Math.round(homeY);
    a.groupId = -Math.max(1, site + 1);
    a.state = 'rest';
    return true;
  }

  healAt(x: number, y: number): boolean {
    const animal = this.at(x, y);
    if (!animal) return false;
    const stored = this.animals.get(animal.id);
    if (!stored) return false;
    stored.health = 100; stored.hunger = Math.min(stored.hunger, 20); stored.thirst = Math.min(stored.thirst, 20);
    return true;
  }

  /** Animate continuous, low-speed wandering between simulation day ticks.
   * Animals choose short, biome-valid destinations and keep roaming even
   * while the world clock is paused. Daily needs/predation remain day-stepped. */
  updateVisuals(dt: number): void {
    const stepTime = Math.max(0, Math.min(0.1, dt));
    for (const a of this.animals.values()) {
      if (!a.alive) { this.visuals.delete(a.id); continue; }
      let v = this.visuals.get(a.id);
      if (!v) {
        v = { x: a.x, y: a.y, heading: 0, walkPhase: 0, walking: false, targetX: a.x, targetY: a.y, roamCounter: 0 };
        this.visuals.set(a.id, v);
      }
      // If the day simulation selected a distant destination, let that
      // decision take priority over the current idle-wander destination.
      if (Math.hypot(a.x - v.x, a.y - v.y) > 4) {
        v.targetX = a.x; v.targetY = a.y;
      }
      if (a.domesticated && Math.hypot(v.x - a.homeX, v.y - a.homeY) > 8) {
        v.targetX = a.homeX; v.targetY = a.homeY;
      }
      let dx = v.targetX - v.x;
      let dy = v.targetY - v.y;
      let distance = Math.hypot(dx, dy);
      if (distance < 0.06) {
        v.x = v.targetX; v.y = v.targetY;
        a.x = Math.round(v.x); a.y = Math.round(v.y);
        v.roamCounter++;
        const herd = [...this.animals.values()].filter(other =>
          other.alive && other.id !== a.id && other.groupId === a.groupId && other.species === a.species
        );
        const herdX = herd.length ? herd.reduce((sum, other) => sum + other.x, a.x) / (herd.length + 1) : a.x;
        const herdY = herd.length ? herd.reduce((sum, other) => sum + other.y, a.y) / (herd.length + 1) : a.y;
        const choices: Array<{x:number;y:number;score:number}> = [];
        for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) {
          const d = Math.hypot(ox, oy);
          if (d < 1 || d > 3 || !this.suitable(a.species, a.x + ox, a.y + oy)) continue;
          if (a.domesticated && Math.hypot(a.x + ox - a.homeX, a.y + oy - a.homeY) > 9) continue;
          const randomScore = hash2(a.id + v.roamCounter * 17, ox * 31 + oy * 47, this.seed ^ 0x77a11);
          const herdDistance = Math.hypot(a.x + ox - herdX, a.y + oy - herdY);
          // Prefer destinations close to the centre of the same-species group.
          const score = randomScore - herdDistance * 0.16;
          choices.push({ x: a.x + ox, y: a.y + oy, score });
        }
        choices.sort((p, q) => q.score - p.score);
        // A short pause at each destination makes movement look natural.
        if (choices.length && v.roamCounter % 3 !== 0) {
          const next = choices[Math.floor(this.random(a.id, v.roamCounter, 73) * choices.length)];
          v.targetX = next.x; v.targetY = next.y;
        } else {
          v.targetX = v.x; v.targetY = v.y;
        }
        dx = v.targetX - v.x; dy = v.targetY - v.y; distance = Math.hypot(dx, dy);
      }
      v.walking = distance > 0.035;
      if (v.walking) {
        v.heading = Math.atan2(dy, dx);
        const speed = 0.48 * (ANIMAL_SPECIES[a.species].speed / 3);
        const travel = Math.min(distance, speed * stepTime);
        v.x += dx / distance * travel;
        v.y += dy / distance * travel;
        v.walkPhase += travel * 7.5;
      }
    }
  }

  renderList(): AnimalRender[] {
    return [...this.animals.values()].filter(a => a.alive).map(a => {
      const v = this.visuals.get(a.id);
      return { ...a, x: v?.x ?? a.x, y: v?.y ?? a.y,
        walking: v?.walking ?? false, heading: v?.heading ?? 0,
        walkPhase: v?.walkPhase ?? 0 };
    });
  }

  list(): Animal[] {
    return [...this.animals.values()].filter(a => a.alive).map(a => ({ ...a }));
  }

  at(x: number, y: number): Animal | null {
    return this.list().find(a => a.x === x && a.y === y) ?? null;
  }

  stats(): WildlifeStats {
    const bySpecies: Record<AnimalSpecies, number> = { rabbit:0,deer:0,boar:0,fox:0,wolf:0,bear:0,bird:0,fish:0,insect:0 };
    let pregnant = 0;
    for (const a of this.animals.values()) if (a.alive) { bySpecies[a.species]++; if (a.pregnant) pregnant++; }
    return { day:this.lastDay,total:Object.values(bySpecies).reduce((s,n)=>s+n,0),bySpecies,births:this.births,deaths:this.deaths,predation:this.predation,starvation:this.starvation,pregnant };
  }
}
