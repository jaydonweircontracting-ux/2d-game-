// Materials — simple properties and resource categories on top
// of the periodic table, for future crafting, refining and
// combining. No atoms, no chemistry: one row per usable material
// with plain numbers (hardness, density, value) and a source.
//
//   id      — stable key: element symbol, or a product name.
//   refine  — what this refines into later (ore -> ingot, log ->
//             plank). Data only; no crafting UI exists yet.
//   uses    — future use tags: tool, building, craft, fuel, food.

export type MaterialCategory = 'metal' | 'stone' | 'mineral' | 'organic' | 'gem';

export interface MaterialDef {
  id: string;
  name: string;
  category: MaterialCategory;
  /** 0..10: how hard / durable it is. */
  hardness: number;
  /** Relative density (water = 1). */
  density: number;
  /** 1..5: how valuable / rare it is. */
  value: number;
  source: 'ore' | 'rock' | 'plant' | 'water' | 'air';
  /** What it refines into, when that exists. */
  refine?: string;
  uses: string[];
}

// Compact rows: [id, name, category, hardness, density, value,
// source, refine?, uses]
type Row = [
  string,
  string,
  MaterialCategory,
  number,
  number,
  number,
  'ore' | 'rock' | 'plant' | 'water' | 'air',
  string | undefined,
  string[],
];

const ROWS: Row[] = [
  // — Metals, from the common ores first. —
  ['iron', 'Iron', 'metal', 5, 7.9, 2, 'ore', 'iron-ingot', ['tool', 'building', 'craft']],
  ['iron-ingot', 'Iron ingot', 'metal', 5, 7.9, 2, 'ore', undefined, ['tool', 'building', 'craft']],
  ['copper', 'Copper', 'metal', 3, 9.0, 2, 'ore', 'copper-ingot', ['tool', 'craft']],
  ['copper-ingot', 'Copper ingot', 'metal', 3, 9.0, 2, 'ore', undefined, ['tool', 'craft']],
  ['tin', 'Tin', 'metal', 2, 7.3, 2, 'ore', 'tin-ingot', ['craft']],
  ['tin-ingot', 'Tin ingot', 'metal', 2, 7.3, 2, 'ore', undefined, ['craft']],
  ['gold', 'Gold', 'metal', 3, 19.3, 5, 'ore', 'gold-ingot', ['craft']],
  ['gold-ingot', 'Gold ingot', 'metal', 3, 19.3, 5, 'ore', undefined, ['craft']],
  ['silver', 'Silver', 'metal', 3, 10.5, 4, 'ore', 'silver-ingot', ['craft']],
  ['silver-ingot', 'Silver ingot', 'metal', 3, 10.5, 4, 'ore', undefined, ['craft']],
  ['aluminium', 'Aluminium', 'metal', 3, 2.7, 2, 'ore', 'aluminium-ingot', ['tool', 'building', 'craft']],
  ['lead', 'Lead', 'metal', 2, 11.3, 2, 'ore', 'lead-ingot', ['craft']],
  ['zinc', 'Zinc', 'metal', 3, 7.1, 2, 'ore', 'zinc-ingot', ['craft']],
  ['nickel', 'Nickel', 'metal', 4, 8.9, 3, 'ore', 'nickel-ingot', ['tool', 'craft']],
  ['titanium', 'Titanium', 'metal', 6, 4.5, 4, 'ore', 'titanium-ingot', ['tool', 'craft']],
  ['platinum', 'Platinum', 'metal', 4, 21.4, 5, 'ore', 'platinum-ingot', ['craft']],
  // — Non-metal minerals and carbon. —
  ['carbon', 'Carbon', 'mineral', 2, 2.2, 2, 'ore', 'charcoal', ['fuel', 'craft']],
  ['charcoal', 'Charcoal', 'mineral', 1, 1.5, 1, 'ore', undefined, ['fuel', 'craft']],
  ['silicon', 'Silicon', 'mineral', 7, 2.3, 2, 'ore', 'glass', ['craft']],
  ['glass', 'Glass', 'mineral', 5, 2.5, 2, 'ore', undefined, ['building', 'craft']],
  ['sulfur', 'Sulfur', 'mineral', 2, 2.1, 2, 'ore', undefined, ['craft']],
  ['salt', 'Salt', 'mineral', 2, 2.2, 1, 'ore', undefined, ['food', 'craft']],
  ['quartz', 'Quartz', 'gem', 7, 2.7, 3, 'rock', undefined, ['craft']],
  // — Stone and rock. —
  ['granite', 'Granite', 'stone', 7, 2.7, 2, 'rock', undefined, ['building', 'craft']],
  ['basalt', 'Basalt', 'stone', 6, 2.9, 2, 'rock', undefined, ['building', 'craft']],
  ['sandstone', 'Sandstone', 'stone', 4, 2.3, 1, 'rock', undefined, ['building', 'craft']],
  ['clay', 'Clay', 'stone', 1, 1.8, 1, 'rock', 'brick', ['building', 'craft']],
  ['brick', 'Brick', 'stone', 5, 1.9, 1, 'rock', undefined, ['building']],
  ['limestone', 'Limestone', 'stone', 3, 2.5, 1, 'rock', undefined, ['building', 'craft']],
  ['stone', 'Stone', 'stone', 6, 2.6, 1, 'rock', undefined, ['building', 'tool', 'craft']],
  // — Plant products. —
  ['wood-oak', 'Oak wood', 'organic', 4, 0.7, 2, 'plant', 'plank', ['building', 'tool', 'fuel', 'craft']],
  ['wood-pine', 'Pine wood', 'organic', 3, 0.5, 1, 'plant', 'plank', ['building', 'fuel', 'craft']],
  ['wood-birch', 'Birch wood', 'organic', 3, 0.6, 1, 'plant', 'plank', ['building', 'craft']],
  ['wood-spruce', 'Spruce wood', 'organic', 3, 0.5, 1, 'plant', 'plank', ['building', 'fuel', 'craft']],
  ['wood-palm', 'Palm wood', 'organic', 2, 0.5, 1, 'plant', 'plank', ['building', 'craft']],
  ['wood-willow', 'Willow wood', 'organic', 3, 0.5, 1, 'plant', 'plank', ['building', 'craft']],
  ['plank', 'Plank', 'organic', 3, 0.6, 1, 'plant', undefined, ['building', 'craft']],
  ['grain', 'Grain', 'organic', 1, 0.8, 1, 'plant', 'flour', ['food', 'craft']],
  ['flour', 'Flour', 'organic', 1, 0.6, 1, 'plant', 'bread', ['food', 'craft']],
  ['bread', 'Bread', 'organic', 1, 0.6, 2, 'plant', undefined, ['food']],
  ['fibre', 'Fibre', 'organic', 1, 0.4, 1, 'plant', 'rope', ['craft']],
  ['rope', 'Rope', 'organic', 2, 0.5, 1, 'plant', undefined, ['tool', 'craft']],
  ['berries', 'Berries', 'organic', 1, 0.9, 1, 'plant', undefined, ['food']],
];

