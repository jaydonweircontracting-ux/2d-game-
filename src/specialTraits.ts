// specialTraits.ts — special traits for the people in The Long Run.
//
// The idea comes from a tiny WorldBox unlocker mod the user
// uploaded (WorldBoxUnlocked.dll: it only flips can_be_given /
// can_be_removed on 6 WorldBox traits — no systems, no assets,
// no mechanics). "Everything we need" from it is the CONCEPT:
// NPCs carry rare special traits with real effects, and the
// player can give and remove them. Everything here is our own
// code, our own mechanics, our own numbers — nothing copied
// from WorldBox. The six trait ids keep the unlocked set's
// names so the player's unlock maps 1:1 onto our game.
//
// A special trait is separate from the personality traits
// (curiosity, strength, ...) in knowledge.ts: personality is
// a 0–100 slider every person has; a special trait is a rare
// flag a person either carries or does not, with a concrete
// effect in the sim. Traits live on the Person as
// `special: SpecialTraitId[]` (people.ts) and show on the
// tap-to-inspect card, where the player gives/removes them.
//
// Every number below is a plain multiplier on an existing
// system — no parallel systems. Learning effects go through
// the existing knowledge system (observe threshold /
// experiment rate / teaching), needs effects through the
// existing decay, movement through the existing step
// interval, water through the existing walkability.

export type SpecialTraitId =
  | 'miracle_born'
  | 'scar_of_divinity'
  | 'rat'
  | 'ratKing'
  | 'zombie'
  | 'boat';

export interface SpecialTraitDef {
  id: SpecialTraitId;
  name: string;
  icon: string;
  blurb: string;
}

export const SPECIAL_TRAIT_IDS: SpecialTraitId[] = [
  'miracle_born',
  'scar_of_divinity',
  'rat',
  'ratKing',
  'zombie',
  'boat',
];

export const SPECIAL_TRAITS: Record<SpecialTraitId, SpecialTraitDef> = {
  miracle_born: {
    id: 'miracle_born',
    name: 'Miracle-Born',
    icon: '✨',
    blurb: 'Born under a miracle: learns and discovers much faster, and heals twice as fast.',
  },
  scar_of_divinity: {
    id: 'scar_of_divinity',
    name: 'Scar of Divinity',
    icon: '🕊️',
    blurb: 'Touched by the divine: teaches far better, and people nearby learn faster.',
  },
  rat: {
    id: 'rat',
    name: 'Rat',
    icon: '🐀',
    blurb: 'Small and quick: eats half as much, moves faster, tires slower.',
  },
  ratKing: {
    id: 'ratKing',
    name: 'Rat King',
    icon: '👑',
    blurb: 'A natural leader of the pack: the whole settlement works faster around them.',
  },
  zombie: {
    id: 'zombie',
    name: 'Zombie',
    icon: '🧟',
    blurb: 'Tireless and hard to kill: hunger and thirst drain far slower, harm hurts half as much — but learns slower.',
  },
  boat: {
    id: 'boat',
    name: 'Boat',
    icon: '⛵',
    blurb: 'At home on the water: crosses water tiles other people cannot, and drinks easily.',
  },
};

export function isSpecialTraitId(v: string): v is SpecialTraitId {
  return (SPECIAL_TRAIT_IDS as string[]).includes(v);
}

export function hasSpecial(traits: SpecialTraitId[], id: SpecialTraitId): boolean {
  return traits.includes(id);
}

/** Pure give: returns a new list with the trait added (no-op if already there). */
export function withSpecial(traits: SpecialTraitId[], id: SpecialTraitId): SpecialTraitId[] {
  return traits.includes(id) ? [...traits] : [...traits, id];
}

/** Pure remove: returns a new list without the trait (no-op if absent). */
export function withoutSpecial(traits: SpecialTraitId[], id: SpecialTraitId): SpecialTraitId[] {
  return traits.filter((t) => t !== id);
}

