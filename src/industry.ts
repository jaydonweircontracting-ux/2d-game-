// industry.ts — furnaces and the site's metal store (Milestone 6).
//
// Plain data, like farm.ts: the Industry owns no world access
// and no randomness. People (src/people.ts) does the walking,
// the choosing and the deciding; this module remembers where
// the furnaces are, what a site has stored, and what is
// smelting in each furnace. A furnace is a real process: ore
// in, fuel in, game-hours of heat, ingot out — driven by NPCs
// who load it, never by a menu button.
//
// Fuel: wood burns 1 unit per game-hour (cold); charcoal and
// coal ore burn 3 units per game-hour and are HOT — iron
// smelting needs a hot fire, so iron can only be loaded when
// the furnace holds enough hot fuel for the whole job.
// Charcoal is made in the furnace itself: 2 wood as the
// charge, heated until it becomes 1 charcoal.

export type OreKind = 'copper' | 'tin' | 'iron' | 'coal';
export type MetalKind = 'copper' | 'tin' | 'bronze' | 'iron';
export type SmeltKind = 'copper' | 'tin' | 'iron' | 'bronze' | 'charcoal';

export interface MetalStock {
  oreCopper: number;
  oreTin: number;
  oreIron: number;
  oreCoal: number;
  copper: number;
  tin: number;
  bronze: number;
  iron: number;
  charcoal: number;
}

export type MetalStockKind = keyof MetalStock;

export interface SmeltRecipe {
  /** Ore the job consumes from the site store. */
  ore: Partial<Record<OreKind, number>>;
  /** Wood the job consumes as its charge (charcoal only). */
  chargeWood: number;
  /** Game-hours of heat the job takes. */
  hours: number;
  /** What the job produces in the site store. */
  output: MetalKind | 'charcoal';
  /** Iron needs a hot fire for the whole job. */
  needsHot: boolean;
}

export const SMELT_RECIPES: Record<SmeltKind, SmeltRecipe> = {
  copper: { ore: { copper: 1 }, chargeWood: 0, hours: 6, output: 'copper', needsHot: false },
  tin: { ore: { tin: 1 }, chargeWood: 0, hours: 6, output: 'tin', needsHot: false },
  bronze: { ore: { copper: 1, tin: 1 }, chargeWood: 0, hours: 8, output: 'bronze', needsHot: false },
  iron: { ore: { iron: 1 }, chargeWood: 0, hours: 10, output: 'iron', needsHot: true },
  charcoal: { ore: {}, chargeWood: 2, hours: 2, output: 'charcoal', needsHot: false },
};

/** Fuel value of one unit, and whether it burns hot. */
export const FUEL_VALUE: Record<'wood' | 'charcoal' | 'coal', { units: number; hot: boolean }> = {
  wood: { units: 1, hot: false },
  charcoal: { units: 3, hot: true },
  coal: { units: 3, hot: true },
};

export interface FurnaceJob {
  kind: SmeltKind;
  stepsLeft: number;
  totalSteps: number;
  /** Person who loaded it — they earn the smelting practice. */
  loader: number;
}

export interface Furnace {
  id: number;
  x: number;
  y: number;
  site: number;
  /** Burn units left (wood 1, charcoal/coal 3 each). */
  fuel: number;
  /** Burn units of that fuel which are hot (charcoal/coal). */
  hotFuel: number;
  job: FurnaceJob | null;
  /** Lit while a job is running and fuel remains. */
  lit: boolean;
}

function emptyStock(): MetalStock {
  return {
    oreCopper: 0,
    oreTin: 0,
    oreIron: 0,
    oreCoal: 0,
    copper: 0,
    tin: 0,
    bronze: 0,
    iron: 0,
    charcoal: 0,
  };
}

export class Industry {
  furnaces: Furnace[] = [];
  private stores = new Map<number, MetalStock>();
  private nextFurnace = 0;

  addFurnace(site: number, x: number, y: number): Furnace {
    const f: Furnace = { id: this.nextFurnace++, x, y, site, fuel: 0, hotFuel: 0, job: null, lit: false };
    this.furnaces.push(f);
    return f;
  }

  furnaceAtSite(site: number): Furnace | null {
    return this.furnaces.find((f) => f.site === site) ?? null;
  }

  furnaceAt(x: number, y: number): Furnace | null {
    return this.furnaces.find((f) => f.x === x && f.y === y) ?? null;
  }

  furnacesIn(x0: number, y0: number, x1: number, y1: number): Furnace[] {
    return this.furnaces.filter((f) => f.x >= x0 && f.x <= x1 && f.y >= y0 && f.y <= y1);
  }

  /** The site's stored metal (a fresh store is empty). */
  stock(site: number): MetalStock {
    return { ...(this.stores.get(site) ?? emptyStock()) };
  }

  totalOre(site: number): number {
    const s = this.stores.get(site) ?? emptyStock();
    return s.oreCopper + s.oreTin + s.oreIron + s.oreCoal;
  }

