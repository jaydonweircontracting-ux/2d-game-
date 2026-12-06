// civilization.ts — settlement-scale simulation for The Long Run.
// Additive civic layer over the authoritative People/Farm/Industry/Knowledge systems.
// Design inspiration: Songs of Syx's population/economy depth. Original code and data.
export interface CitizenSnapshot {
  id: number; name: string; site: number; profession: string; state: string;
  needs: { hunger: number; thirst: number; energy: number; warmth: number; health: number };
  skills?: Record<string, number>; knowledge?: string[];
}
export interface SettlementSnapshot { x: number; y: number; name: string | null }
export type EraId = 'survival' | 'settlement' | 'agriculture' | 'craft' | 'metallurgy' | 'recordkeeping' | 'commerce' | 'engineering' | 'industry' | 'exploration';
export interface EraDefinition { id: EraId; label: string; description: string; population: number; evidence: string[] }
export interface ChronicleEntry { day: number; year: number; kind: 'milestone' | 'population' | 'settlement' | 'crisis'; title: string; detail: string }
export interface SettlementCensus {
  site: number; name: string; population: number; workers: number; averageWellbeing: number;
  foodWorkers: number; craftWorkers: number; knowledgeWorkers: number;
  stage: 'camp' | 'hamlet' | 'village' | 'town' | 'city';
}
export interface CivilizationSnapshot {
  day: number; year: number; population: number; settlements: number; averageWellbeing: number;
  employment: number; era: EraId; eraLabel: string; unlocked: EraId[];
  census: SettlementCensus[]; professions: Record<string, number>;
  chronicle: ChronicleEntry[]; discoveries: string[];
}
const ERAS: EraDefinition[] = [
  { id: 'survival', label: 'Survival', description: 'People secure food, water, warmth and shelter.', population: 1, evidence: [] },
  { id: 'settlement', label: 'Permanent settlements', description: 'A stable population establishes homes and shared work.', population: 4, evidence: ['settlement'] },
  { id: 'agriculture', label: 'Agriculture', description: 'People cultivate crops and manage food surpluses.', population: 4, evidence: ['farmer'] },
  { id: 'craft', label: 'Specialised crafts', description: 'Skills and labour become specialised across the community.', population: 6, evidence: ['craft'] },
  { id: 'metallurgy', label: 'Metallurgy', description: 'Mining and smelting turn ore into useful metals and tools.', population: 6, evidence: ['miner', 'smith'] },
  { id: 'recordkeeping', label: 'Recorded knowledge', description: 'Communities preserve discoveries and shared history.', population: 8, evidence: ['knowledge'] },
  { id: 'commerce', label: 'Trade networks', description: 'Settlements exchange goods and develop interdependent economies.', population: 12, evidence: ['trade'] },
  { id: 'engineering', label: 'Engineering', description: 'Advanced construction and coordinated infrastructure emerge.', population: 16, evidence: ['engineer'] },
  { id: 'industry', label: 'Industry', description: 'Large-scale production chains support dense populations.', population: 24, evidence: ['industry'] },
  { id: 'exploration', label: 'Exploration', description: 'Communities organise expeditions beyond familiar territory.', population: 30, evidence: ['exploration'] },
];
const FOOD = new Set(['farmer', 'fisher', 'hunter', 'gatherer', 'herder']);
const CRAFT = new Set(['woodworker', 'builder', 'cook', 'potter', 'weaver', 'craftsman']);
const KNOWLEDGE = new Set(['teacher', 'scholar', 'scribe', 'researcher']);
const clamp = (v: number): number => Math.max(0, Math.min(100, v));
export class Civilization {
  private lastDay = -1;
  private chronicle: ChronicleEntry[] = [];
  private unlocked: EraId[] = ['survival'];
  private discoveries: string[] = [];
  private lastPopulation = -1;
  private lastSettlementCount = -1;
  private current: CivilizationSnapshot = {
    day: 1, year: 1, population: 0, settlements: 0, averageWellbeing: 0, employment: 0,
    era: 'survival', eraLabel: 'Survival', unlocked: ['survival'], census: [], professions: {}, chronicle: [], discoveries: [],
  };
  update(day: number, citizens: CitizenSnapshot[], settlements: SettlementSnapshot[]): CivilizationSnapshot {
    if (day === this.lastDay) return this.snapshot();
    this.lastDay = day;
    this.measure(day, citizens, settlements);
    return this.snapshot();
  }
  private measure(day: number, people: CitizenSnapshot[], sites: SettlementSnapshot[]): void {
    const professions: Record<string, number> = {};
    for (const p of people) { const role = (p.profession || 'unassigned').toLowerCase(); professions[role] = (professions[role] || 0) + 1; }
    const averageNeed = (key: keyof CitizenSnapshot['needs']) => people.length ? people.reduce((sum, p) => sum + clamp(p.needs?.[key] ?? 0), 0) / people.length : 0;
    const averageWellbeing = people.length ? (averageNeed('hunger') + averageNeed('thirst') + averageNeed('energy') + averageNeed('warmth') + averageNeed('health')) / 5 : 0;
    const active = people.filter(p => !['idle', 'rest', 'eat', 'drink', 'sleep'].includes(p.state)).length;
    const census: SettlementCensus[] = sites.map((site, index) => {
      const members = people.filter(p => p.site === index);
      const foodWorkers = members.filter(p => FOOD.has((p.profession || '').toLowerCase())).length;
      const craftWorkers = members.filter(p => CRAFT.has((p.profession || '').toLowerCase())).length;
      const knowledgeWorkers = members.filter(p => KNOWLEDGE.has((p.profession || '').toLowerCase())).length;
      const wellbeing = members.length ? members.reduce((sum, p) => sum + Object.values(p.needs).reduce((a, b) => a + clamp(b), 0) / 5, 0) / members.length : 0;
      const stage: SettlementCensus['stage'] = members.length >= 30 ? 'city' : members.length >= 18 ? 'town' : members.length >= 8 ? 'village' : members.length >= 3 ? 'hamlet' : 'camp';
      return { site: index, name: site.name || `Unnamed settlement ${index + 1}`, population: members.length,
        workers: members.filter(p => !['idle', 'rest', 'eat', 'drink', 'sleep'].includes(p.state)).length,
        averageWellbeing: Math.round(wellbeing), foodWorkers, craftWorkers, knowledgeWorkers, stage };
    });
    const evidence = new Set<string>();
    if (sites.length) evidence.add('settlement');
    if (people.some(p => FOOD.has((p.profession || '').toLowerCase()) || /farm|sow|harvest|mill|bake/i.test(p.state))) evidence.add('farmer');
    if (people.some(p => CRAFT.has((p.profession || '').toLowerCase()) || /makeTool|smelt|buildFurnace/i.test(p.state))) evidence.add('craft');
    if (people.some(p => /miner/i.test(p.profession) || p.state === 'mine')) evidence.add('miner');
    if (people.some(p => /smith/i.test(p.profession) || p.state === 'smelt' || p.state === 'makeTool')) evidence.add('smith');
    if (people.some(p => (p.knowledge?.length ?? 0) > 0 || Object.values(p.skills || {}).some(v => v >= 1))) evidence.add('knowledge');
    if (people.some(p => /trade|merchant|caravan/i.test(p.profession))) evidence.add('trade');
    if (people.some(p => /engineer/i.test(p.profession))) evidence.add('engineer');
    if (people.some(p => /industry|factory/i.test(p.profession))) evidence.add('industry');
    if (people.some(p => /explor/i.test(p.profession) || p.state === 'wander')) evidence.add('exploration');
    for (const era of ERAS) {
      if (!this.unlocked.includes(era.id) && people.length >= era.population && era.evidence.every(e => evidence.has(e))) {
        this.unlocked.push(era.id); this.discoveries.push(era.label);
        this.record(day, 'milestone', `Era reached: ${era.label}`, era.description);
      }
    }
    if (this.lastPopulation >= 0 && people.length !== this.lastPopulation) {
      const grew = people.length > this.lastPopulation;
      this.record(day, grew ? 'population' : 'crisis', grew ? 'Population grows' : 'Population declines',
        `The population changed from ${this.lastPopulation} to ${people.length} people.`);
    }
    if (this.lastSettlementCount >= 0 && sites.length > this.lastSettlementCount)
      this.record(day, 'settlement', 'A settlement is established', `The world now has ${sites.length} settlements.`);
    this.lastPopulation = people.length; this.lastSettlementCount = sites.length;
    const era = this.unlocked[this.unlocked.length - 1] || 'survival';
    const def = ERAS.find(e => e.id === era)!;
    this.current = { day, year: Math.floor((day - 1) / 120) + 1, population: people.length, settlements: census.length,
      averageWellbeing: Math.round(averageWellbeing), employment: people.length ? Math.round(active / people.length * 100) : 0,
      era, eraLabel: def.label, unlocked: [...this.unlocked], census, professions,
      chronicle: this.chronicle.slice(-100), discoveries: [...this.discoveries] };
  }
  private record(day: number, kind: ChronicleEntry['kind'], title: string, detail: string): void {
    this.chronicle.push({ day, year: Math.floor((day - 1) / 120) + 1, kind, title, detail });
    if (this.chronicle.length > 500) this.chronicle.shift();
  }
  recordEvent(day: number, kind: ChronicleEntry['kind'], title: string, detail: string): void {
    if (title.trim() && detail.trim()) this.record(day, kind, title, detail);
  }
  snapshot(): CivilizationSnapshot {
    return { ...this.current, unlocked: [...this.current.unlocked], census: this.current.census.map(s => ({ ...s })),
      professions: { ...this.current.professions }, chronicle: this.chronicle.slice(-100).map(e => ({ ...e })),
      discoveries: [...this.current.discoveries] };
  }
  eraDefinitions(): EraDefinition[] { return ERAS.map(e => ({ ...e, evidence: [...e.evidence] })); }
}
