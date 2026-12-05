// farm.ts — fields, granaries and orchards (Milestone 5).
//
// A settlement's food system, as plain data: the Farm owns no
// world access and no randomness. People (src/people.ts) does
// the walking, the choosing and the deciding; the sim
// (src/sim.ts) grows the plants; this module remembers where
// the fields are, what a granary holds, and which trees were
// planted as an orchard. Fields are tilled plots near a site
// (one 5x3 plot per field, wheat or barley); the granary is
// the site's stored grain, flour, bread and fruit; orchards
// are cultivated fruit trees planted near the site.
//
// A field tile is tilled ground first and a crop second: the
// crop itself lives in the sim (planted with sim.sowAt), so a
// field tile with no plant yet is ground waiting for seed.

import type { CropVariety } from './sim';
import type { TreeSpecies } from './world';

export type GranaryKind = 'grain' | 'flour' | 'bread' | 'fruit';

export interface GranaryStock {
  grain: number;
  flour: number;
  bread: number;
  fruit: number;
}

export interface FieldPlot {
  site: number;
  tiles: Array<{ x: number; y: number }>;
  variety: CropVariety;
}

export interface OrchardTree {
  x: number;
  y: number;
  site: number;
  species: TreeSpecies;
}

const key = (x: number, y: number): string => `${x},${y}`;

function emptyGranary(): GranaryStock {
  return { grain: 0, flour: 0, bread: 0, fruit: 0 };
}

export class Farm {
  fields: FieldPlot[] = [];
  private granaries = new Map<number, GranaryStock>();
  private granarySpots = new Map<number, { x: number; y: number }>();
  orchards: OrchardTree[] = [];

  /** The field plot a tile belongs to, or null. */
  fieldAt(x: number, y: number): { site: number; variety: CropVariety } | null {
    for (const f of this.fields) {
      for (const t of f.tiles) {
        if (t.x === x && t.y === y) return { site: f.site, variety: f.variety };
      }
    }
    return null;
  }

  fieldTiles(site: number): Array<{ x: number; y: number; variety: CropVariety }> {
    const out: Array<{ x: number; y: number; variety: CropVariety }> = [];
    for (const f of this.fields) {
      if (f.site !== site) continue;
      for (const t of f.tiles) out.push({ x: t.x, y: t.y, variety: f.variety });
    }
    return out;
  }

  fieldsAt(site: number): FieldPlot[] {
    return this.fields.filter((f) => f.site === site);
  }

  addField(site: number, tiles: Array<{ x: number; y: number }>, variety: CropVariety): FieldPlot {
    const f: FieldPlot = { site, tiles, variety };
    this.fields.push(f);
    return f;
  }

  fieldTilesIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number; variety: CropVariety }> {
    const out: Array<{ x: number; y: number; variety: CropVariety }> = [];
    for (const f of this.fields) {
      for (const t of f.tiles) {
        if (t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1) out.push({ x: t.x, y: t.y, variety: f.variety });
      }
    }
    return out;
  }

  /** The site's stored food (a fresh granary is empty). */
  granary(site: number): GranaryStock {
    return this.granaries.get(site) ?? emptyGranary();
  }

  granaryTotal(site: number): number {
    const g = this.granary(site);
    return g.grain + g.flour + g.bread + g.fruit;
  }

  store(site: number, kind: GranaryKind, n: number): void {
    const g = this.granaries.get(site) ?? emptyGranary();
    g[kind] = Math.max(0, g[kind] + Math.floor(n));
    this.granaries.set(site, g);
  }

  /** Take up to n of a kind from the granary; returns what
   * actually came out. */
  take(site: number, kind: GranaryKind, n: number): number {
    const g = this.granaries.get(site) ?? emptyGranary();
    const got = Math.min(Math.max(0, Math.floor(n)), g[kind]);
    g[kind] -= got;
    this.granaries.set(site, g);
    return got;
  }

  /** Where the granary building stands for a site, or null
   * before the first grain is stored. */
  granarySpot(site: number): { x: number; y: number } | null {
    return this.granarySpots.get(site) ?? null;
  }

  setGranarySpot(site: number, x: number, y: number): void {
    this.granarySpots.set(site, { x, y });
  }

  granarySpotsIn(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number; site: number }> {
    const out: Array<{ x: number; y: number; site: number }> = [];
    for (const [site, s] of this.granarySpots) {
      if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) out.push({ x: s.x, y: s.y, site });
    }
    return out;
  }

  plantOrchard(site: number, x: number, y: number, species: TreeSpecies): void {
    this.orchards.push({ x, y, site, species });
  }

  orchardAt(x: number, y: number): OrchardTree | null {
    return this.orchards.find((o) => o.x === x && o.y === y) ?? null;
  }

  orchardsAt(site: number): OrchardTree[] {
    return this.orchards.filter((o) => o.site === site);
  }

  orchardsIn(x0: number, y0: number, x1: number, y1: number): OrchardTree[] {
    return this.orchards.filter((o) => o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1);
  }

  /** Everything a site has, for inspect and tests. */
  summary(): {
    fields: Array<{ site: number; tiles: Array<{ x: number; y: number }>; variety: CropVariety }>;
    granaries: Array<{ site: number; grain: number; flour: number; bread: number; fruit: number; spot: { x: number; y: number } | null }>;
    orchards: OrchardTree[];
  } {
    return {
      fields: this.fields.map((f) => ({ site: f.site, tiles: f.tiles.map((t) => ({ ...t })), variety: f.variety })),
      granaries: [...this.granaries.entries()].map(([site, g]) => ({
        site,
        grain: g.grain,
        flour: g.flour,
        bread: g.bread,
        fruit: g.fruit,
        spot: this.granarySpots.get(site) ?? null,
      })),
      orchards: this.orchards.map((o) => ({ ...o })),
    };
  }
}