export const MATERIALS: MaterialDef[] = ROWS.map(
  ([id, name, category, hardness, density, value, source, refine, uses]) => ({
    id,
    name,
    category,
    hardness,
    density,
    value,
    source,
    refine,
    uses,
  }),
);

const BY_ID = new Map(MATERIALS.map((m) => [m.id, m]));

export function materialInfo(id: string): MaterialDef | null {
  return BY_ID.get(id) ?? null;
}

/** Element symbol -> the material its ore refines from. */
const ELEMENT_MATERIAL: Record<string, string> = {
  Fe: 'iron',
  Cu: 'copper',
  Sn: 'tin',
  Au: 'gold',
  Ag: 'silver',
  Al: 'aluminium',
  Pb: 'lead',
  Zn: 'zinc',
  Ni: 'nickel',
  Ti: 'titanium',
  Pt: 'platinum',
  C: 'carbon',
  Si: 'silicon',
  S: 'sulfur',
  Na: 'salt',
  SiO2: 'quartz',
};

/** The material for an element's deposit, if it has one. */
export function materialForElement(symbol: string): MaterialDef | null {
  const id = ELEMENT_MATERIAL[symbol];
  return id ? materialInfo(id) : null;
}

/** The wood material for a tree species. */
export function woodForSpecies(species: string): MaterialDef {
  return materialInfo(`wood-${species}`) ?? materialInfo('wood-oak')!;
}