  totalIngots(site: number): number {
    const s = this.stores.get(site) ?? emptyStock();
    return s.copper + s.tin + s.bronze + s.iron;
  }

  store(site: number, kind: MetalStockKind, n: number): void {
    const s = this.stores.get(site) ?? emptyStock();
    s[kind] = Math.max(0, s[kind] + Math.floor(n));
    this.stores.set(site, s);
  }

  /** Take up to n of a kind from the store; returns what
   * actually came out. */
  take(site: number, kind: MetalStockKind, n: number): number {
    const s = this.stores.get(site) ?? emptyStock();
    const got = Math.min(Math.max(0, Math.floor(n)), s[kind]);
    s[kind] -= got;
    this.stores.set(site, s);
    return got;
  }

  /** Add fuel to a furnace: wood is cold, charcoal and coal
   * are hot. Returns the units added. */
  addFuel(f: Furnace, kind: 'wood' | 'charcoal' | 'coal', n: number): number {
    const v = FUEL_VALUE[kind];
    const units = Math.max(0, Math.floor(n)) * v.units;
    f.fuel += units;
    if (v.hot) f.hotFuel += units;
    if (f.job && f.fuel > 0) f.lit = true;
    return units;
  }

  /** Start a job in an idle furnace, consuming its ore from
   * the site store. The caller must have loaded enough fuel
   * first (an iron job needs the whole job in hot fuel).
   * Returns false with a reason when it cannot start. */
  loadJob(f: Furnace, kind: SmeltKind, loader: number): { ok: boolean; reason?: string } {
    if (f.job) return { ok: false, reason: 'busy' };
    const r = SMELT_RECIPES[kind];
    for (const [ore, n] of Object.entries(r.ore) as Array<[OreKind, number]>) {
      const key = (`ore${ore[0].toUpperCase()}${ore.slice(1)}`) as MetalStockKind;
      if ((this.stores.get(f.site) ?? emptyStock())[key] < n) return { ok: false, reason: `no ${ore} ore` };
    }
    if (r.needsHot && f.hotFuel < r.hours) return { ok: false, reason: 'needs hot fuel' };
    if (f.fuel < r.hours) return { ok: false, reason: 'needs fuel' };
    for (const [ore, n] of Object.entries(r.ore) as Array<[OreKind, number]>) {
      const key = (`ore${ore[0].toUpperCase()}${ore.slice(1)}`) as MetalStockKind;
      this.take(f.site, key, n);
    }
    f.job = { kind, stepsLeft: r.hours, totalSteps: r.hours, loader };
    f.lit = f.fuel > 0;
    return { ok: true };
  }

  /** A furnace whose job cannot advance: out of fuel, or
   * out of hot fuel for an iron job. */
  jobStalled(f: Furnace): boolean {
    if (!f.job) return false;
    if (f.fuel <= 0) return true;
    return SMELT_RECIPES[f.job.kind].needsHot && f.hotFuel <= 0;
  }

  /** One game-hour of heat for a furnace. Burns 1 fuel unit
   * (hot fuel first), advances the job, and banks the output
   * in the site store when it finishes. Returns the loader's
   * id when a job completed this hour, for their practice. */
  tickHour(f: Furnace): number | null {
    if (!f.job) {
      f.lit = false;
      return null;
    }
    if (f.fuel <= 0) {
      // Stalled mid-job: the charge waits in the furnace
      // until someone feeds it again.
      f.lit = false;
      return null;
    }
    if (SMELT_RECIPES[f.job.kind].needsHot && f.hotFuel <= 0) {
      // An iron job needs a hot fire throughout: cold fuel
      // alone will not finish it. The charge waits.
      f.lit = false;
      return null;
    }
    if (f.hotFuel > 0) f.hotFuel--;
    f.fuel--;
    f.job.stepsLeft--;
    f.lit = f.fuel > 0 && f.job.stepsLeft > 0;
    if (f.job.stepsLeft > 0) return null;
    const done = f.job;
    const out = SMELT_RECIPES[done.kind].output;
    this.store(f.site, out, 1);
    f.job = null;
    f.lit = false;
    return done.loader;
  }

  /** Everything a site has, for inspect and tests. */
  summary(): {
    furnaces: Array<{ id: number; x: number; y: number; site: number; fuel: number; hotFuel: number; lit: boolean; job: FurnaceJob | null }>;
    stores: Array<{ site: number; stock: MetalStock }>;
  } {
    return {
      furnaces: this.furnaces.map((f) => ({
        id: f.id,
        x: f.x,
        y: f.y,
        site: f.site,
        fuel: f.fuel,
        hotFuel: f.hotFuel,
        lit: f.lit,
        job: f.job ? { ...f.job } : null,
      })),
      stores: [...this.stores.entries()].map(([site, stock]) => ({ site, stock: { ...stock } })),
    };
  }
}