// — Birth: traits enter the population naturally, rarely. —

/** Roll what a newborn arrives with. At most one trait:
 * miracle_born 4%, rat 2%, boat 2%, scar_of_divinity 1%,
 * ratKing 1%, zombie 1% — about 1 birth in 9 carries
 * anything. Deterministic for a given rng stream. */
export function rollBirthSpecial(rng: () => number): SpecialTraitId[] {
  const r = rng();
  if (r < 0.04) return ['miracle_born'];
  if (r < 0.06) return ['rat'];
  if (r < 0.08) return ['boat'];
  if (r < 0.09) return ['scar_of_divinity'];
  if (r < 0.1) return ['ratKing'];
  if (r < 0.11) return ['zombie'];
  return [];
}

// — Effect multipliers (all pure functions of the trait list) —

/** Hunger drain per hour: rat eats half as much, zombie far less. */
export function hungerRateMul(traits: SpecialTraitId[]): number {
  let m = 1;
  if (hasSpecial(traits, 'rat')) m *= 0.5;
  if (hasSpecial(traits, 'zombie')) m *= 0.35;
  return m;
}

/** Thirst drain per hour: zombie barely thirsts. */
export function thirstRateMul(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'zombie') ? 0.35 : 1;
}

/** Energy drain per hour: rat tires slower, zombie barely tires. */
export function energyRateMul(traits: SpecialTraitId[]): number {
  let m = 1;
  if (hasSpecial(traits, 'rat')) m *= 0.7;
  if (hasSpecial(traits, 'zombie')) m *= 0.9;
  return m;
}

/** Healing rate when fed and warm: miracle-born mends twice as fast. */
export function healRateMul(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'miracle_born') ? 2 : 1;
}

/** Harm rate when starving, thirsty or freezing: zombie is hard to kill. */
export function harmRateMul(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'zombie') ? 0.5 : 1;
}

/** Learning rate (experiment attempts, practice): miracle-born
 * learns much faster, zombie slower. Applied through the
 * existing knowledge system, never beside it. */
export function learnRateMul(traits: SpecialTraitId[]): number {
  let m = 1;
  if (hasSpecial(traits, 'miracle_born')) m *= 1.6;
  if (hasSpecial(traits, 'zombie')) m *= 0.6;
  return m;
}

/** Observation threshold shift (steps of watching before a
 * discovery clicks): miracle-born needs 2 fewer, zombie 2
 * more; a scarred teacher nearby (passed in) takes 1 off. */
export function observeDelta(traits: SpecialTraitId[], nearScar = false): number {
  let d = 0;
  if (hasSpecial(traits, 'miracle_born')) d -= 2;
  if (hasSpecial(traits, 'zombie')) d += 2;
  if (nearScar) d -= 1;
  return d;
}

/** Step speed: rat moves 30% faster. */
export function speedMul(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'rat') ? 1.3 : 1;
}

/** Hunger restored per meal: rat gets half as much again from
 * the same food, so they eat less often. */
export function mealMul(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'rat') ? 1.5 : 1;
}

/** Teaching: a scarred teacher's lessons reach one knowledge
 * level higher than the discovery's normal teach cap. */
export function teachGivesBonus(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'scar_of_divinity') ? 1 : 0;
}

/** Teaching chance per decision: a scarred teacher is far
 * more likely to be the one teaching. */
export function teachChanceBonus(traits: SpecialTraitId[]): number {
  return hasSpecial(traits, 'scar_of_divinity') ? 0.3 : 0;
}

/** Settlement work speed: everyone at a site with a rat king
 * works 25% faster (steps come sooner). */
export function siteWorkMul(hasRatKingAtSite: boolean): number {
  return hasRatKingAtSite ? 1.25 : 1;
}

/** Water crossing: only boat people walk on water/shallow tiles. */
export function canCrossWater(traits: SpecialTraitId[]): boolean {
  return hasSpecial(traits, 'boat');
}
