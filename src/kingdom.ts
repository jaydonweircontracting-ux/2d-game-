// kingdom.ts — Valdrin V3 kingdom systems: indirect governance,
// regional markets, coin and taxes, faith, raids/plague/rot,
// burial choices, justice, conquest and rebellion.
//
// An additive daily layer, like Civilization and SocialHistory:
// Society owns families and realm formation; this module reads
// Society's snapshot (kingdoms, families) and the live citizens
// and drives the kingdom-level economy and politics. It never
// invents people, goods or armies — every coin comes from a real
// ingot or a real tax, every wound from damageCitizen, every
// conquest through an existing military company's rally order.
//
// Determinism: every roll is hash(seed, day, ids) — same seed +
// same ordered inputs = identical outcomes. No Math.random here.

import type { SocietyCitizen, SocietySettlement, KingdomRecord } from './society';
import type { GranaryStock, GranaryKind } from './farm';
import type { MetalStock, MetalStockKind } from './industry';
import type { DecreeKind, FaithId, Trade } from './people';

export type FaithName = 'hearth' | 'grove' | 'sky' | 'deep';
export const FAITHS: Array<{ id: FaithName; name: string; blurb: string }> = [
  { id: 'hearth', name: 'the Hearth', blurb: 'fire, home and the keeping of the flame' },
  { id: 'grove', name: 'the Grove', blurb: 'trees, growth and the turning of the seasons' },
  { id: 'sky', name: 'the Sky', blurb: 'stars, wind and the open road' },
  { id: 'deep', name: 'the Deep', blurb: 'water, stone and what lies below' },
];

export type Good = 'grain' | 'flour' | 'bread' | 'fruit' | 'wood' | 'stone' | 'copper' | 'tin' | 'iron' | 'bronze' | 'charcoal';
export const GOODS: Good[] = ['grain', 'flour', 'bread', 'fruit', 'wood', 'stone', 'copper', 'tin', 'iron', 'bronze', 'charcoal'];
/** Base price in coin per unit. */
export const GOOD_BASE_PRICE: Record<Good, number> = {
  grain: 2, flour: 3, bread: 5, fruit: 3, wood: 2, stone: 1,
  copper: 8, tin: 8, iron: 12, bronze: 15, charcoal: 3,
};

export type BurialKind = 'burn' | 'grove';
export type CrimeKind = 'theft' | 'murder';
export type JusticeKind = 'imprison' | 'exile' | 'execute';

export interface LawState {
  /** Share of coin (and grain on tax day) the crown takes. */
  taxRate: number;
  burial: BurialKind;
  /** Coin paid per completed job, per trade. */
  wages: Record<Trade, number>;
  decree: DecreeKind;
  decreeUntil: number;
}

export interface SiteGovernance {
  decree: DecreeKind;
  wages: Record<Trade, number>;
}

export interface KingdomCitizen extends SocietyCitizen {
  food: number;
  carried: number;
  stone: number;
  coin: number;
  faith: FaithId;
  workDone: Record<Trade, number>;
  profession: string;
}

export interface MarketPrice { good: Good; price: number; supply: number }
export interface RaidState {
  id: number; day: number; site: number; kingdomId: number | null;
  strength: number; status: 'marching' | 'battle' | 'done';
  untilDay: number; x: number; y: number;
  /** Empty Island — where the raid comes from: 'land'
   * marches overland, 'sea' lands from black sails off
   * the coast (a coastal site only). */
  origin: 'land' | 'sea';
}
export interface CrimeRecord {
  id: number; day: number; kind: CrimeKind; thiefId: number; victimId: number | null;
  site: number; witnesses: number[]; status: 'open' | 'judged'; verdict: JusticeKind | null;
}
export interface PlagueState { id: number; sinceDay: number; site: number }
export interface ConquestRecord { day: number; site: number; fromKingdom: number | null; toKingdom: number | null; kind: 'conquest' | 'rebellion' }

export interface KingdomEnv {
  granary(site: number): GranaryStock;
  metalStock(site: number): MetalStock;
  furnaceSites: Set<number>;
  /** Empty Island — the settlements with a complete
   * palisade (raiders face double defenders), with a
   * castle (the raid always breaks), and on the coast
   * (pirates can land there from the sea). */
  walledSites: Set<number>;
  castleSites: Set<number>;
  coastalSites: Set<number>;
}

export interface KingdomHooks {
  addCoin(id: number, n: number): void;
  setFaith(id: number, faith: FaithId): void;
  setPersonFood(id: number, food: number): void;
  damageCitizen(id: number, dmg: number): 'fallen' | 'wounded' | null;
  killPerson(id: number, cause: string): boolean;
  jailPerson(id: number, untilDay: number): void;
  exilePerson(id: number, site: number): void;
  takeGranary(site: number, kind: GranaryKind, n: number): number;
  addGranary(site: number, kind: GranaryKind, n: number): void;
  takeMetal(site: number, kind: MetalStockKind, n: number): number;
  addMetal(site: number, kind: MetalStockKind, n: number): void;
  enrichSoil(x: number, y: number, n: number): void;
  orderCompany(companyId: number, x: number, y: number): boolean;
  transferSite(site: number, fromKingdom: number, toKingdom: number | null): boolean;
  recordEvent(day: number, kind: string, title: string, detail: string): void;
  recordBurial(id: number, kind: BurialKind): void;
  toast(title: string): void;
  setGovernance(map: Map<number, SiteGovernance>): void;
}

export interface KingdomSnapshot {
  day: number;
  treasuries: Array<{ kingdomId: number; name: string; coin: number }>;
  laws: Array<{ kingdomId: number; name: string; taxRate: number; burial: BurialKind; wages: Record<Trade, number>; decree: DecreeKind; decreeUntil: number }>;
  markets: Array<{ site: number; prices: MarketPrice[] }>;
  faiths: Array<{ kingdomId: number; name: string; shares: Array<{ faith: FaithName; count: number }> }>;
  plague: PlagueState[];
  raids: RaidState[];
  rotSites: Array<{ site: number; untilDay: number }>;
  crimes: CrimeRecord[];
  unrest: Array<{ kingdomId: number; value: number }>;
  conquests: ConquestRecord[];
  governance: Array<{ site: number; decree: DecreeKind; wages: Record<Trade, number> }>;
}

