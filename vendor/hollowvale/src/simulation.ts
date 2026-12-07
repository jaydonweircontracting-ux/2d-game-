// The Long Run — a self-playing world, in the spirit of the video
// "I Gave 100 People a Fantasy World for 10,000 Years" (The Long
// Run, Dec 2026). A program that plays itself: one year per tick,
// towns with food, births and deaths, named people with eight
// traits whose traits decide what they do. No dragons here — the
// threat is the Burning, a wildfire that sweeps the fire-chain
// every 60 years. The people can learn its rhythm, nail up a
// calendar, and from then on hide in time.
//
// The engine is pure and deterministic: the same seed always
// builds the same history, so it never needs saving — only the
// year you stopped watching.

/** Small seeded RNG (mulberry32), same pattern as dungeon.ts. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const BURNING_FIRST_YEAR = 23;
export const BURNING_PERIOD = 60;

export interface SimTraits {
  courage: number;
  cunning: number;
  animalAffinity: number;
  ambition: number;
  caution: number;
  curiosity: number;
  faith: number;
  craft: number;
}

export interface SimPerson {
  id: number;
  first: string;
  last: string;
  family: string;
  age: number;
  role: string;
  townId: number;
  traits: SimTraits;
  alive: boolean;
  /** Year they died, once dead. */
  diedYear: number | null;
  /** How this person feels, 0..1 — low mood breaks people. */
  mood: number;
  /** What they want most right now: food, home, work, rest, kin. */
  need: string;
  /** The name of the person they share their life with, if any. */
  partner: string | null;
}

export interface SimTown {
  id: number;
  name: string;
  /** Map position, 0..100 in both axes. */
  x: number;
  y: number;
  pop: number;
  food: number;
  founded: number;
  realm: string;
  /** Within reach of the fire-chain: burns when the Burning comes. */
  nearChain: boolean;
  hasArchive: boolean;
  /** Which of the six continents this town stands on. */
  continent: number;
}

export interface SimTech {
  id: string;
  name: string;
  year: number;
  lost: boolean;
}

export interface SimLogEntry {
  year: number;
  text: string;
}

/** A discovery worth remembering — the audience's favourite
 * moments: a new land, a ruined city, the calendar itself. */
export interface SimDiscovery {
  year: number;
  kind: 'land' | 'city' | 'calendar' | 'tech' | 'beast';
  text: string;
}

/** One of the six continents of the world. x/y are map
 * positions (0..100); lon/lat place it on the globe. */
export interface SimContinent {
  id: number;
  name: string;
  x: number;
  y: number;
  lon: number;
  lat: number;
}

export const CONTINENTS: SimContinent[] = [
  { id: 0, name: 'The Green Coast', x: 28, y: 60, lon: -60, lat: 20 },
  { id: 1, name: 'The Old Land', x: 72, y: 30, lon: 40, lat: 35 },
  { id: 2, name: 'The Red Mountains', x: 68, y: 70, lon: 60, lat: -10 },
  { id: 3, name: 'The Far Isles', x: 14, y: 24, lon: -140, lat: 45 },
  { id: 4, name: 'The North Reach', x: 50, y: 12, lon: -10, lat: 65 },
  { id: 5, name: 'The Southlands', x: 38, y: 88, lon: -30, lat: -55 },
];

const FIRST_NAMES = [
  'Tim', 'Rosa', 'Lucy', 'Seth', 'Fay', 'Adah', 'Cole', 'Tilda', 'Mara',
  'Eben', 'Wren', 'Silas', 'Nora', 'Bram', 'Ida', 'Joss', 'Petra', 'Hale',
  'Odo', 'Mira', 'Tomas', 'Elowen', 'Garrick', 'Sable', 'Ruth', 'Amos',
];
const SURNAMES = [
  'Jay', 'Ellis', 'Bray', 'Paige', 'Thornfield', 'Willowbrook',
  'Hazelwood', 'Fernwood', 'Oakley', 'Birchwood', 'Meadowlark',
  'Brookfield', 'Holloway', 'Thistledown', 'Wrenfield',
];
const TOWN_NAMES = [
  'Ashgrove', 'Saltmir', 'Longwick', 'Redfield', 'Oakridge',
  'Grey Ridge', 'Fenthorp', 'Millbrook', 'Thornwick', 'Foxglove',
  'Barrowgate', 'Willowmere', 'Copperton', 'Bramblewick', 'Emberfield',
  'Stonehollow', 'Ashford', 'Rowanwood', 'Ivybrook', 'Mosswood',
  'Sagewood', 'Bramblewood', 'Stonebridge',
];

