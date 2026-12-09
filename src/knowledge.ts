// knowledge.ts — the knowledge system (Milestone 3).
//
// One general learning engine, not a separate AI per
// profession: every NPC carries personal knowledge, learns by
// observation and experimentation, improves skills by practice,
// and teaches what they know to nearby NPCs — so a discovery
// spreads through a settlement person by person, and never
// becomes available to everyone the moment one NPC finds it.
//
// Knowledge levels (spec §5): Unknown → Observed →
// Experimented → Discovered → Practiced → Mastered →
// Documented → Taught. Documented needs writing (a later
// milestone — unreachable here); Taught means this NPC has
// taught the discovery to someone else after mastering it.
// Skills are separate from discoveries: gathering,
// woodworking, toolmaking and cooking improve with practice
// (xp), and make the same action better — a skilled
// woodworker wastes less wood, a skilled toolmaker's
// experiments succeed more often.

export const KNOWLEDGE_LEVELS = [
  'Unknown',
  'Observed',
  'Experimented',
  'Discovered',
  'Practiced',
  'Mastered',
  'Documented',
  'Taught',
] as const;

export function levelName(level: number): string {
  return KNOWLEDGE_LEVELS[Math.max(0, Math.min(KNOWLEDGE_LEVELS.length - 1, level))] ?? 'Unknown';
}

export interface DiscoveryDef {
  id: string;
  name: string;
  /** Level a teacher must have to teach it. */
  teachMin: number;
  /** Highest level being taught can give the learner. */
  teachGives: number;
  /** Prerequisite discovery + level, or null. */
  prereq: { id: string; level: number } | null;
}

export const DISCOVERIES: DiscoveryDef[] = [
  { id: 'stone-cutting', name: 'Stone cutting', teachMin: 4, teachGives: 3, prereq: null },
  { id: 'wooden-tools', name: 'Wooden tools', teachMin: 4, teachGives: 3, prereq: { id: 'stone-cutting', level: 3 } },
  { id: 'fire', name: 'Fire', teachMin: 4, teachGives: 3, prereq: { id: 'stone-cutting', level: 4 } },
  { id: 'tent-making', name: 'Tent making', teachMin: 4, teachGives: 3, prereq: { id: 'fire', level: 3 } },
  { id: 'cooking', name: 'Cooking', teachMin: 4, teachGives: 3, prereq: { id: 'fire', level: 3 } },
  // Farming (Milestone 5): observed at wild grain, then tried
  // with seeds in hand near home. No stone prerequisite —
  // planting is older than knapping in this world.
  { id: 'farming', name: 'Farming', teachMin: 4, teachGives: 3, prereq: null },
  { id: 'animal-tracking', name: 'Animal tracking', teachMin: 4, teachGives: 3, prereq: null },
  { id: 'hunting', name: 'Hunting', teachMin: 4, teachGives: 3, prereq: { id: 'animal-tracking', level: 3 } },
  { id: 'animal-husbandry', name: 'Animal husbandry', teachMin: 4, teachGives: 3, prereq: { id: 'hunting', level: 3 } },
  // Industry (Milestone 6): mining, smelting, alloys, iron.
  // Mining needs stone tools to chip ore; smelting needs
  // mining (and, in the brain, fire — the knowledge table
  // holds one prerequisite, the brain gates the rest);
  // bronze needs smelting and, in the brain, copper AND tin
  // ore in hand; iron smelting needs practiced smelting
  // plus charcoal, which the brain gates.
  { id: 'mining', name: 'Mining', teachMin: 4, teachGives: 3, prereq: { id: 'stone-cutting', level: 3 } },
  { id: 'smelting', name: 'Smelting', teachMin: 4, teachGives: 3, prereq: { id: 'mining', level: 3 } },
  { id: 'bronze', name: 'Bronze', teachMin: 4, teachGives: 3, prereq: { id: 'smelting', level: 3 } },
  { id: 'iron-smelting', name: 'Iron smelting', teachMin: 4, teachGives: 3, prereq: { id: 'smelting', level: 4 } },
  // Watercraft are discoveries, never starting equipment. Floating is
  // learned by observing shore debris; boatbuilding requires practiced
  // knowledge of floating and wooden tools, plus a completed dock.
  { id: 'floating', name: 'Floating', teachMin: 4, teachGives: 3, prereq: null },
  { id: 'boatbuilding', name: 'Boatbuilding', teachMin: 4, teachGives: 3, prereq: { id: 'floating', level: 3 } },
];

export function discoveryDef(id: string): DiscoveryDef | undefined {
  return DISCOVERIES.find((d) => d.id === id);
}

export type SkillId = 'gathering' | 'woodworking' | 'toolmaking' | 'cooking' | 'farming' | 'mining' | 'smelting' | 'smithing';

export const SKILL_IDS: SkillId[] = ['gathering', 'woodworking', 'toolmaking', 'cooking', 'farming', 'mining', 'smelting', 'smithing'];

/** Skill level from xp: 100 xp per level, capped at 5. */
export function skillLevel(xp: number): number {
  return Math.min(5, Math.max(0, Math.floor(xp / 100)));
}

/** Practice xp needed to go Discovered (3) -> Practiced (4)
 * and Practiced (4) -> Mastered (5). */
const PRACTICE_XP = [0, 0, 0, 50, 150];

export interface Traits {
  curiosity: number;
  intelligence: number;
  creativity: number;
  memory: number;
  strength: number;
  sociability: number;
  cooperation: number;
  caution: number;
  ambition: number;
}

export const TRAIT_IDS: Array<keyof Traits> = [
  'curiosity',
  'intelligence',
  'creativity',
  'memory',
  'strength',
  'sociability',
  'cooperation',
  'caution',
  'ambition',
];