export interface KingdomSave {
  version: 1;
  treasuries: Array<[number, number]>;
  laws: Array<[number, LawState]>;
  paidWork: Array<[number, Record<Trade, number>]>;
  infected: PlagueState[];
  recoveredUntil: Array<[number, number]>;
  rotSites: Array<[number, number]>;
  raids: RaidState[];
  crimes: CrimeRecord[];
  unrestDays: Array<[number, number]>;
  faithByPerson: Array<[number, FaithName]>;
  coinByPerson: Array<[number, number]>;
  jailed: Array<[number, number]>;
  /** Special traits by person (WorldBox traits): carried
   * traits persist with the person across save/load. */
  specialByPerson: Array<[number, string[]]>;
  nextRaid: number;
  nextCrime: number;
  lastDay: number;
}

const clamp = (v: number, min = 0, max = 100): number => Math.max(min, Math.min(max, v));
const hash = (a: number, b: number, c: number): number => {
  let x = (a * 0x9e3779b1) ^ (b * 0x85ebca6b) ^ (c * 0xc2b2ae35);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d); x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
const TRADES: Trade[] = ['farming', 'mining', 'smithing', 'wood'];
// Default wages rank the trades in exactly the order the
// brain already worked them (farm, smithing, mining,
// wood) — so a realm that never changes its wages plays
// exactly like the pre-kingdom game, and only a wage or
// decree change steers anyone.
const DEFAULT_WAGES: Record<Trade, number> = { farming: 3, mining: 1, smithing: 2, wood: 1 };
/** Mint value in coin per ingot, at the capital's furnace. */
const MINT_VALUE: Record<string, number> = { copper: 10, bronze: 15, iron: 20 };
const MINT_ORDER: Array<'copper' | 'bronze' | 'iron'> = ['copper', 'bronze', 'iron'];
const FOOD_GOODS: Good[] = ['grain', 'flour', 'bread', 'fruit'];
const METAL_GOODS: Good[] = ['copper', 'tin', 'iron', 'bronze', 'charcoal'];

function emptyWork(): Record<Trade, number> {
  return { farming: 0, mining: 0, smithing: 0, wood: 0 };
}

export class KingdomSystems {
  private lastDay = -1;
  private treasuries = new Map<number, number>();
  private laws = new Map<number, LawState>();
  private paidWork = new Map<number, Record<Trade, number>>();
  private infected = new Map<number, PlagueState>();
  private recoveredUntil = new Map<number, number>();
  private rotSites = new Map<number, number>();
  private raids: RaidState[] = [];
  private crimes: CrimeRecord[] = [];
  private unrestDays = new Map<number, number>();
  private conquests: ConquestRecord[] = [];
  private warTargets = new Map<number, { defenderId: number; site: number; companyId: number; orderedDay: number }>();
  private lastAlive = new Map<number, { site: number; x: number; y: number; faith: FaithId; name: string }>();
  private lastMarkets = new Map<number, MarketPrice[]>();
  private lastFaithShares = new Map<number, Array<{ faith: FaithName; count: number }>>();
  private lastUnrest = new Map<number, number>();
  private nextRaid = 1;
  private nextCrime = 1;
  private governance = new Map<number, SiteGovernance>();

  constructor(private seed: number) {}

