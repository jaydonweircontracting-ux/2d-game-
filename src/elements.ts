// The periodic table, as world data.
//
// All 118 elements, with standard periodic-table facts: symbol,
// name, atomic number, category, whether it occurs naturally,
// crustal abundance (ppm — standard textbook values, rounded;
// 0 for synthetic elements), and how it is present in the world:
//
//   deposit — concentrated veins/mineral deposits in rock.
//   air     — an atmospheric gas (no rock deposit).
//   water   — dissolved in seawater (no rock deposit).
//   rock    — in ordinary rock at background levels.
//   decay   — only as a fleeting decay product inside uranium /
//             thorium ore; never a deposit of its own.
//   none    — synthetic only; does not occur in nature at all.
//
// Deposit rules are honest, not invented: gases and highly
// reactive elements never form mineable rock deposits;
// synthetic-only elements (technetium, promethium and everything
// from americium on) never occur as natural deposits; trace
// decay products (francium, astatine, radium, protactinium,
// neptunium, plutonium, polonium, actinium) exist only inside
// uranium/thorium ore. `layers` is the host rock a concentrated
// deposit can occur in; `gate` narrows it further — evaporites
// (salt, potash, borax) only in dry desert ground, bauxite only
// in warm wet soil, sulfur only on high volcanic ground.
//
// This file is pure data. Deposit generation (the seeded fields
// that place veins) lives in world.ts and calls pickElement().

export type ElementCategory =
  | 'alkali metal'
  | 'alkaline earth metal'
  | 'transition metal'
  | 'post-transition metal'
  | 'metalloid'
  | 'reactive nonmetal'
  | 'halogen'
  | 'noble gas'
  | 'lanthanide'
  | 'actinide';

export type Occurrence = 'natural' | 'trace' | 'synthetic';
export type AbundanceTier = 'abundant' | 'common' | 'uncommon' | 'rare' | 'trace' | 'none';
export type PresenceKind = 'deposit' | 'air' | 'water' | 'rock' | 'decay' | 'none';
export type HostLayer = 'topsoil' | 'clay' | 'sandstone' | 'basalt' | 'granite';
export type BiomeGate = 'desert' | 'warm-wet' | 'mountain';

export interface ElementDef {
  z: number;
  symbol: string;
  name: string;
  category: ElementCategory;
  occurrence: Occurrence;
  tier: AbundanceTier;
  /** Crustal abundance, parts per million (0 for synthetic). */
  ppm: number;
  presence: PresenceKind;
  /** Other ways it is present (seawater, air, rock, decay). */
  alsoIn: PresenceKind[];
  /** Rock layers a concentrated deposit can occur in. Empty =
   * no new deposit (the six legacy ores cover it, or it has none). */
  layers: HostLayer[];
  /** Only in this setting, when set. */
  gate?: BiomeGate;
}

// Compact rows: [z, symbol, name, category, occurrence, tier, ppm,
// presence, layers, gate?, alsoIn?]
type Row = [
  number,
  string,
  string,
  ElementCategory,
  Occurrence,
  AbundanceTier,
  number,
  PresenceKind,
  HostLayer[],
  BiomeGate?,
  PresenceKind[]?,
];