/** Traits are 20–95, bell-ish (mean of two rolls): people
 * differ, but nobody is a 0 or a 100 in everything. */
export function makeTraits(rng: () => number): Traits {
  const t = {} as Traits;
  for (const id of TRAIT_IDS) {
    t[id] = Math.round(20 + ((rng() + rng()) / 2) * 75);
  }
  return t;
}

export interface KnowledgeEntry {
  level: number;
  /** Practice xp toward the next level (only counts at
   * Discovered/Practiced). */
  xp: number;
}

/** One NPC's personal knowledge: what they know, and how
 * well. Nothing here is shared or global — teaching copies
 * it person to person. */
export class Knowledge {
  private m = new Map<string, KnowledgeEntry>();

  levelOf(id: string): number {
    return this.m.get(id)?.level ?? 0;
  }

  /** Direct set (probe/setup only — the sim never sets a
   * level outright except through observe/experiment/
   * practice/teach). */
  setLevel(id: string, level: number): void {
    this.m.set(id, { level: Math.max(0, Math.min(7, level)), xp: 0 });
  }

  /** Notice something: Unknown -> Observed. Returns true if
   * it advanced. */
  observe(id: string): boolean {
    if (this.levelOf(id) !== 0) return false;
    this.m.set(id, { level: 1, xp: 0 });
    return true;
  }

  /** Try to make the discovery work. Only from Observed (1)
   * or Experimented (2), and only if the prerequisite is met.
   * Not every attempt succeeds: the chance rises with
   * intelligence, creativity and toolmaking skill. Success ->
   * Discovered (3); failure -> Experimented (2) and a little
   * toolmaking practice either way. */
  attempt(
    id: string,
    traits: Traits,
    toolmakingLevel: number,
    rng: () => number,
  ): { success: boolean; level: number } {
    const def = discoveryDef(id);
    const level = this.levelOf(id);
    if (!def || (level !== 1 && level !== 2)) return { success: false, level };
    if (def.prereq && this.levelOf(def.prereq.id) < def.prereq.level) {
      return { success: false, level };
    }
    const chance = Math.min(
      0.9,
      0.25 + traits.intelligence / 300 + traits.creativity / 300 + toolmakingLevel * 0.08,
    );
    if (rng() < chance) {
      this.m.set(id, { level: 3, xp: 0 });
      return { success: true, level: 3 };
    }
    this.m.set(id, { level: 2, xp: 0 });
    return { success: false, level: 2 };
  }

  /** Practice something already discovered: xp accrues and
   * the level rises Discovered -> Practiced -> Mastered. */
  practice(id: string, xpGain: number): number {
    const level = this.levelOf(id);
    if (level < 3 || level >= 5) return level;
    const e = this.m.get(id)!;
    e.xp += xpGain;
    if (e.xp >= PRACTICE_XP[level]) {
      e.xp = 0;
      e.level = level + 1;
      this.m.set(id, e);
      return e.level;
    }
    this.m.set(id, e);
    return level;
  }

  /** Learn from a teacher standing nearby. The teacher must
   * have the discovery at Practiced or better, and the
   * learner must not already know it as well or better.
   * Teaching gives at most Discovered — the learner must
   * practice to go further — and a forgetful learner may not
   * retain the lesson (memory scales the stick chance). A
   * Mastered teacher who teaches becomes Taught (7). The
   * optional bonus (a scarred teacher) lifts the teach cap
   * by that many levels. */
  teachFrom(
    teacher: Knowledge,
    id: string,
    learnerMemory: number,
    rng: () => number,
    bonus = 0,
  ): { taught: boolean; level: number } {
    const def = discoveryDef(id);
    if (!def) return { taught: false, level: this.levelOf(id) };
    const teacherLevel = teacher.levelOf(id);
    if (teacherLevel < def.teachMin) return { taught: false, level: this.levelOf(id) };
    const give = Math.min(def.teachGives + bonus, teacherLevel - 1);
    if (this.levelOf(id) >= give) return { taught: false, level: this.levelOf(id) };
    // The lesson sticks with probability 0.5 + memory/200
    // (memory 50 -> 0.75, memory 90 -> 0.95).
    if (rng() >= 0.5 + learnerMemory / 200) return { taught: false, level: this.levelOf(id) };
    this.m.set(id, { level: give, xp: 0 });
    if (teacherLevel === 5) teacher.setLevel(id, 7);
    return { taught: true, level: give };
  }

  /** Pass fragments of family knowledge to a child. Parents do not give a child
   * finished mastery: inherited know-how starts as Experimented (2), and the
   * child must still practise, test and discover it independently. */
  inheritFrom(parents: Knowledge[], learnerMemory: number, rng: () => number): string[] {
    const inherited: string[] = [];
    const chance = Math.max(0.05, Math.min(0.65, 0.12 + learnerMemory / 220));
    for (const def of DISCOVERIES) {
      const strongest = Math.max(0, ...parents.map(parent => parent.levelOf(def.id)));
      if (strongest < 3 || this.levelOf(def.id) > 0 || rng() >= chance) continue;
      this.m.set(def.id, { level: 2, xp: 0 });
      inherited.push(def.id);
    }
    return inherited;
  }

  /** Everything this NPC knows, for inspect and tests. */
  summary(): Array<{ id: string; name: string; level: number; levelName: string }> {
    const out: Array<{ id: string; name: string; level: number; levelName: string }> = [];
    for (const def of DISCOVERIES) {
      const level = this.levelOf(def.id);
      if (level > 0) out.push({ id: def.id, name: def.name, level, levelName: levelName(level) });
    }
    return out;
  }
}