  /** Daily tick — called once per game day, after Society.update. */
  update(day: number, citizens: KingdomCitizen[], settlements: SocietySettlement[],
    kingdoms: KingdomRecord[], env: KingdomEnv, hooks: KingdomHooks): KingdomSnapshot {
    if (day === this.lastDay) return this.snapshot(day, kingdoms, settlements);
    const elapsed = this.lastDay < 0 ? 1 : Math.max(1, day - this.lastDay);
    this.lastDay = day;
    const alive = new Map(citizens.map((p) => [p.id, p]));
    const bySite = new Map<number, KingdomCitizen[]>();
    for (const p of citizens) {
      const list = bySite.get(p.site) ?? [];
      list.push(p);
      bySite.set(p.site, list);
    }
    const kingdomOfSite = new Map<number, KingdomRecord>();
    for (const k of kingdoms) for (const s of k.sites) kingdomOfSite.set(s, k);
    const leaderFaith = new Map<number, FaithName>();
    for (const k of kingdoms) {
      const leader = alive.get(k.leaderId);
      if (leader?.faith) leaderFaith.set(k.id, leader.faith as FaithName);
    }

    // — 1. Realm state: new kingdoms get laws, a treasury and a
    // leader's faith; dissolved realms drop their books. —
    for (const k of kingdoms) {
      if (!this.laws.has(k.id)) {
        const faith = FAITHS[Math.floor(hash(this.seed, k.id, 7) * FAITHS.length)].id;
        this.laws.set(k.id, { taxRate: 0.1, burial: 'burn', wages: { ...DEFAULT_WAGES }, decree: 'none', decreeUntil: day });
        this.treasuries.set(k.id, 0);
        const leader = alive.get(k.leaderId);
        if (leader && !leader.faith) hooks.setFaith(leader.id, faith);
        hooks.recordEvent(day, 'law', `${k.name} adopts its first laws`,
          `${k.leaderName} sets a tithe of 10%, wages for honest work, and the ${FAITHS.find((f) => f.id === faith)!.name} as the realm's faith.`);
      }
    }
    for (const id of [...this.laws.keys()]) if (!kingdoms.some((k) => k.id === id)) {
      this.laws.delete(id); this.treasuries.delete(id);
    }

    // — 2. Decrees: the leader steers the realm — war footing
    // in wartime, harvest when the granaries run low, a build
    // drive when coin is flush, a rest day now and then. A
    // decree lasts 30 days, then the leader chooses again. —
    for (const k of kingdoms) {
      const law = this.laws.get(k.id)!;
      if (day >= law.decreeUntil) {
        const atWar = k.relations.some((r) => r.status === 'war');
        const granaryTotal = k.sites.reduce((n, s) => n + (env.granary(s).grain + env.granary(s).flour + env.granary(s).bread + env.granary(s).fruit), 0);
        const treasury = this.treasuries.get(k.id) ?? 0;
        const roll = hash(this.seed, k.id, Math.floor(day / 30));
        let decree: DecreeKind = 'none';
        if (atWar) decree = 'war';
        else if (granaryTotal < k.population * 2) decree = 'harvest';
        else if (treasury > 60 && roll < 0.5) decree = 'build';
        else if (roll > 0.92) decree = 'rest';
        if (decree !== law.decree) {
          law.decree = decree;
          law.decreeUntil = day + 30;
          if (decree !== 'none') {
            hooks.recordEvent(day, 'law', `${k.name} proclaims: ${decree}`,
              decree === 'war' ? `${k.leaderName} puts the realm on a war footing — the furnaces and mines come first.`
              : decree === 'harvest' ? `${k.leaderName} calls for a harvest drive — every hand to the fields.`
              : decree === 'build' ? `${k.leaderName} orders a build drive — timber and huts before all else.`
              : `${k.leaderName} declares a day of rest — no work is asked of anyone.`);
          }
        } else {
          law.decreeUntil = day + 30;
        }
        // Wages follow scarcity: the scarcest trade pays best,
        // when the treasury can afford it.
        if (treasury > 20) {
          const scarcity: Record<Trade, number> = {
            farming: env.granary(k.capitalSite).grain,
            mining: env.metalStock(k.capitalSite).oreCopper + env.metalStock(k.capitalSite).oreIron,
            smithing: env.metalStock(k.capitalSite).copper + env.metalStock(k.capitalSite).iron,
            wood: (bySite.get(k.capitalSite) ?? []).reduce((n, p) => n + p.carried, 0),
          };
          const scarcest = TRADES.slice().sort((a, b) => scarcity[a] - scarcity[b])[0];
          for (const t of TRADES) law.wages[t] = t === scarcest ? Math.min(5, DEFAULT_WAGES[t] + 2) : DEFAULT_WAGES[t];
        }
      }
    }

    // — 3. Taxes: on the 30th day, the crown takes its tithe
    // — coin from those who hold it, grain from the granary
    // where they hold none. Grain is worth a coin a unit. —
    if (day % 30 === 0) {
      for (const k of kingdoms) {
        const law = this.laws.get(k.id)!;
        let collected = 0;
        for (const p of citizens.filter((c) => k.sites.includes(c.site))) {
          if (p.coin > 0) {
            const tax = Math.floor(p.coin * law.taxRate);
            if (tax > 0) { hooks.addCoin(p.id, -tax); collected += tax; }
          }
        }
        for (const s of k.sites) {
          const grain = env.granary(s).grain;
          const tax = Math.floor(grain * law.taxRate);
          if (tax > 0) { hooks.takeGranary(s, 'grain', tax); collected += tax; }
        }
        if (collected > 0) {
          this.treasuries.set(k.id, (this.treasuries.get(k.id) ?? 0) + collected);
          hooks.recordEvent(day, 'law', `${k.name} collects the tithe`, `${collected} coin in taxes flows into the treasury of ${k.leaderName}.`);
        }
      }
    }

    // — 4. Wages: honest work is paid from the treasury, in
    // coin, for work done since the last payday. No treasury,
    // no pay — the ledger never invents coin. —
    for (const k of kingdoms) {
      const law = this.laws.get(k.id)!;
      let treasury = this.treasuries.get(k.id) ?? 0;
      if (treasury <= 0) continue;
      for (const p of citizens.filter((c) => k.sites.includes(c.site)).sort((a, b) => a.id - b.id)) {
        const paid = this.paidWork.get(p.id) ?? emptyWork();
        let owed = 0;
        for (const t of TRADES) owed += Math.max(0, p.workDone[t] - paid[t]) * law.wages[t];
        if (owed <= 0) continue;
        const pay = Math.min(owed, treasury);
        if (pay > 0) {
          hooks.addCoin(p.id, pay);
          treasury -= pay;
          this.paidWork.set(p.id, { ...p.workDone });
          if (treasury <= 0) break;
        }
      }
      this.treasuries.set(k.id, treasury);
    }

    // — 5. Minting: the royal mint works the capital's
    // furnace — a real ingot becomes real coin. Copper 10,
    // bronze 15, iron 20. One ingot a day, while the
    // treasury runs below 100. —
    for (const k of kingdoms) {
      const treasury = this.treasuries.get(k.id) ?? 0;
      if (treasury >= 100 || !env.furnaceSites.has(k.capitalSite)) continue;
      const stock = env.metalStock(k.capitalSite);
      for (const metal of MINT_ORDER) {
        if (stock[metal] >= 1) {
          hooks.takeMetal(k.capitalSite, metal, 1);
          this.treasuries.set(k.id, treasury + MINT_VALUE[metal]);
          hooks.recordEvent(day, 'market', `${k.name} mints coin`, `The royal mint strikes ${MINT_VALUE[metal]} coin from a ${metal} ingot at the capital furnace.`);
          break;
        }
      }
    }

    // — 6. Markets: every settlement has its own prices.
    // Glut pushes a price down, shortage pushes it up, and
    // merchants move goods from cheap markets to dear ones
    // — the goods physically travel, and the crown takes a
    // 1-coin tariff on each load. —
    const markets = new Map<number, MarketPrice[]>();
    for (const [site, people] of bySite) {
      const pop = Math.max(1, people.length);
      const g = env.granary(site);
      const m = env.metalStock(site);
      const supply: Record<Good, number> = {
        grain: g.grain, flour: g.flour, bread: g.bread, fruit: g.fruit,
        wood: people.reduce((n, p) => n + p.carried, 0),
        stone: people.reduce((n, p) => n + p.stone, 0),
        copper: m.copper, tin: m.tin, iron: m.iron, bronze: m.bronze, charcoal: m.charcoal,
      };
      const prices: MarketPrice[] = GOODS.map((good) => {
        const ratio = supply[good] / (pop * 2 + 2);
        const price = Math.max(1, Math.round(GOOD_BASE_PRICE[good] * clamp(2.2 - ratio, 0.4, 3)));
        return { good, price, supply: supply[good] };
      });
      markets.set(site, prices);
    }
    // Trade: cheapest to dearest, same realm first.
    const siteIds = [...bySite.keys()].sort((a, b) => a - b);
    let tradesToday = 0;
    for (const good of GOODS) {
      if (tradesToday >= 6) break;
      if (!FOOD_GOODS.includes(good) && !METAL_GOODS.includes(good)) continue;
      for (const a of siteIds) {
        for (const b of siteIds) {
          if (a === b || tradesToday >= 6) continue;
          const pa = markets.get(a)?.find((p) => p.good === good);
          const pb = markets.get(b)?.find((p) => p.good === good);
          if (!pa || !pb || pa.price * 1.6 >= pb.price) continue;
          const ka = kingdomOfSite.get(a), kb = kingdomOfSite.get(b);
          if (ka && kb && ka.id !== kb.id) continue; // same realm only, for now
          const n = Math.min(2, pa.supply);
          if (n <= 0) continue;
          if (FOOD_GOODS.includes(good)) {
            const got = hooks.takeGranary(a, good as GranaryKind, n);
            if (got > 0) hooks.addGranary(b, good as GranaryKind, got);
          } else {
            const got = hooks.takeMetal(a, good as MetalStockKind, n);
            if (got > 0) hooks.addMetal(b, good as MetalStockKind, got);
          }
          if (kb) this.treasuries.set(kb.id, (this.treasuries.get(kb.id) ?? 0) + 1);
          tradesToday++;
        }
      }
    }

    // — 7. Faith: beliefs spread person to person, like
    // knowledge — a neighbour within 6 tiles, a sociable
    // believer, a hash roll. Missionaries (sociability 70+)
    // preach twice as well. A faithless person may also
    // find a faith on their own, rarely. —
    for (const p of citizens) {
      if (p.faith) continue;
      if (hash(this.seed, day, p.id) < 0.001) {
        const faith = FAITHS[Math.floor(hash(this.seed, p.id, day) * FAITHS.length)].id;
        hooks.setFaith(p.id, faith);
        p.faith = faith;
      }
    }
    for (const [site, people] of bySite) {
      for (const teller of people) {
        if (!teller.faith) continue;
        const missionary = teller.traits.sociability >= 70 ? 2 : 1;
        for (const listener of people) {
          if (listener.id === teller.id) continue;
          if (Math.hypot(listener.x - teller.x, listener.y - teller.y) > 6) continue;
          if (listener.faith === teller.faith) continue;
          const chance = (0.04 + (teller.traits.sociability / 100) * 0.08) * missionary * (listener.faith ? 0.4 : 1) * elapsed;
          if (hash(this.seed, day, teller.id * 1000 + listener.id) < chance) {
            hooks.setFaith(listener.id, teller.faith);
            listener.faith = teller.faith;
          }
        }
      }
    }

    // — 8. Plague: it spreads person to person at a site,
    // and the sick lose health every day through the same
    // damage path as battle wounds. The dead are handled
    // by burial below. —
    for (const k of kingdoms) {
      const hasPlague = [...this.infected.values()].some((inf) => {
        const p = alive.get(inf.id);
        return p && k.sites.includes(p.site);
      });
      if (!hasPlague && hash(this.seed, day, k.id) < 0.004 * elapsed) {
        const atCapital = (bySite.get(k.capitalSite) ?? []).filter((p) => (this.recoveredUntil.get(p.id) ?? 0) <= day);
        if (atCapital.length) {
          const victim = atCapital[Math.floor(hash(this.seed, day, k.id * 31) * atCapital.length)];
          this.infected.set(victim.id, { id: victim.id, sinceDay: day, site: victim.site });
          hooks.recordEvent(day, 'plague', `Plague breaks out in ${k.name}`, `${victim.name} falls sick at the capital — the coughing spreads from bed to bed.`);
          hooks.toast(`🤒 Plague breaks out in ${k.name}`);
        }
      }
    }
    for (const [id, inf] of [...this.infected]) {
      const victim = alive.get(id);
      if (!victim) { this.infected.delete(id); continue; }
      const sitePeople = bySite.get(victim.site) ?? [];
      for (const other of sitePeople) {
        if (other.id === id || this.infected.has(other.id) || (this.recoveredUntil.get(other.id) ?? 0) > day) continue;
        if (Math.hypot(other.x - victim.x, other.y - victim.y) > 6) continue;
        if (hash(this.seed, day, id * 1000 + other.id) < 0.06 * elapsed) {
          this.infected.set(other.id, { id: other.id, sinceDay: day, site: other.site });
        }
      }
      hooks.damageCitizen(id, 6);
      if (day - inf.sinceDay >= 10 + Math.floor(hash(this.seed, inf.sinceDay, id) * 10)) {
        this.infected.delete(id);
        this.recoveredUntil.set(id, day + 60);
      }
    }

    // — 9. Rot: a fat granary in warm weather spoils. While
    // rot holds a site, a share of every stored food rots
    // away each day — the numbers visibly fall. —
    for (const [site, people] of bySite) {
      const total = env.granary(site).grain + env.granary(site).flour + env.granary(site).bread + env.granary(site).fruit;
      const until = this.rotSites.get(site);
      if (until !== undefined) {
        if (day >= until) {
          this.rotSites.delete(site);
          hooks.recordEvent(day, 'plague', `The rot clears at Site ${site + 1}`, `The spoiled stores are thrown out and the granary airs again.`);
        } else {
          for (const kind of FOOD_GOODS) {
            const stock = env.granary(site)[kind as GranaryKind];
            const spoiled = Math.max(stock > 0 ? 1 : 0, Math.floor(stock * 0.05));
            if (spoiled > 0) hooks.takeGranary(site, kind as GranaryKind, spoiled);
          }
        }
      } else if (total > 20 && hash(this.seed, day, site) < 0.003 * elapsed) {
        this.rotSites.set(site, day + 10);
        hooks.recordEvent(day, 'plague', `Rot takes hold at Site ${site + 1}`, `The granary stores turn — food spoils faster than it can be eaten.`);
        hooks.toast(`🤢 Rot in the granary at Site ${site + 1}`);
      }
    }

    // — 10. Raids: war bands and free raiders march on a
    // settlement for two days, then strike. The levy defends
    // — if it holds, the raiders are driven off; if it
    // breaks, the granary is looted and people are wounded
    // through the battle damage path. —
    for (const k of kingdoms) {
      for (const rel of k.relations) {
        if (rel.status !== 'war') continue;
        const foe = kingdoms.find((x) => x.id === rel.kingdomId);
        if (!foe || foe.armyStrength >= k.armyStrength) continue;
        if (this.raids.some((r) => r.kingdomId === foe.id)) continue;
        if (hash(this.seed, day, k.id * 100 + foe.id) < 0.02 * elapsed) {
          const target = foe.sites.slice().sort((a, b) =>
            Math.hypot(settlements[a].x - settlements[k.capitalSite].x, settlements[a].y - settlements[k.capitalSite].y)
            - Math.hypot(settlements[b].x - settlements[k.capitalSite].x, settlements[b].y - settlements[k.capitalSite].y))[0];
          if (target === undefined) continue;
          this.raids.push({ id: this.nextRaid++, day, site: target, kingdomId: foe.id,
            strength: 3 + Math.floor(hash(this.seed, day, foe.id) * 6), status: 'marching',
            untilDay: day + 2, x: settlements[target].x, y: settlements[target].y, origin: 'land' });
          hooks.recordEvent(day, 'raid', `Raiders march on ${settlements[target].name ?? `Site ${target + 1}`}`,
            `A war band from ${k.name} marches on ${foe.name} — two days out.`);
          hooks.toast(`⚔️ Raiders march on ${settlements[target].name ?? `Site ${target + 1}`}`);
        }
      }
    }
    if (hash(this.seed, day, 999) < 0.002 * elapsed && siteIds.length) {
      const site = siteIds[Math.floor(hash(this.seed, day, 555) * siteIds.length)];
      if (!this.raids.some((r) => r.site === site)) {
        // The Black Sails (Empty Island): a coastal
        // settlement can be raided from the sea — pirates
        // land from black sails off the coast.
        const fromSea = env.coastalSites.has(site) && hash(this.seed, day, 777) < 0.5;
        this.raids.push({ id: this.nextRaid++, day, site, kingdomId: null,
          strength: 3 + Math.floor(hash(this.seed, day, site) * 6), status: 'marching',
          untilDay: day + 2, x: settlements[site].x, y: settlements[site].y, origin: fromSea ? 'sea' : 'land' });
        if (fromSea) {
          hooks.recordEvent(day, 'raid', `Black sails off ${settlements[site].name ?? `Site ${site + 1}`}`,
            `Pirates land from the sea and march on the settlement — two days out.`);
          hooks.toast(`🏴‍☠️ Black sails off ${settlements[site].name ?? `Site ${site + 1}`}`);
        } else {
          hooks.recordEvent(day, 'raid', `Free raiders march on ${settlements[site].name ?? `Site ${site + 1}`}`,
            `A band of raiders with no banner marches on the settlement — two days out.`);
          hooks.toast(`⚔️ Raiders march on ${settlements[site].name ?? `Site ${site + 1}`}`);
        }
      }
    }
    for (const raid of [...this.raids]) {
      if (raid.status === 'marching' && day >= raid.untilDay) {
        raid.status = 'battle';
        // Walls and castles (Empty Island): a palisade
        // lets half as many defenders hold the gate, so
        // the levy counts double; a castle never falls —
        // the raid breaks on the keep with nothing taken.
        const walled = env.walledSites.has(raid.site);
        const castled = env.castleSites.has(raid.site);
        const defenders = Math.floor((bySite.get(raid.site)?.length ?? 0) * 0.35) * (walled ? 2 : 1);
        const sitePeople = bySite.get(raid.site) ?? [];
        if (castled || defenders >= raid.strength) {
          const wounded = castled ? null : sitePeople[Math.floor(hash(this.seed, day, raid.id) * Math.max(1, sitePeople.length))];
          if (wounded) hooks.damageCitizen(wounded.id, 20);
          hooks.recordEvent(day, 'raid', `The raid on ${settlements[raid.site].name ?? `Site ${raid.site + 1}`} is driven off`,
            castled
              ? `The raiders break on the castle walls and run${raid.origin === 'sea' ? ', back to their black sails' : ''} — nothing is taken.`
              : `The levy holds${walled ? ' behind the palisade' : ''} — the raiders break and run${raid.origin === 'sea' ? ', back to their black sails' : ''}${wounded ? `, leaving ${wounded.name} wounded` : ''}.`);
          raid.status = 'done';
        } else {
          for (const kind of FOOD_GOODS) {
            const stock = env.granary(raid.site)[kind as GranaryKind];
            if (stock > 0) hooks.takeGranary(raid.site, kind as GranaryKind, Math.max(1, Math.floor(stock * 0.3)));
          }
          const levy = sitePeople.slice().sort((a, b) => a.id - b.id);
          for (let i = 0; i < Math.min(2, levy.length); i++) hooks.damageCitizen(levy[i].id, 30);
          hooks.recordEvent(day, 'raid', `${settlements[raid.site].name ?? `Site ${raid.site + 1}`} is raided`,
            `${raid.origin === 'sea' ? 'The pirates' : 'The raiders'} break through and loot the granary${levy.length ? `, wounding ${levy.slice(0, 2).map((p) => p.name).join(' and ')}` : ''}.`);
          hooks.toast(`⚔️ ${settlements[raid.site].name ?? `Site ${raid.site + 1}`} is raided!`);
          raid.status = 'done';
        }
      }
      if (raid.status === 'done' && day > raid.untilDay) this.raids = this.raids.filter((r) => r !== raid);
    }

    // — 11. Burials: the dead are found by comparing today's
    // living against yesterday's. The realm's custom decides
    // — burn the dead, or feed the grove. Burning ends a
    // plague corpse's risk; the grove feeds the soil where
    // they lie, but a plague burial can seed new sickness. —
    for (const [id, last] of [...this.lastAlive]) {
      if (alive.has(id)) continue;
      this.lastAlive.delete(id);
      const kingdom = kingdomOfSite.get(last.site);
      const burial: BurialKind = kingdom ? this.laws.get(kingdom.id)?.burial ?? 'burn' : 'burn';
      const wasPlague = [...this.infected.values()].some((inf) => inf.id === id);
      if (wasPlague) this.infected.delete(id);
      if (burial === 'grove') {
        hooks.enrichSoil(last.x, last.y, 0.15);
        if (wasPlague && hash(this.seed, day, id) < 0.3) {
          const neighbours = (bySite.get(last.site) ?? []).filter((p) => (this.recoveredUntil.get(p.id) ?? 0) <= day);
          if (neighbours.length) {
            const victim = neighbours[Math.floor(hash(this.seed, day, id * 7) * neighbours.length)];
            this.infected.set(victim.id, { id: victim.id, sinceDay: day, site: victim.site });
            hooks.recordEvent(day, 'plague', `Sickness rises from the grove burial of ${last.name}`,
              `${last.name} was laid in the grove, and the sickness found ${victim.name}.`);
          }
        }
      }
      hooks.recordBurial(id, burial);
      hooks.recordEvent(day, 'burial', `${last.name} is ${burial === 'burn' ? 'burned' : 'laid in the grove'}`,
        burial === 'burn'
          ? `${last.name} is burned on the pyre — the old way to end sickness with the body.`
          : `${last.name} is laid in the grove, and the soil where they lie grows richer.`);
    }
    for (const p of citizens) {
      this.lastAlive.set(p.id, { site: p.site, x: p.x, y: p.y, faith: p.faith, name: p.name });
    }

    // — 12. Justice: hunger and a hard heart make thieves;
    // the realm judges them. A first theft is 30 days in
    // irons; a second is exile; murder is execution. The
    // crime, the witnesses and the verdict are all recorded. —
    for (const p of citizens) {
      if (p.needs.hunger < 25 && p.traits.cooperation < 30 && hash(this.seed, day, p.id) < 0.02 * elapsed) {
        const victim = (bySite.get(p.site) ?? []).find((q) => q.id !== p.id && q.food > 0
          && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 3);
        if (victim) {
          hooks.setPersonFood(victim.id, victim.food - 1);
          hooks.setPersonFood(p.id, p.food + 1);
          const witnesses = (bySite.get(p.site) ?? []).filter((q) => q.id !== p.id && q.id !== victim.id
            && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 6).slice(0, 3).map((q) => q.id);
          this.crimes.push({ id: this.nextCrime++, day, kind: 'theft', thiefId: p.id, victimId: victim.id, site: p.site, witnesses, status: 'open', verdict: null });
          hooks.recordEvent(day, 'justice', `${p.name} steals food from ${victim.name}`,
            `${p.name} takes food from ${victim.name} at Site ${p.site + 1}${witnesses.length ? ` — seen by ${witnesses.length} witness(es)` : ', unseen'}.`);
        }
      }
      if (p.traits.cooperation < 15 && p.traits.ambition > 75 && p.needs.hunger < 20 && hash(this.seed, day, p.id + 5000) < 0.005 * elapsed) {
        const victim = (bySite.get(p.site) ?? []).find((q) => q.id !== p.id && q.food > 0
          && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 3);
        if (victim) {
          hooks.killPerson(victim.id, 'murder');
          hooks.setPersonFood(p.id, p.food + victim.food);
          const witnesses = (bySite.get(p.site) ?? []).filter((q) => q.id !== p.id && q.id !== victim.id
            && Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) <= 6).slice(0, 3).map((q) => q.id);
          this.crimes.push({ id: this.nextCrime++, day, kind: 'murder', thiefId: p.id, victimId: victim.id, site: p.site, witnesses, status: 'open', verdict: null });
          hooks.recordEvent(day, 'justice', `${p.name} murders ${victim.name}`,
            `${p.name} kills ${victim.name} for their food at Site ${p.site + 1}.`);
        }
      }
    }
    for (const crime of this.crimes.filter((c) => c.status === 'open')) {
      const kingdom = kingdomOfSite.get(crime.site);
      if (!kingdom) continue;
      const priors = this.crimes.filter((c) => c.thiefId === crime.thiefId && c.status === 'judged').length;
      const verdict: JusticeKind = crime.kind === 'murder' ? 'execute' : priors >= 1 ? 'exile' : 'imprison';
      crime.status = 'judged';
      crime.verdict = verdict;
      const thief = alive.get(crime.thiefId);
      if (verdict === 'imprison' && thief) {
        hooks.jailPerson(thief.id, day + 30);
        hooks.recordEvent(day, 'justice', `${thief.name} is put in irons`,
          `${kingdom.leaderName} sentences ${thief.name} to 30 days in irons for theft.`);
      } else if (verdict === 'exile' && thief) {
        const farthest = [...bySite.keys()].sort((a, b) =>
          Math.hypot(settlements[b].x - settlements[crime.site].x, settlements[b].y - settlements[crime.site].y)
          - Math.hypot(settlements[a].x - settlements[crime.site].x, settlements[a].y - settlements[crime.site].y))[0];
        if (farthest !== undefined && farthest !== crime.site) hooks.exilePerson(thief.id, farthest);
        hooks.recordEvent(day, 'justice', `${thief.name} is exiled`,
          `${kingdom.leaderName} casts ${thief.name} out of the realm for repeated theft.`);
      } else if (verdict === 'execute' && thief) {
        hooks.killPerson(thief.id, 'executed');
        hooks.recordEvent(day, 'justice', `${thief.name} is executed`,
          `${kingdom.leaderName} orders ${thief.name} executed for murder.`);
      }
    }