const ROWS: Row[] = [
  [1, 'H', 'Hydrogen', 'reactive nonmetal', 'natural', 'none', 1400, 'water', [], undefined, ['air']],
  [2, 'He', 'Helium', 'noble gas', 'natural', 'none', 0.008, 'air', []],
  [3, 'Li', 'Lithium', 'alkali metal', 'natural', 'common', 20, 'deposit', ['granite'], undefined, ['water']],
  [4, 'Be', 'Beryllium', 'alkaline earth metal', 'natural', 'uncommon', 2.8, 'deposit', ['granite']],
  [5, 'B', 'Boron', 'metalloid', 'natural', 'common', 10, 'deposit', ['clay', 'sandstone'], 'desert', ['water']],
  [6, 'C', 'Carbon', 'reactive nonmetal', 'natural', 'abundant', 200, 'deposit', [], undefined, ['air']], // coal — legacy ore; also CO2 in air
  [7, 'N', 'Nitrogen', 'reactive nonmetal', 'natural', 'none', 19, 'air', []],
  [8, 'O', 'Oxygen', 'reactive nonmetal', 'natural', 'none', 461000, 'air', [], undefined, ['rock', 'water']],
  [9, 'F', 'Fluorine', 'halogen', 'natural', 'common', 585, 'deposit', ['granite', 'sandstone'], undefined, ['water']],
  [10, 'Ne', 'Neon', 'noble gas', 'natural', 'none', 0.005, 'air', []],
  [11, 'Na', 'Sodium', 'alkali metal', 'natural', 'abundant', 23600, 'deposit', ['clay', 'sandstone'], 'desert', ['water']],
  [12, 'Mg', 'Magnesium', 'alkaline earth metal', 'natural', 'abundant', 23300, 'deposit', ['basalt', 'granite'], undefined, ['water']],
  [13, 'Al', 'Aluminium', 'post-transition metal', 'natural', 'abundant', 82300, 'deposit', ['topsoil', 'clay'], 'warm-wet', ['rock']],
  [14, 'Si', 'Silicon', 'metalloid', 'natural', 'abundant', 282000, 'deposit', ['granite', 'basalt', 'sandstone'], undefined, ['rock', 'water']],
  [15, 'P', 'Phosphorus', 'reactive nonmetal', 'natural', 'common', 1050, 'deposit', ['sandstone', 'clay']],
  [16, 'S', 'Sulfur', 'reactive nonmetal', 'natural', 'common', 350, 'deposit', ['basalt', 'granite'], 'mountain'],
  [17, 'Cl', 'Chlorine', 'halogen', 'natural', 'none', 145, 'water', []],
  [18, 'Ar', 'Argon', 'noble gas', 'natural', 'none', 3.5, 'air', []],
  [19, 'K', 'Potassium', 'alkali metal', 'natural', 'abundant', 20900, 'deposit', ['clay', 'sandstone'], 'desert', ['water']],
  [20, 'Ca', 'Calcium', 'alkaline earth metal', 'natural', 'abundant', 41500, 'deposit', ['sandstone', 'clay'], undefined, ['water']],
  [21, 'Sc', 'Scandium', 'transition metal', 'natural', 'uncommon', 22, 'deposit', ['granite', 'sandstone']],
  [22, 'Ti', 'Titanium', 'transition metal', 'natural', 'abundant', 5650, 'deposit', ['basalt', 'granite']],
  [23, 'V', 'Vanadium', 'transition metal', 'natural', 'common', 120, 'deposit', ['sandstone', 'basalt', 'granite']],
  [24, 'Cr', 'Chromium', 'transition metal', 'natural', 'common', 102, 'deposit', ['basalt', 'granite']],
  [25, 'Mn', 'Manganese', 'transition metal', 'natural', 'abundant', 950, 'deposit', ['sandstone', 'basalt']],
  [26, 'Fe', 'Iron', 'transition metal', 'natural', 'abundant', 56300, 'deposit', []], // legacy ore
  [27, 'Co', 'Cobalt', 'transition metal', 'natural', 'common', 25, 'deposit', ['basalt', 'granite']],
  [28, 'Ni', 'Nickel', 'transition metal', 'natural', 'common', 84, 'deposit', ['basalt', 'granite']],
  [29, 'Cu', 'Copper', 'transition metal', 'natural', 'common', 60, 'deposit', []], // legacy ore
  [30, 'Zn', 'Zinc', 'transition metal', 'natural', 'common', 70, 'deposit', ['sandstone', 'basalt', 'granite']],
  [31, 'Ga', 'Gallium', 'post-transition metal', 'natural', 'uncommon', 19, 'deposit', ['granite', 'basalt']],
  [32, 'Ge', 'Germanium', 'metalloid', 'natural', 'uncommon', 1.5, 'deposit', ['granite', 'basalt']],
  [33, 'As', 'Arsenic', 'metalloid', 'natural', 'uncommon', 1.8, 'deposit', ['granite', 'basalt']],
  [34, 'Se', 'Selenium', 'reactive nonmetal', 'natural', 'uncommon', 0.05, 'deposit', ['basalt', 'granite']],
  [35, 'Br', 'Bromine', 'halogen', 'natural', 'none', 2.4, 'water', []],
  [36, 'Kr', 'Krypton', 'noble gas', 'natural', 'none', 0.0001, 'air', []],
  [37, 'Rb', 'Rubidium', 'alkali metal', 'natural', 'common', 90, 'deposit', ['granite'], undefined, ['water']],
  [38, 'Sr', 'Strontium', 'alkaline earth metal', 'natural', 'common', 370, 'deposit', ['sandstone', 'clay'], undefined, ['water']],
  [39, 'Y', 'Yttrium', 'transition metal', 'natural', 'common', 33, 'deposit', ['granite']],
  [40, 'Zr', 'Zirconium', 'transition metal', 'natural', 'common', 165, 'deposit', ['granite', 'sandstone']],
  [41, 'Nb', 'Niobium', 'transition metal', 'natural', 'uncommon', 20, 'deposit', ['granite']],
  [42, 'Mo', 'Molybdenum', 'transition metal', 'natural', 'common', 1.2, 'deposit', ['granite', 'basalt']],
  [43, 'Tc', 'Technetium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [44, 'Ru', 'Ruthenium', 'transition metal', 'natural', 'rare', 0.001, 'deposit', ['basalt', 'granite']],
  [45, 'Rh', 'Rhodium', 'transition metal', 'natural', 'rare', 0.001, 'deposit', ['basalt', 'granite']],
  [46, 'Pd', 'Palladium', 'transition metal', 'natural', 'rare', 0.015, 'deposit', ['basalt', 'granite']],
  [47, 'Ag', 'Silver', 'transition metal', 'natural', 'uncommon', 0.075, 'deposit', []], // legacy ore
  [48, 'Cd', 'Cadmium', 'transition metal', 'natural', 'uncommon', 0.15, 'deposit', ['sandstone', 'granite']],
  [49, 'In', 'Indium', 'post-transition metal', 'natural', 'uncommon', 0.25, 'deposit', ['granite', 'sandstone']],
  [50, 'Sn', 'Tin', 'post-transition metal', 'natural', 'common', 2.3, 'deposit', []], // legacy ore
  [51, 'Sb', 'Antimony', 'metalloid', 'natural', 'uncommon', 0.2, 'deposit', ['granite', 'basalt']],
  [52, 'Te', 'Tellurium', 'metalloid', 'natural', 'uncommon', 0.001, 'deposit', ['granite', 'basalt']],
  [53, 'I', 'Iodine', 'halogen', 'natural', 'none', 0.45, 'water', []],
  [54, 'Xe', 'Xenon', 'noble gas', 'natural', 'none', 0.00003, 'air', []],
  [55, 'Cs', 'Caesium', 'alkali metal', 'natural', 'uncommon', 3, 'deposit', ['granite']],
  [56, 'Ba', 'Barium', 'alkaline earth metal', 'natural', 'common', 425, 'deposit', ['sandstone', 'clay', 'granite']],
  [57, 'La', 'Lanthanum', 'lanthanide', 'natural', 'common', 39, 'deposit', ['granite', 'sandstone']],
  [58, 'Ce', 'Cerium', 'lanthanide', 'natural', 'common', 66.5, 'deposit', ['granite', 'sandstone']],
  [59, 'Pr', 'Praseodymium', 'lanthanide', 'natural', 'common', 9.2, 'deposit', ['granite', 'sandstone']],
  [60, 'Nd', 'Neodymium', 'lanthanide', 'natural', 'common', 41.5, 'deposit', ['granite', 'sandstone']],
  [61, 'Pm', 'Promethium', 'lanthanide', 'synthetic', 'none', 0, 'none', []],
  [62, 'Sm', 'Samarium', 'lanthanide', 'natural', 'common', 7.05, 'deposit', ['granite', 'sandstone']],
  [63, 'Eu', 'Europium', 'lanthanide', 'natural', 'uncommon', 2, 'deposit', ['granite', 'sandstone']],
  [64, 'Gd', 'Gadolinium', 'lanthanide', 'natural', 'common', 6.2, 'deposit', ['granite', 'sandstone']],
  [65, 'Tb', 'Terbium', 'lanthanide', 'natural', 'rare', 1.2, 'deposit', ['granite']],
  [66, 'Dy', 'Dysprosium', 'lanthanide', 'natural', 'common', 5.2, 'deposit', ['granite', 'sandstone']],
  [67, 'Ho', 'Holmium', 'lanthanide', 'natural', 'rare', 1.3, 'deposit', ['granite']],
  [68, 'Er', 'Erbium', 'lanthanide', 'natural', 'uncommon', 3.5, 'deposit', ['granite', 'sandstone']],
  [69, 'Tm', 'Thulium', 'lanthanide', 'natural', 'rare', 0.5, 'deposit', ['granite']],
  [70, 'Yb', 'Ytterbium', 'lanthanide', 'natural', 'uncommon', 3.2, 'deposit', ['granite']],
  [71, 'Lu', 'Lutetium', 'lanthanide', 'natural', 'rare', 0.5, 'deposit', ['granite']],
  [72, 'Hf', 'Hafnium', 'transition metal', 'natural', 'uncommon', 3, 'deposit', ['granite']],
  [73, 'Ta', 'Tantalum', 'transition metal', 'natural', 'uncommon', 2, 'deposit', ['granite', 'sandstone']],
  [74, 'W', 'Tungsten', 'transition metal', 'natural', 'common', 1.25, 'deposit', ['granite']],
  [75, 'Re', 'Rhenium', 'transition metal', 'natural', 'rare', 0.0007, 'deposit', ['granite', 'basalt']],
  [76, 'Os', 'Osmium', 'transition metal', 'natural', 'rare', 0.0015, 'deposit', ['basalt', 'granite']],
  [77, 'Ir', 'Iridium', 'transition metal', 'natural', 'rare', 0.001, 'deposit', ['basalt', 'granite']],
  [78, 'Pt', 'Platinum', 'transition metal', 'natural', 'rare', 0.005, 'deposit', ['basalt', 'granite']],
  [79, 'Au', 'Gold', 'transition metal', 'natural', 'rare', 0.004, 'deposit', []], // legacy ore
  [80, 'Hg', 'Mercury', 'transition metal', 'natural', 'rare', 0.085, 'deposit', ['basalt', 'granite']],
  [81, 'Tl', 'Thallium', 'post-transition metal', 'natural', 'uncommon', 0.85, 'deposit', ['granite', 'basalt']],
  [82, 'Pb', 'Lead', 'post-transition metal', 'natural', 'common', 14, 'deposit', ['sandstone', 'granite']],
  [83, 'Bi', 'Bismuth', 'post-transition metal', 'natural', 'uncommon', 0.0085, 'deposit', ['granite']],
  [84, 'Po', 'Polonium', 'post-transition metal', 'natural', 'trace', 0, 'decay', []],
  [85, 'At', 'Astatine', 'halogen', 'natural', 'trace', 0, 'decay', []],
  [86, 'Rn', 'Radon', 'noble gas', 'natural', 'trace', 0, 'air', [], undefined, ['decay']],
  [87, 'Fr', 'Francium', 'alkali metal', 'natural', 'trace', 0, 'decay', []],
  [88, 'Ra', 'Radium', 'alkaline earth metal', 'natural', 'trace', 0.0000009, 'decay', []],
  [89, 'Ac', 'Actinium', 'actinide', 'natural', 'trace', 0, 'decay', []],
  [90, 'Th', 'Thorium', 'actinide', 'natural', 'common', 9.6, 'deposit', ['granite', 'sandstone']],
  [91, 'Pa', 'Protactinium', 'actinide', 'natural', 'trace', 0, 'decay', []],
  [92, 'U', 'Uranium', 'actinide', 'natural', 'common', 2.7, 'deposit', ['sandstone', 'granite']],
  [93, 'Np', 'Neptunium', 'actinide', 'natural', 'trace', 0, 'decay', []],
  [94, 'Pu', 'Plutonium', 'actinide', 'natural', 'trace', 0, 'decay', []],
  [95, 'Am', 'Americium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [96, 'Cm', 'Curium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [97, 'Bk', 'Berkelium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [98, 'Cf', 'Californium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [99, 'Es', 'Einsteinium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [100, 'Fm', 'Fermium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [101, 'Md', 'Mendelevium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [102, 'No', 'Nobelium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [103, 'Lr', 'Lawrencium', 'actinide', 'synthetic', 'none', 0, 'none', []],
  [104, 'Rf', 'Rutherfordium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [105, 'Db', 'Dubnium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [106, 'Sg', 'Seaborgium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [107, 'Bh', 'Bohrium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [108, 'Hs', 'Hassium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [109, 'Mt', 'Meitnerium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [110, 'Ds', 'Darmstadtium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [111, 'Rg', 'Roentgenium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [112, 'Cn', 'Copernicium', 'transition metal', 'synthetic', 'none', 0, 'none', []],
  [113, 'Nh', 'Nihonium', 'post-transition metal', 'synthetic', 'none', 0, 'none', []],
  [114, 'Fl', 'Flerovium', 'post-transition metal', 'synthetic', 'none', 0, 'none', []],
  [115, 'Mc', 'Moscovium', 'post-transition metal', 'synthetic', 'none', 0, 'none', []],
  [116, 'Lv', 'Livermorium', 'post-transition metal', 'synthetic', 'none', 0, 'none', []],
  [117, 'Ts', 'Tennessine', 'halogen', 'synthetic', 'none', 0, 'none', []],
  [118, 'Og', 'Oganesson', 'noble gas', 'synthetic', 'none', 0, 'none', []],
];

export const ELEMENTS: ElementDef[] = ROWS.map(
  ([z, symbol, name, category, occurrence, tier, ppm, presence, layers, gate, alsoIn]) => ({
    z,
    symbol,
    name,
    category,
    occurrence,
    tier,
    ppm,
    presence,
    alsoIn: alsoIn ?? [],
    layers,
    gate,
  }),
);

export const ELEMENT_COUNT = ELEMENTS.length; // 118
export const DEPOSIT_ELEMENTS = ELEMENTS.filter((e) => e.presence === 'deposit');
export const NATURAL_ELEMENTS = ELEMENTS.filter((e) => e.occurrence !== 'synthetic');
export const SYNTHETIC_ELEMENTS = ELEMENTS.filter((e) => e.occurrence === 'synthetic');
/** Elements dissolved in seawater (no rock deposit of their own). */
export const SEAWATER_ELEMENTS = ELEMENTS.filter(
  (e) => e.presence === 'water' || e.alsoIn.includes('water'),
).map((e) => e.symbol);
/** Atmospheric gases. */
export const AIR_ELEMENTS = ELEMENTS.filter(
  (e) => e.presence === 'air' || e.alsoIn.includes('air'),
).map((e) => e.symbol);
/** Only ever found inside uranium/thorium ore, as decay products. */
export const DECAY_ELEMENTS = ELEMENTS.filter((e) => e.presence === 'decay').map((e) => e.symbol);

const BY_SYMBOL = new Map(ELEMENTS.map((e) => [e.symbol, e]));
const BY_Z = new Map(ELEMENTS.map((e) => [e.z, e]));

export function elementBySymbol(symbol: string): ElementDef | undefined {
  return BY_SYMBOL.get(symbol);
}

export function elementByZ(z: number): ElementDef | undefined {
  return BY_Z.get(z);
}

/** Map colour per category (classic periodic-table palette), for
 * the Elements overlay on the world map. */
export const CATEGORY_COLOR: Record<ElementCategory, string> = {
  'alkali metal': '#e85252',
  'alkaline earth metal': '#f2a541',
  'transition metal': '#7aa8e8',
  'post-transition metal': '#b08bd6',
  metalloid: '#7fc97a',
  'reactive nonmetal': '#e8d44a',
  halogen: '#f2a0c0',
  'noble gas': '#d8a0d8',
  lanthanide: '#6ec9c9',
  actinide: '#8ac97a',
};

/** Rarity weights for the deposit pick: abundant crust elements
 * dominate; rare ones are a small slice of every vein field. */
export const TIER_WEIGHT: Record<AbundanceTier, number> = {
  abundant: 100,
  common: 35,
  uncommon: 20,
  rare: 6,
  trace: 0,
  none: 0,
};

interface TableEntry {
  symbol: string;
  /** Cumulative weight up to and including this entry. */
  cum: number;
}

const tables = new Map<string, { entries: TableEntry[]; total: number }>();

/** Weighted pick table for one host rock + setting. Built once
 * from the element data; the caller supplies only the seeded
 * roll r in [0, 1). */
export function depositTable(layer: HostLayer, gate: '' | BiomeGate): { entries: TableEntry[]; total: number } {
  const key = gate ? `${layer}:${gate}` : layer;
  let t = tables.get(key);
  if (t) return t;
  const entries: TableEntry[] = [];
  let total = 0;
  for (const def of ELEMENTS) {
    if (def.presence !== 'deposit') continue;
    if (def.layers.length === 0) continue; // legacy ore, or no deposit
    if (!def.layers.includes(layer)) continue;
    if (def.gate && def.gate !== gate) continue;
    const w = TIER_WEIGHT[def.tier];
    if (w <= 0) continue;
    total += w;
    entries.push({ symbol: def.symbol, cum: total });
  }
  t = { entries, total };
  tables.set(key, t);
  return t;
}

/** Which element a deposit tile holds: a weighted roll over the
 * elements that can occur in this host rock and setting. Pure
 * function of (layer, gate, r) — determinism comes from the
 * caller hashing (seed, x, y) into r. */
export function pickElement(layer: HostLayer, gate: '' | BiomeGate, r: number): string | null {
  const t = depositTable(layer, gate);
  if (t.total <= 0) return null;
  const roll = r * t.total;
  // Linear scan — tables are short (tens of entries).
  for (const e of t.entries) {
    if (roll < e.cum) return e.symbol;
  }
  return t.entries[t.entries.length - 1].symbol;
}