export const TECH_LADDER: { id: string; name: string }[] = [
  { id: 'copper', name: 'Copper tools' },
  { id: 'iron', name: 'Iron working' },
  { id: 'gunpowder', name: 'Gunpowder' },
  { id: 'guns', name: 'Guns' },
  { id: 'printing', name: 'Printing' },
  { id: 'steam', name: 'Steam' },
];

const NEEDS = ['food', 'home', 'work', 'rest', 'kin'];

/** A town's carrying capacity grows as the people learn more —
 * and as the centuries pass, towns simply hold more people. */
function townCap(techCount: number, year: number): number {
  return (2500 + techCount * 4500) * (1 + year / 8000);
}

export class LongRunSim {
  readonly seed: number;
  year = 0;
  towns: SimTown[] = [];
  notables: SimPerson[] = [];
  log: SimLogEntry[] = [];
  techs: SimTech[] = [];
  calendarKnown = false;
  /** Every burning year the records remember. */
  burningYears: number[] = [];
  dead = 0;
  /** The discoveries the audience watches for. */
  discoveries: SimDiscovery[] = [];
  /** Continents the people have set foot on. */
  discoveredContinents = new Set<number>([0]);
  /** RimWorld's storyteller: tension rises in quiet years and
   * falls after a crisis; while calmUntil is ahead, no war or
   * plague fires — the story breathes between disasters. */
  tension = 0.3;
  calmUntil = 0;
  private ruinedCityFound = false;
  private rng: () => number;
  private nextPersonId = 1;
  private nextTownId = 1;
  private usedTownNames = new Set<string>();

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32((seed * 2654435761 + 0x9e3779b9) | 0);
    this.techs.push({ id: 'copper', name: 'Copper tools', year: 0, lost: false });
    // The wreck gave them iron — but iron is a loan from a dead
    // ship, and the loan runs out.
    this.techs.push({ id: 'iron', name: 'Iron working', year: 0, lost: false });
    // The arrivals begin as a temporary camp, not a named town or
    // kingdom. A permanent settlement is named only after the people
    // have survived, grown, and established a lasting community.
    const camp: SimTown = {
      id: this.nextTownId++, name: '',
      x: 30, y: 62, pop: 100, food: 220, founded: 0,
      realm: '', nearChain: false, hasArchive: false,
      continent: 0,
    };
    this.towns.push(camp);
    // The four the story follows: the cook who leads, the potter,
    // the scribe who will count the years, and the man who sails
    // for home and never comes back.
    this.addNotable('Tim', 'Ellis', 41, 'cook and leader of the camp', camp.id, { ambition: 0.6, caution: 0.7, craft: 0.8 });
    this.addNotable('Rosa', 'Jay', 29, 'potter', camp.id, { craft: 0.9, curiosity: 0.6 });
    this.addNotable('Lucy', 'Bray', 14, 'scribe', camp.id, { curiosity: 0.95, cunning: 0.7 });
    this.addNotable('Seth', 'Paige', 33, 'sailor', camp.id, { courage: 0.9, ambition: 0.5 });
    this.say(0, 'One hundred settlers come ashore on an empty continent. Fifteen families, every one can read. They build a temporary camp above the beach. It has no town name, borders, or kingdom yet.');
  }

  /** Everyone alive, across all towns. */
  get people(): number {
    return this.towns.reduce((n, t) => n + t.pop, 0);
  }

  /** The next year the Burning comes, or null once the calendar
   * has run past every burning this history will ever see. */
  get nextBurning(): number {
    for (let y = BURNING_FIRST_YEAR; y <= 10000; y += BURNING_PERIOD) {
      if (y > this.year) return y;
    }
    return 10043;
  }

  get knownTechs(): SimTech[] {
    return this.techs.filter((t) => !t.lost);
  }

  private rand(): number {
    return this.rng();
  }

  private pick<T>(arr: T[]): T {
    return arr[Math.floor(this.rand() * arr.length)];
  }

  private say(year: number, text: string): void {
    this.log.push({ year, text });
  }

  /** A discovery goes into the log AND the Discoveries list. */
  private sayDiscovery(year: number, kind: SimDiscovery['kind'], text: string): void {
    this.log.push({ year, text });
    this.discoveries.push({ year, kind, text });
  }

  private traits(partial: Partial<SimTraits>): SimTraits {
    const base: SimTraits = {
      courage: 0.3 + this.rand() * 0.5,
      cunning: 0.3 + this.rand() * 0.5,
      animalAffinity: 0.2 + this.rand() * 0.6,
      ambition: 0.2 + this.rand() * 0.6,
      caution: 0.3 + this.rand() * 0.5,
      curiosity: 0.2 + this.rand() * 0.6,
      faith: 0.3 + this.rand() * 0.5,
      craft: 0.2 + this.rand() * 0.6,
    };
    return { ...base, ...partial };
  }

  private addNotable(first: string, last: string, age: number, role: string, townId: number, partial: Partial<SimTraits>): SimPerson {
    const p: SimPerson = {
      id: this.nextPersonId++, first, last, family: last, age,
      role, townId, traits: this.traits(partial), alive: true, diedYear: null,
      mood: 0.55 + this.rand() * 0.25, need: this.pick(NEEDS), partner: null,
    };
    this.notables.push(p);
    return p;
  }

  private techKnown(id: string): boolean {
    return this.techs.some((t) => t.id === id && !t.lost);
  }

  private discoverTech(id: string, line: string): void {
    const existing = this.techs.find((t) => t.id === id);
    if (existing && !existing.lost) return;
    if (existing) {
      existing.lost = false;
      existing.year = this.year;
    } else {
      this.techs.push({ id, name: TECH_LADDER.find((t) => t.id === id)?.name ?? id, year: this.year, lost: false });
    }
    if (line) this.say(this.year, line);
  }

  private loseTech(id: string, line: string): void {
    const t = this.techs.find((x) => x.id === id && !x.lost);
    if (!t) return;
    t.lost = true;
    this.say(this.year, line);
  }

  /** Advance one year. */
  tick(): void {
    this.year += 1;
    const y = this.year;

    // — Scripted milestones, the spine of the story. —
    if (y === 1) {
      this.killInTown(this.towns[0], 6, 'buried above the beach');
      this.say(1, 'The first winter is hard. Tim Ellis rations the grain and sends hunters out in pairs. Six of the hundred are buried above the beach.');
    }
    if (y === 2) {
      this.say(2, 'The books are copied onto clay, because paper rots and clay lasts. Every seventh day the priest reads from the hearth book.');
    }
    if (y === 9) {
      this.say(9, 'Seth Paige cannot stand waiting. He takes three people in a small boat to find the way home, and never returns. Weeks later a broken oar washes up, with tooth marks as long as a hand.');
      this.killInTown(this.towns[0], 4, 'lost at sea');
    }
    if (y === 34) {
      this.loseTech('iron', 'Year 34: the last iron from the wreck is gone. There are too few miners, charcoal burners and smiths to make more. The families go back to copper.');
    }
    if (y === 44) {
      this.killNotable('Tim', 'Ellis', 'dies of old age');
      this.say(44, `Tim Ellis dies of old age. His family expects to lead ${this.towns[0]?.name || 'the settlement'}; the people choose another house instead, and something is said at the meeting house that nobody forgets.`);
    }

    // — The Burning: every 60 years the fire-chain burns. —
    if ((y - BURNING_FIRST_YEAR) % BURNING_PERIOD === 0) {
      this.burningYears.push(y);
      this.burning(y);
    }

    // The first permanent settlement is named by its people, not by
    // world generation. Until then the arrivals remain an unnamed camp.
    const firstCamp = this.towns[0];
    if (firstCamp && !firstCamp.name && y >= 10 && firstCamp.pop >= 110) {
      const name = this.pick(TOWN_NAMES);
      this.usedTownNames.add(name);
      firstCamp.name = name;
      firstCamp.realm = name;
      firstCamp.founded = y;
      firstCamp.hasArchive = true;
      this.say(y, `The families make the camp permanent, raise their first lasting homes, and agree on a name: ${name}. It is the first settlement of the new world.`);
    }

    // — Each town lives its year: food, births, deaths. —
    for (const town of [...this.towns]) {
      this.townYear(town);
    }

    // — People move, split, fight, sicken, learn. —
    this.foundTowns();
    this.secessions();
    this.wars();
    this.plagues();
    this.techProgress();
    this.carefulMoves();
    this.relationships();
    this.hunts();
    this.ageNotables();
    this.findRuinedCity();
    // The storyteller breathes: tension climbs in quiet years,
    // and a crisis buys a stretch of calm after it.
    if (y >= this.calmUntil) this.tension = Math.min(1, this.tension + 0.02);
    else this.tension = Math.max(0.1, this.tension - 0.01);
  }

  /** Advance many years at once (fast-forward). */
  tickYears(n: number): void {
    for (let i = 0; i < n; i++) this.tick();
  }

  private burning(y: number): void {
    const exposed = this.towns.filter((t) => t.nearChain);
    if (this.calendarKnown) {
      this.say(y, `The Burning comes on the very morning the calendar names. Bells ring, people go into the valleys, children into the cellars — and nobody dies. From now on these people know when the sky will burn.`);
      return;
    }
    if (y === BURNING_FIRST_YEAR) {
      this.say(y, 'The children hear a sound like a storm that does not stop. Over the fire mountains to the west, a river of fire heads one way, and where it passes the forests burn. The camp is far away, so the fire never reaches it — but nobody sleeps.');
      return;
    }
    let dead = 0;
    for (const t of exposed) {
      dead += this.killInTown(t, Math.round(t.pop * (0.1 + this.rand() * 0.15)), 'burned in the Burning');
    }
    if (exposed.length === 0) {
      this.say(y, 'The Burning sweeps the fire-chain again, far from any town. The forests burn; the people watch the glow from their hills and count the years.');
    } else {
      this.say(y, `The Burning comes again, and this time it reaches the towns. ${dead} people die in the fire.`);
    }
    if (y === BURNING_FIRST_YEAR + BURNING_PERIOD) {
      // The second burning: a scribe counts the years between them.
      this.calendarKnown = true;
      const next = y + BURNING_PERIOD;
      this.sayDiscovery(y, 'calendar', `Lucy Bray reads back through the clay records and finds the burning years: ${BURNING_FIRST_YEAR} and ${y} — sixty years apart. She nails up a calendar: the next burning comes in Year ${next}. Half of ${this.towns[0]?.name || 'the settlement'} doubts it.`);
    }
  }

  private townYear(town: SimTown): void {
    if (town.pop <= 0) return;
    const techBonus = this.knownTechs.length * 0.04;
    // Harvest: usually enough, sometimes a bad year.
    const badYear = this.rand() < 0.12;
    const harvest = badYear ? 0.55 : 0.95 + this.rand() * 0.25 + techBonus;
    town.food += Math.round(town.pop * (harvest - 1));
    if (town.food < 0) {
      // Hunger: the store is empty, people starve.
      const starved = Math.min(town.pop - 1, Math.round(-town.food * 0.5) + 1);
      town.food = 0;
      const died = this.killInTown(town, starved, 'starved');
      if (died >= 20) this.say(this.year, `Hunger in ${town.name || 'the camp'}. The stores are empty, and ${died} people starve before the spring.`);
    }
    const fed = town.food > town.pop ? 1 : 0.7;
    // Crowding: a town can only hold so many. Births slow as the
    // town fills toward its carrying capacity, so the world grows
    // by founding new towns instead of one town eating the sky.
    const cap = townCap(this.knownTechs.length, this.year);
    const room = Math.max(0.1, 1 - town.pop / (cap * 5));
    const births = Math.round(town.pop * 0.038 * fed * room);
    const deaths = Math.round(town.pop * 0.02);
    town.pop += births - deaths;
    if (town.pop < 1) town.pop = 1;
    this.dead += deaths;
  }

  private killInTown(town: SimTown, n: number, _cause: string): number {
    const died = Math.max(0, Math.min(town.pop - 1, n));
    town.pop -= died;
    this.dead += died;
    return died;
  }

  private foundTowns(): void {
    const cap = townCap(this.knownTechs.length, this.year);
    for (const town of [...this.towns]) {
      if (!town.name || town.pop < cap) continue;
      if (this.rand() > 0.5) continue;
      if (this.towns.length >= 90) continue;
      let name = TOWN_NAMES.find((n) => !this.usedTownNames.has(n));
      if (!name) {
        // The named towns run out long before the world does.
        const pre = ['Ash', 'Thorn', 'Mill', 'Stone', 'Willow', 'Bramble', 'Ember', 'Fox', 'Barrow', 'Copper', 'Rowan', 'Ivy', 'Moss', 'Sage', 'Oak', 'Birch', 'Hazel', 'Fern'];
        const suf = ['ford', 'wick', 'ton', 'bury', 'field', 'hollow', 'mere', 'gate', 'wood', 'bridge', 'shire', 'mouth'];
        for (let tries = 0; tries < 20 && !name; tries++) {
          const candidate = this.pick(pre) + this.pick(suf);
          if (!this.usedTownNames.has(candidate)) name = candidate;
        }
      }
      if (!name) continue;
      this.usedTownNames.add(name);
      const settlers = Math.round(town.pop * 0.12);
      town.pop -= settlers;
      const nearChain = this.rand() < 0.35;
      // One crossing in a while, a boat finds a whole new
      // continent — the world gets bigger, and so does the story.
      const undiscovered = CONTINENTS.filter((c) => !this.discoveredContinents.has(c.id));
      const newLand = this.year > 400 && undiscovered.length > 0 && this.rand() < 0.15;
      const continent = newLand ? this.pick(undiscovered) : CONTINENTS[town.continent];
      if (newLand) this.discoveredContinents.add(continent.id);
      const nt: SimTown = {
        id: this.nextTownId++, name,
        x: newLand
          ? Math.max(4, Math.min(96, continent.x + (this.rand() * 16 - 8)))
          : Math.max(4, Math.min(96, town.x + (this.rand() * 36 - 18))),
        y: newLand
          ? Math.max(4, Math.min(96, continent.y + (this.rand() * 16 - 8)))
          : Math.max(4, Math.min(96, town.y + (this.rand() * 36 - 18))),
        pop: settlers, food: settlers * 2, founded: this.year,
        realm: town.realm, nearChain, hasArchive: this.rand() < 0.5,
        continent: continent.id,
      };
      this.towns.push(nt);
      if (newLand) {
        this.sayDiscovery(this.year, 'land', `Sailors find ${continent.name} across the sea — a new continent, empty and green. ${settlers} people sail to settle it, and the world gets bigger.`);
      } else {
        this.say(this.year, `${settlers} people leave ${town.name} and found ${name} ${nt.nearChain ? 'near the fire-chain' : 'in the green valleys'}.`);
      }
    }
  }

  private secessions(): void {
    if (this.towns.length < 2) return;
    for (const town of this.towns) {
      if (town.pop < 2000 || town.realm === town.name) continue;
      if (this.rand() > 0.02) continue;
      const leader = this.notables.find((p) => p.alive && p.townId === town.id && p.traits.ambition > 0.6);
      const oldRealm = town.realm;
      town.realm = town.name;
      this.say(this.year, `${town.name} is too big for one throne. ${leader ? `${leader.first} ${leader.last} raises its people` : 'Its people'} break away from ${oldRealm}, and the realm is split for the first time.`);
      return;
    }
  }

  private wars(): void {
    if (this.towns.length < 2) return;
    if (this.year < this.calmUntil) return;
    const realms = [...new Set(this.towns.map((t) => t.realm))];
    if (realms.length < 2) return;
    const ambition = Math.max(0, ...this.notables.filter((p) => p.alive).map((p) => p.traits.ambition));
    if (this.rand() > (0.008 + ambition * 0.02) * (0.4 + this.tension)) return;
    const a = this.pick(this.towns);
    const b = this.pick(this.towns.filter((t) => t.realm !== a.realm));
    if (!b) return;
    const guns = this.techKnown('guns');
    const dead = Math.round(Math.min(a.pop, b.pop) * (guns ? 0.08 + this.rand() * 0.1 : 0.03 + this.rand() * 0.05));
    this.killInTown(a, Math.round(dead / 2), 'fell in war');
    this.killInTown(b, Math.round(dead / 2), 'fell in war');
    const leader = this.notables.find((p) => p.alive && p.traits.ambition > 0.7);
    const flank = this.rand() < 0.5;
    this.say(this.year, `${a.realm} marches on ${b.name}${guns ? ', and the war is fought with bullets' : ''}. ${flank ? 'Half the army goes round by night and falls on the enemy flank. ' : ''}${dead} people die${leader ? `, and ${leader.first} ${leader.last} keeps ${leader.first === 'Tilda' ? 'her' : 'his'} own town as a realm of its own` : ''}.`);
    // A crisis buys a stretch of calm — the storyteller breathes.
    this.calmUntil = this.year + 5 + Math.floor(this.rand() * 15);
    this.tension = 0.15;
    if (this.rand() < 0.5) {
      this.say(this.year, 'The years turn quiet. The towns rebuild, the fields grow, and nobody marches.');
    }
    // A sacked town can lose its archive — and the knowledge with it.
    if (b.hasArchive && this.rand() < 0.3) {
      b.hasArchive = false;
      const known = this.techs.filter((t) => !t.lost && t.id !== 'copper');
      if (known.length > 0) {
        const lost = this.pick(known);
        this.loseTech(lost.id, `The army takes ${b.name}, and the archive burns with every book in it. ${lost.name} is forgotten.`);
      }
    }
  }

  private plagues(): void {
    if (this.year < 300) return;
    if (this.year < this.calmUntil) return;
    if (this.rand() > 0.004 * (0.4 + this.tension)) return;
    const start = this.pick(this.towns);
    const hit = [start, ...this.towns.filter((t) => t !== start && this.rand() < 0.4)].slice(0, 3);
    let dead = 0;
    for (const t of hit) dead += this.killInTown(t, Math.round(t.pop * (0.15 + this.rand() * 0.15)), 'died of plague');
    this.say(this.year, `A plague runs along the trade roads. It takes ${dead} people${hit.length > 1 ? ` across ${hit.length} towns` : ` in ${start.name}`}, and the harvests fail behind it.`);
    this.calmUntil = this.year + 5 + Math.floor(this.rand() * 12);
    this.tension = 0.15;
  }

  private techProgress(): void {
    const pop = this.people;
    // Iron again, once there are enough hands to mine, burn
    // charcoal and smith — the bottleneck of the first century.
    if (!this.techKnown('iron') && pop >= 300 && this.year > 100) {
      this.discoverTech('iron', 'The smiths learn to make iron again — miners, charcoal burners and smiths, all in one town at last. The age of copper is over.');
    }
    if (!this.techKnown('gunpowder') && pop >= 5000 && this.year > 500) {
      this.learnTech('gunpowder', 'Somebody mixes a black powder that bursts into flame. Which do they point it at first? Each other.');
    }
    if (!this.techKnown('guns') && this.techKnown('gunpowder') && pop >= 20000 && this.year > 900) {
      this.learnTech('guns', 'The first guns — iron tubes that spit lead. Hunters bring down a beast with a single shot, and wars are fought with bullets now.');
    }
    if (!this.techKnown('printing') && pop >= 40000 && this.year > 1500) {
      this.learnTech('printing', 'Printing arrives at last. The clay tablets are copied a hundred times over, and no single fire can take the words away again.');
    }
    if (!this.techKnown('steam') && pop >= 200000 && this.year > 3000) {
      this.learnTech('steam', 'Steam comes to the workshops — and sometimes slips away again when a plague shrinks a kingdom and the works close. But the books still say how.');
    }
  }

  /** Learn a tech: the first time it is a discovery for the
   * list; when it was lost and comes back, the books are simply
   * remembered again — no second discovery. */
  private learnTech(id: string, firstLine: string): void {
    const seenBefore = this.techs.some((t) => t.id === id);
    if (!seenBefore) {
      this.sayDiscovery(this.year, 'tech', firstLine);
      this.discoverTech(id, '');
    } else {
      const name = TECH_LADDER.find((t) => t.id === id)?.name ?? id;
      this.discoverTech(id, '');
      this.say(this.year, `${name} is remembered again — the books still say how, and the workshops open their doors.`);
    }
  }

  private carefulMoves(): void {
    // A careful leader moves a town out of the fire's path.
    for (const town of this.towns) {
      if (!town.nearChain || this.calendarKnown) continue;
      const leader = this.notables.find((p) => p.alive && p.townId === town.id);
      if (!leader || leader.traits.caution < 0.7) continue;
      if (this.rand() > 0.05) continue;
      town.nearChain = false;
      this.say(this.year, `A careful ${leader.role === 'cook and leader of the camp' ? 'leader' : 'queen'} moves ${town.name} out of the fire's path, stone by stone, before the next burning.`);
    }
  }

  /** People pair up, grieve, and sometimes break — the Dwarf
   * Fortress half of the world: a person is more than a number. */
  private relationships(): void {
    const alive = this.notables.filter((p) => p.alive);
    // Pairing: two unpartnered people of the same realm may marry
    // — one notable per town means same-town pairing almost never
    // fires, so the realm is the matchmaker.
    const realmOf = (p: SimPerson): string => this.towns.find((t) => t.id === p.townId)?.realm ?? '';
    for (const p of alive) {
      if (p.partner) continue;
      if (this.rand() > 0.04) continue;
      const other = alive.find((q) => q !== p && !q.partner && realmOf(q) === realmOf(p));
      if (!other) continue;
      p.partner = `${other.first} ${other.last}`;
      other.partner = `${p.first} ${p.last}`;
      if (this.rand() < 0.3) {
        const town = this.towns.find((t) => t.id === p.townId);
        this.say(this.year, `${p.first} ${p.last} and ${other.first} ${other.last} are married${town ? ` in ${town.name}` : ''}, and the whole town eats and drinks.`);
      }
    }
    // A person worn down to nothing breaks, and everyone sees it.
    for (const p of alive) {
      if (p.mood > 0.25 || this.rand() > 0.01) continue;
      this.say(this.year, `${p.first} ${p.last} breaks down in the middle of the market and cannot work for a season. The town looks after ${p.first === 'Tilda' ? 'her' : 'him'}, and slowly the light comes back.`);
      p.mood = 0.5;
    }
  }

  /** Hunters, with guns once they have them — a beast's hide is
   * worth a farm, and a gun makes the hunt short. */
  private hunts(): void {
    if (this.year < 50 || this.rand() > 0.06) return;
    const town = this.pick(this.towns);
    const guns = this.techKnown('guns');
    this.say(this.year, guns
      ? `Hunters with guns take a great beast beyond ${town.name} — one shot, where a spear would have taken a dozen men. Its hide is worth a farm.`
      : `Hunters from ${town.name} track a great beast for three days and bring it down with spears. The whole town feasts.`);
  }

  /** One day, explorers walk into the dead cities of the old
   * land and learn, twelve centuries late, how the empire fell. */
  private findRuinedCity(): void {
    if (this.ruinedCityFound || this.year < 1200 || this.rand() > 0.005) return;
    this.ruinedCityFound = true;
    this.sayDiscovery(this.year, 'city', 'Explorers walk into a ruined city in the Old Land, its streets grown over with trees. In the library the books are still there, and they say how the old empire fell: plague. Twelve hundred years later, they finally find out.');
  }

  private ageNotables(): void {
    for (const p of this.notables) {
      if (!p.alive) continue;
      p.age += 1;
      // Mood drifts with the years — hunger and war wear a
      // person down, a wedding or a good harvest lifts them.
      p.mood += (this.rand() - 0.48) * 0.06;
      p.mood = Math.max(0.05, Math.min(0.95, p.mood));
      if (this.rand() < 0.05) p.need = this.pick(NEEDS);
      if (p.age > 68 && this.rand() < (p.age - 68) * 0.04) {
        this.killNotable(p.first, p.last, 'dies of old age');
      }
    }
    // A dead leader is replaced by the next generation.
    for (const town of this.towns) {
      const hasLeader = this.notables.some((p) => p.alive && p.townId === town.id);
      if (hasLeader || town.pop < 200) continue;
      if (this.rand() > 0.1) continue;
      const family = this.pick(SURNAMES);
      const np = this.addNotable(this.pick(FIRST_NAMES), family, 20 + Math.floor(this.rand() * 20), `leader of ${town.name}`, town.id, {});
      this.say(this.year, `${np.first} ${np.last} takes up the leading of ${town.name}.`);
    }
  }

  private killNotable(first: string, last: string, cause: string): void {
    const p = this.notables.find((x) => x.alive && x.first === first && x.last === last);
    if (!p) return;
    p.alive = false;
    p.diedYear = this.year;
    this.say(this.year, `${first} ${last} ${cause}.`);
    if (p.partner) {
      const partner = this.notables.find((x) => x.alive && `${x.first} ${x.last}` === p.partner);
      if (partner) {
        partner.mood = Math.max(0.05, partner.mood - 0.35);
        partner.partner = null;
        this.say(this.year, `${partner.first} ${partner.last} grieves for ${first} ${last}, and does not smile for a year.`);
      }
    }
  }
}