    // — 13. Conquest and rebellion. War is fought by real
    // companies under real rally orders: when two realms are
    // at war, the stronger sends a company to the weaker's
    // border settlement, and if it arrives and the attacker
    // is stronger, the settlement changes hands on the map.
    // Rebellion is the other edge: a settlement whose people
    // follow another faith, pay a heavy tithe and live under
    // a shaky crown breaks away. —
    for (const k of kingdoms) {
      for (const rel of k.relations) {
        if (rel.status !== 'war') continue;
        const foe = kingdoms.find((x) => x.id === rel.kingdomId);
        if (!foe || this.warTargets.has(k.id)) continue;
        if (k.armyStrength <= foe.armyStrength) continue;
        const companies = [...k.companies].sort((a, b) => b.training - a.training);
        if (!companies.length) continue;
        const target = foe.sites.filter((s) => s !== foe.capitalSite).slice().sort((a, b) =>
          Math.hypot(settlements[a].x - settlements[k.capitalSite].x, settlements[a].y - settlements[k.capitalSite].y)
          - Math.hypot(settlements[b].x - settlements[k.capitalSite].x, settlements[b].y - settlements[k.capitalSite].y))[0];
        if (target === undefined) continue;
        const company = companies[0];
        if (hooks.orderCompany(company.id, settlements[target].x, settlements[target].y)) {
          this.warTargets.set(k.id, { defenderId: foe.id, site: target, companyId: company.id, orderedDay: day });
          hooks.recordEvent(day, 'conquest', `${k.name} marches on ${settlements[target].name ?? `Site ${target + 1}`}`,
            `${company.name} is ordered to take the settlement from ${foe.name}.`);
        }
      }
    }
    for (const [attackerId, target] of [...this.warTargets]) {
      const attacker = kingdoms.find((k) => k.id === attackerId);
      const defender = kingdoms.find((k) => k.id === target.defenderId);
      const company = attacker?.companies.find((c) => c.id === target.companyId);
      if (!attacker || !defender || !company) { this.warTargets.delete(attackerId); continue; }
      const arrived = company.status === 'garrison'
        || (company.target && Math.hypot(company.x - company.target.x, company.y - company.target.y) <= 5);
      if (!arrived) continue;
      this.warTargets.delete(attackerId);
      if (attacker.armyStrength > defender.armyStrength * 0.9) {
        if (hooks.transferSite(target.site, defender.id, attacker.id)) {
          this.conquests.push({ day, site: target.site, fromKingdom: defender.id, toKingdom: attacker.id, kind: 'conquest' });
          hooks.recordEvent(day, 'conquest', `${attacker.name} takes ${settlements[target.site].name ?? `Site ${target.site + 1}`}`,
            `${company.name} plants the banner — the settlement now answers to ${attacker.leaderName}.`);
          hooks.toast(`🏰 ${attacker.name} takes ${settlements[target.site].name ?? `Site ${target.site + 1}`}`);
        }
      } else {
        hooks.recordEvent(day, 'conquest', `${defender.name} holds ${settlements[target.site].name ?? `Site ${target.site + 1}`}`,
          `${company.name} is thrown back — the settlement stays with ${defender.leaderName}.`);
      }
    }
    // Unrest per site: another faith, a heavy tithe, a shaky
    // crown, sickness in the air. Thirty days over the line
    // and the settlement breaks away.
    const unrest = new Map<number, number>();
    for (const k of kingdoms) {
      let weighted = 0, pop = 0;
      for (const site of k.sites) {
        const residents = bySite.get(site) ?? [];
        if (!residents.length) continue;
        const leaderFaithHere = leaderFaith.get(k.id);
        const dissent = leaderFaithHere
          ? residents.filter((p) => p.faith && p.faith !== leaderFaithHere).length / residents.length : 0;
        const law = this.laws.get(k.id)!;
        const siteUnrest = clamp(dissent * 50 + law.taxRate * 100 + Math.max(0, 60 - k.stability) * 0.5
          + ([...this.infected.values()].some((inf) => inf.site === site) ? 10 : 0));
        weighted += siteUnrest * residents.length;
        pop += residents.length;
        const days = siteUnrest > 55 ? (this.unrestDays.get(site) ?? 0) + 1 : 0;
        this.unrestDays.set(site, days);
        if (days >= 30) {
          this.unrestDays.set(site, 0);
          if (hooks.transferSite(site, k.id, null)) {
            this.conquests.push({ day, site, fromKingdom: k.id, toKingdom: null, kind: 'rebellion' });
            hooks.recordEvent(day, 'rebellion', `${settlements[site].name ?? `Site ${site + 1}`} rebels against ${k.name}`,
              `The settlement breaks away — another faith, a heavy tithe and a shaky crown.`);
            hooks.toast(`✊ ${settlements[site].name ?? `Site ${site + 1}`} rebels!`);
          }
        }
      }
      unrest.set(k.id, pop ? weighted / pop : 0);
    }

    // — Governance reaches the people: each settlement's
    // decree and wages steer the daily decisions of the
    // people who live there. —
    const governance = new Map<number, SiteGovernance>();
    for (const [site] of bySite) {
      const kingdom = kingdomOfSite.get(site);
      const law = kingdom ? this.laws.get(kingdom.id) : undefined;
      governance.set(site, {
        decree: law?.decree ?? 'none',
        wages: law ? { ...law.wages } : { ...DEFAULT_WAGES },
      });
    }
    this.governance = governance;
    hooks.setGovernance(governance);
    // Remember today's markets, faith shares and unrest for
    // the snapshot and the panel.
    this.lastMarkets = markets;
    this.lastFaithShares = new Map(kingdoms.map((k) => {
      const counts = new Map<FaithName, number>();
      for (const p of citizens.filter((c) => k.sites.includes(c.site))) {
        if (p.faith) counts.set(p.faith as FaithName, (counts.get(p.faith as FaithName) ?? 0) + 1);
      }
      return [k.id, [...counts.entries()].map(([faith, count]) => ({ faith, count }))];
    }));
    this.lastUnrest = unrest;

    return this.snapshot(day, kingdoms, settlements);
  }

  /** Faith shares and treasury for a kingdom, for the panel. */
  snapshot(day: number, kingdoms: KingdomRecord[], settlements: SocietySettlement[]): KingdomSnapshot {
    return {
      day,
      treasuries: kingdoms.map((k) => ({ kingdomId: k.id, name: k.name, coin: this.treasuries.get(k.id) ?? 0 })),
      laws: kingdoms.map((k) => {
        const law = this.laws.get(k.id);
        return { kingdomId: k.id, name: k.name, taxRate: law?.taxRate ?? 0.1, burial: law?.burial ?? 'burn',
          wages: law ? { ...law.wages } : { ...DEFAULT_WAGES }, decree: law?.decree ?? 'none', decreeUntil: law?.decreeUntil ?? day };
      }),
      markets: [...this.lastMarkets.entries()].map(([site, prices]) => ({ site, prices: prices.map((p) => ({ ...p })) })),
      faiths: kingdoms.map((k) => ({ kingdomId: k.id, name: k.name,
        shares: (this.lastFaithShares.get(k.id) ?? []).map((s) => ({ ...s })) })),
      plague: [...this.infected.values()].map((p) => ({ ...p })),
      raids: this.raids.map((r) => ({ ...r })),
      rotSites: [...this.rotSites.entries()].map(([site, untilDay]) => ({ site, untilDay })),
      crimes: this.crimes.map((c) => ({ ...c, witnesses: [...c.witnesses] })),
      unrest: kingdoms.map((k) => ({ kingdomId: k.id, value: this.lastUnrest.get(k.id) ?? 0 })),
      conquests: this.conquests.map((c) => ({ ...c })),
      governance: [...this.governance.entries()].map(([site, g]) => ({ site, decree: g.decree, wages: { ...g.wages } })),
    };
  }

  /** Unrest per kingdom, for Society's stability line. */
  unrestByKingdom(): Map<number, number> {
    return new Map(this.lastUnrest);
  }

  // — Probe-only forcing hooks (like forceCourtship): bypass
  // the slow roll, not the system itself. —
  forceDecree(kingdomId: number, decree: DecreeKind): boolean {
    const law = this.laws.get(kingdomId);
    if (!law) return false;
    law.decree = decree;
    law.decreeUntil = this.lastDay + 30;
    return true;
  }
  setTaxRate(kingdomId: number, rate: number): boolean {
    const law = this.laws.get(kingdomId);
    if (!law) return false;
    law.taxRate = Math.max(0, Math.min(0.5, rate));
    return true;
  }
  setBurial(kingdomId: number, burial: BurialKind): boolean {
    const law = this.laws.get(kingdomId);
    if (!law) return false;
    law.burial = burial;
    return true;
  }
  setWage(kingdomId: number, trade: Trade, wage: number): boolean {
    const law = this.laws.get(kingdomId);
    if (!law) return false;
    law.wages[trade] = Math.max(0, Math.min(10, wage));
    return true;
  }
  forcePlague(site: number, citizens: KingdomCitizen[]): number | null {
    // Before the first daily update lastDay is -1 — treat
    // that as day 1, or nobody is ever "not recovered".
    const day = Math.max(1, this.lastDay);
    const atSite = citizens.filter((p) => p.site === site && (this.recoveredUntil.get(p.id) ?? 0) <= day);
    if (!atSite.length) return null;
    const victim = atSite[Math.floor(hash(this.seed, day, site) * atSite.length)];
    this.infected.set(victim.id, { id: victim.id, sinceDay: day, site });
    return victim.id;
  }
  forceRot(site: number): void {
    this.rotSites.set(site, Math.max(1, this.lastDay) + 10);
  }
  forceRaid(site: number, settlements: SocietySettlement[], origin: 'land' | 'sea' = 'land'): RaidState | null {
    const s = settlements[site];
    if (!s) return null;
    const day = Math.max(1, this.lastDay);
    const raid: RaidState = { id: this.nextRaid++, day, site, kingdomId: null,
      strength: 5, status: 'marching', untilDay: day + 2, x: s.x, y: s.y, origin };
    this.raids.push(raid);
    return { ...raid };
  }
  forceFaith(_personId: number, _faith: FaithName): void {
    // Faith itself is set on the live person through the
    // setFaith hook by the caller (main.ts) — this module
    // only reads it. Kept as a named entry point so the
    // probe's intent is explicit in one place.
    void _personId; void _faith;
  }
  treasuryOf(kingdomId: number): number {
    return this.treasuries.get(kingdomId) ?? 0;
  }
  lawOf(kingdomId: number): LawState | null {
    const law = this.laws.get(kingdomId);
    return law ? { ...law, wages: { ...law.wages } } : null;
  }
  infectedIds(): number[] {
    return [...this.infected.keys()];
  }
  /** Raids still in progress, for the map marker. */
  raidsNow(): RaidState[] {
    return this.raids.filter((r) => r.status !== 'done').map((r) => ({ ...r }));
  }
  marketPrices(): Map<number, MarketPrice[]> {
    return new Map([...this.lastMarkets.entries()].map(([s, ps]) => [s, ps.map((p) => ({ ...p }))] as [number, MarketPrice[]]));
  }

  serialize(perPerson?: { faith: Array<[number, FaithName]>; coin: Array<[number, number]>; jailed: Array<[number, number]>; special?: Array<[number, string[]]> }): KingdomSave {
    return {
      version: 1,
      treasuries: [...this.treasuries.entries()],
      laws: [...this.laws.entries()].map(([id, law]) => [id, { ...law, wages: { ...law.wages } }]),
      paidWork: [...this.paidWork.entries()].map(([id, w]) => [id, { ...w }]),
      infected: [...this.infected.values()].map((p) => ({ ...p })),
      recoveredUntil: [...this.recoveredUntil.entries()],
      rotSites: [...this.rotSites.entries()],
      raids: this.raids.map((r) => ({ ...r })),
      crimes: this.crimes.map((c) => ({ ...c, witnesses: [...c.witnesses] })),
      unrestDays: [...this.unrestDays.entries()],
      faithByPerson: perPerson?.faith ?? [],
      coinByPerson: perPerson?.coin ?? [],
      jailed: perPerson?.jailed ?? [],
      specialByPerson: perPerson?.special ?? [],
      nextRaid: this.nextRaid,
      nextCrime: this.nextCrime,
      lastDay: this.lastDay,
    };
  }

  restore(save: KingdomSave | null | undefined): { faith: Array<[number, FaithName]>; coin: Array<[number, number]>; jailed: Array<[number, number]>; special: Array<[number, string[]]> } {
    const empty = { faith: [] as Array<[number, FaithName]>, coin: [] as Array<[number, number]>, jailed: [] as Array<[number, number]>, special: [] as Array<[number, string[]]> };
    if (!save || save.version !== 1) return empty;
    this.treasuries = new Map(save.treasuries);
    this.laws = new Map(save.laws.map(([id, law]) => [id, { ...law, wages: { ...law.wages } }]));
    this.paidWork = new Map(save.paidWork.map(([id, w]) => [id, { ...w }]));
    this.infected = new Map(save.infected.map((p) => [p.id, { ...p }]));
    this.recoveredUntil = new Map(save.recoveredUntil);
    this.rotSites = new Map(save.rotSites);
    this.raids = save.raids.map((r) => ({ ...r, origin: r.origin ?? 'land' }));
    this.crimes = save.crimes.map((c) => ({ ...c, witnesses: [...c.witnesses] }));
    this.unrestDays = new Map(save.unrestDays);
    this.nextRaid = save.nextRaid;
    this.nextCrime = save.nextCrime;
    this.lastDay = save.lastDay;
    this.lastAlive = new Map();
    return { faith: [...save.faithByPerson], coin: [...save.coinByPerson], jailed: [...save.jailed], special: [...(save.specialByPerson ?? [])] };
  }
}
