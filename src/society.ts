// society.ts — family lineages, settlement leadership and emergent kingdoms.
// This is an additive layer: People owns the actual citizens and their needs.
import type { Race } from './people';

export interface SocietyCitizen {
  id:number; name:string; site:number; x:number; y:number; ageDays:number; sex:'female'|'male';
  motherId:number|null; fatherId:number|null; state:string; race:Race; surname?:string;
  needs:{hunger:number;thirst:number;energy:number;warmth:number;health:number};
  traits:{ambition:number;cooperation:number;sociability:number;intelligence:number;memory:number};
  knowledge?:Array<{id:string;level:number}>;
  tool?:string;
  weapon?:string;
  armor?:string;
  rations?:number;
  skills?:Array<{id:string;level:number}>;
}
export interface SocietySettlement { x:number;y:number;name:string|null;population:number }
export interface FamilyMember {
  id:number;name:string;role:'founder'|'partner'|'child';birthDay:number;
  motherId:number|null;fatherId:number|null;alive:boolean;deathDay:number|null;
}
export interface FamilyRecord {
  id:number;name:string;surname:string;site:number;formedDay:number;parents:number[];
  members:FamilyMember[];children:number;lastBirthDay:number;
}
export interface KingdomRelation { kingdomId:number;score:number;status:'neutral'|'friendly'|'allied'|'rival'|'war' }
export interface MilitaryCompany {id:number;name:string;captainId:number;memberIds:number[];training:number;morale:number;weaponed:number;armoured:number;rations:number;supply:number;x:number;y:number;target:{x:number;y:number}|null;status:'idle'|'marching'|'garrison'}
export interface KingdomRecord {
  id:number;name:string;foundedDay:number;capitalSite:number;leaderId:number;leaderName:string;
  sites:number[];population:number;families:number;territoryRadius:number;stability:number;
  government:'clan council'|'chiefdom'|'kingdom'|'empire';relations:KingdomRelation[];
  culture:string;army:number;armyStrength:number;levyIds:number[];territorySites:number[];succession:number[];
  warsWon:number;warsLost:number;
  companies:MilitaryCompany[];training:number;readiness:number;weaponed:number;armoured:number;rations:number;supply:number;
}
export interface SocietyEvent {day:number;kind:'family'|'birth'|'death'|'kingdom'|'diplomacy'|'succession'|'military'|'expansion'|'market'|'faith'|'law'|'plague'|'raid'|'burial'|'justice'|'conquest'|'rebellion'|'landing'|'challenge'|'empire'|'goal'|'voyage'|'journey'|'divergence'|'bridge'|'rift'|'impact';title:string;detail:string}
export interface SocietySnapshot {
  day:number;families:FamilyRecord[];kingdoms:KingdomRecord[];events:SocietyEvent[];
  population:number;births:number;deaths:number;
  courtships:Courtship[];pregnancies:Pregnancy[];relationships:RelationshipRecord[];
}
export interface RelationshipRecord {
  a:number;b:number;status:'courting'|'married'|'separated'|'widowed';
  affection:number;trust:number;compatibility:number;sinceDay:number;lastUpdatedDay:number;
}
export interface Partnership { familyId:number;formedDay:number;lastBirthDay:number }
/** Courtship (Breeding): a compatible pair spends time
 * together for COURTSHIP_DAYS before a family forms —
 * pairing is a process, not an instant match. */
export interface Courtship { a:number;b:number;startedDay:number;site:number }
/** Pregnancy (Breeding): conceived on one day, born on
 * the due day — the child does not appear the same day
 * the parents decide to have one. */
export interface Pregnancy { familyId:number;motherId:number;fatherId:number;conceivedDay:number;dueDay:number }
/** Days a pair courts before forming a family. */
export const COURTSHIP_DAYS = 30;
/** Days a pregnancy lasts (~9 months; a year is 120 days). */
export const PREGNANCY_DAYS = 90;
/** Write-back from Society to the live People sim: Society
 * decides courtships and pregnancies, People renders and
 * moves the people involved. main.ts wires these to
 * People.setCourtship / setPregnancy / clear*. */
export interface SocietyNotify {
  courtshipStart?(a:number,b:number,day:number):void;
  courtshipEnd?(a:number,b:number):void;
  pregnancyStart?(motherId:number,dueDay:number,conceivedDay:number):void;
  pregnancyEnd?(motherId:number):void;
}
/** A saved society (Valdrin V2): written to localStorage by
 * main.ts, keyed by seed, and restored when the seed matches. */
export interface SocietySave {
  version:1;seed:number;day:number;nextFamily:number;
  families:FamilyRecord[];partnered:number[];partnerships:Array<[string,Partnership]>;
  kingdoms:KingdomRecord[];relations:Array<[string,number]>;events:SocietyEvent[];
  births:number;deaths:number;recordedDeaths:number[];lastDay:number;
  courtships:Courtship[];pregnancies:Pregnancy[];relationships?:RelationshipRecord[];
  /** Conquest/rebellion overrides (Valdrin V3). */
  siteRealm?:Array<[number,number|null]>;
  /** Settlement divergence (Specieon): site -> its own
   * dialect name once it has drifted apart, and the last
   * contact day for every pair of settlements. */
  dialects?:Array<[number,string]>;
  contacts?:Array<[string,number]>;
}
const clamp=(v:number,min=0,max=100)=>Math.max(min,Math.min(max,v));
const aliveCitizenById=(citizens:SocietyCitizen[],id:number):SocietyCitizen|undefined=>citizens.find(p=>p.id===id);
const kingdomMoraleBonus=(members:SocietyCitizen[]):number=>members.length?members.reduce((n,p)=>n+p.traits.cooperation*0.18+p.traits.sociability*0.08,0)/members.length:0;
const hash=(a:number,b:number,c:number):number=>{
  let x=(a*0x9e3779b1)^(b*0x85ebca6b)^(c*0xc2b2ae35);
  x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);
  return ((x^(x>>>16))>>>0)/4294967296;
};
export class Society {
  private lastDay=-1;
  private nextFamily=1;
  private families=new Map<number,FamilyRecord>();
  private familyByPerson=new Map<number,number>();
  private partnered=new Set<number>();
  private partnerships=new Map<string,Partnership>();
  private courtships=new Map<string,Courtship>();
  private courting=new Set<number>();
  private pregnancies=new Map<number,Pregnancy>();
  private relationships=new Map<string,RelationshipRecord>();
  private kingdoms=new Map<number,KingdomRecord>();
  private relations=new Map<string,number>();
  /** Conquest/rebellion overrides (Valdrin V3): site ->
   * the realm it now answers to (null = independent).
   * Re-applied after every realm update; saved. */
  private siteRealm=new Map<number,number|null>();
  /** Settlement divergence (Specieon): last contact day
   * for every pair of settlements (a journey arrival
   * counts as contact — see noteContact), the sites seen
   * so far, each site's own dialect once it has drifted
   * apart, and what each site knows (rebuilt every day
   * from its citizens' knowledge). */
  private contacts=new Map<string,number>();
  private knownSites=new Set<number>();
  private dialects=new Map<number,string>();
  private siteKnowledge=new Map<number,Set<string>>();
  private events:SocietyEvent[]=[];
  private births=0;
  private deaths=0;
  private recordedDeaths=new Set<number>();
  private trainingXP=new Map<number,number>();
  private companyOrders=new Map<number,{x:number;y:number}>();
  constructor(private seed:number){}
  private event(day:number,kind:SocietyEvent['kind'],title:string,detail:string):void {
    this.events.push({day,kind,title,detail});if(this.events.length>300)this.events.shift();
  }
  /** Record a kingdom-layer event (Valdrin V3): the
   * kingdom systems (markets, faith, plague, raids,
   * justice, conquest) chronicle through here, so the
   * merged chronicle shows them. */
  recordKingdomEvent(day:number,kind:SocietyEvent['kind'],title:string,detail:string):void {
    this.event(day,kind,title,detail);
  }
  /** Days of isolation before a settlement is fully
   * diverged from another (a year of no contact). */
  static DIVERGENCE_DAYS = 360;
  /** Divergence at which a cut-off settlement names its
   * own dialect (half a year with no contact at all). */
  static DIALECT_THRESHOLD = 0.5;
  /** Record contact between two settlements (a traveller
   * arrived — main.ts drains People.journeyArrivals into
   * here). Contact resets the pair's isolation clock. */
  noteContact(a:number,b:number,day:number):void {
    if(a===b)return;
    this.contacts.set(this.pairKey(a,b),day);
  }
  /** How far two settlements have drifted apart: 0 just
   * after contact, 1 after DIVERGENCE_DAYS with none. A
   * pair that never met counts from the founding (day 1)
   * — the first settlers were one people. */
  divergence(a:number,b:number,day:number):number {
    if(a===b)return 0;
    const last=this.contacts.get(this.pairKey(a,b))??1;
    return Math.min(1,Math.max(0,day-last)/Society.DIVERGENCE_DAYS);
  }
  /** How far one settlement has drifted from everyone: the
   * smallest pairwise divergence. A site in daily contact
   * with any neighbour has not diverged at all, however
   * far the other settlements are. */
  siteDivergence(site:number,day:number):number {
    let min=1;
    let any=false;
    for(const other of this.knownSites){
      if(other===site)continue;
      any=true;
      min=Math.min(min,this.divergence(site,other,day));
    }
    return any?min:0;
  }
  /** How different two settlements' knowledge is (Jaccard
   * distance over what their people know): 0 when they
   * know the same things, 1 when they share nothing.
   * Isolation stops the teaching that keeps knowledge
   * alike, so this is the measurement of the divergence. */
  knowledgeDivergence(a:number,b:number):number {
    const ka=this.siteKnowledge.get(a)??new Set<string>();
    const kb=this.siteKnowledge.get(b)??new Set<string>();
    if(ka.size===0&&kb.size===0)return 0;
    let shared=0;
    for(const k of ka)if(kb.has(k))shared++;
    return 1-shared/(ka.size+kb.size-shared);
  }
  /** The dialects named so far: site -> dialect name.
   * A site with no entry speaks the common tongue. */
  dialectsMap():Map<number,string> {
    return new Map(this.dialects);
  }
  /** The dialect of one settlement, if it has drifted
   * into its own. */
  dialectOf(site:number):string|null {
    return this.dialects.get(site)??null;
  }
  /** A settlement's dialect name, deterministic per seed
   * and site: the settlement's own name with a speech
   * suffix, so the same cut-off settlement always grows
   * the same dialect. */
  private dialectNameFor(site:number,settlements:SocietySettlement[]):string {
    const base=settlements[site]?.name??`Settlement ${site+1}`;
    const suffixes=['tongue','speech','cant','drawl','brogue','lilt','patter','talk'];
    const suffix=suffixes[Math.floor(hash(this.seed,site,0x1a1ec7)*suffixes.length)%suffixes.length];
    return `${base} ${suffix}`;
  }
  /** Divergence, once a day: register new settlements
   * (a new site starts in contact with everyone — its
   * founders just walked there), rebuild what each site
   * knows, and name a dialect for any settlement cut off
   * from every other for half a year. A dialect, once
   * named, stays — a language split does not un-split
   * the day a traveller arrives. */
  private updateDivergence(day:number,settlements:SocietySettlement[],citizens:SocietyCitizen[]):void {
    for(let i=0;i<settlements.length;i++){
      if(this.knownSites.has(i))continue;
      this.knownSites.add(i);
      for(const other of this.knownSites){
        if(other===i)continue;
        this.contacts.set(this.pairKey(i,other),day);
      }
    }
    this.siteKnowledge=new Map();
    for(const p of citizens){
      if(!p.knowledge)continue;
      let set=this.siteKnowledge.get(p.site);
      if(!set){set=new Set();this.siteKnowledge.set(p.site,set);}
      for(const k of p.knowledge)if(k.level>=1)set.add(k.id);
    }
    for(const site of this.knownSites){
      if(this.dialects.has(site))continue;
      if(!citizens.some(p=>p.site===site))continue;
      if(this.siteDivergence(site,day)<Society.DIALECT_THRESHOLD)continue;
      const name=this.dialectNameFor(site,settlements);
      this.dialects.set(site,name);
      const siteName=settlements[site]?.name??`Settlement ${site+1}`;
      this.event(day,'divergence',`${siteName} now speaks its own ${name}`,
        `Cut off from every other settlement for half a year, the people of ${siteName} no longer sound like their neighbours — their words have drifted into ${name}.`);
    }
  }
  /** Conquest / rebellion (Valdrin V3): move a settlement
   * from one realm to another (toId null = it breaks away
   * and stands independent). The realm map is recomputed
   * from proximity every day, so the move is kept as a
   * persistent override and re-applied at the end of every
   * updateKingdoms — otherwise the next day's grouping
   * would silently hand the site back. */
  transferSite(site:number,fromId:number|null,toId:number|null):boolean {
    const to=toId===null?null:this.kingdoms.get(toId);
    if(toId!==null&&!to)return false;
    for(const k of this.kingdoms.values()){
      k.sites=k.sites.filter(s=>s!==site);
      k.territorySites=k.territorySites.filter(s=>s!==site);
    }
    if(to){
      if(!to.sites.includes(site))to.sites.push(site);
      if(!to.territorySites.includes(site))to.territorySites.push(site);
    }
    this.siteRealm.set(site,toId);
    // The chronicle entry is written by the caller (the
    // kingdom layer, which knows the day and the story) —
    // this only moves the site.
    return true;
  }
  /** Re-apply conquest/rebellion overrides at the end of
   * every realm update: the proximity grouping above
   * would otherwise hand a conquered site straight back
   * to its old realm the next day. */
  private applySiteOverrides():void {
    for(const [site,toId] of this.siteRealm){
      for(const k of this.kingdoms.values()){
        k.sites=k.sites.filter(s=>s!==site);
        k.territorySites=k.territorySites.filter(s=>s!==site);
      }
      const to=toId===null?null:this.kingdoms.get(toId);
      if(to){
        if(!to.sites.includes(site))to.sites.push(site);
        if(!to.territorySites.includes(site))to.territorySites.push(site);
      }
    }
  }
  private pairKey(a:number,b:number):string{return a<b?`${a}:${b}`:`${b}:${a}`;}
  update(day:number,citizens:SocietyCitizen[],settlements:SocietySettlement[],
    birthChild:(motherId:number,fatherId:number,day:number)=>SocietyCitizen|null,
    damageCitizen?:(id:number,damage:number)=>'fallen'|'wounded'|null,
    notify?:SocietyNotify,unrest?:Map<number,number>):SocietySnapshot {
    if(day===this.lastDay)return this.snapshot();
    const elapsed=this.lastDay<0?1:Math.max(1,day-this.lastDay);this.lastDay=day;
    const alive=new Map(citizens.map(p=>[p.id,p]));
    // Reconcile existing family members and chronicle deaths.
    for(const family of this.families.values()) for(const member of family.members) {
      if(member.alive&&!alive.has(member.id)){member.alive=false;member.deathDay=day;if(!this.recordedDeaths.has(member.id)){this.recordedDeaths.add(member.id);this.deaths++;this.event(day,'death',`${member.name} died`,` ${member.name} of the ${family.name} died. Their family remembers them.`);}}
    }
    for(const [key,pair] of this.partnerships){
      const [a,b]=key.split(':').map(Number);
      if(!alive.has(a)||!alive.has(b)){const rel=this.relationships.get(key);if(rel)rel.status='widowed';if(alive.has(a))this.partnered.delete(a);if(alive.has(b))this.partnered.delete(b);this.partnerships.delete(key);}
    }
    for(const rel of this.relationships.values()) {
      if(rel.status==='separated'||rel.status==='widowed')continue;
      const a=alive.get(rel.a),b=alive.get(rel.b);if(!a||!b){rel.status='widowed';continue;}
      const wellbeing=(a.needs.health+b.needs.health+a.needs.hunger+b.needs.hunger+a.needs.energy+b.needs.energy)/6;
      const bond=(a.traits.cooperation+b.traits.cooperation+a.traits.sociability+b.traits.sociability)/4;
      const change=(wellbeing-50)*0.006+(bond-50)*0.004;
      rel.affection=clamp(rel.affection+change,0,100);rel.trust=clamp(rel.trust+change*0.8+(wellbeing>60?0.03:-0.03),0,100);rel.lastUpdatedDay=day;
    }
    // Register children with their parents' existing household.
    for(const p of citizens) if(p.motherId!==null&&p.fatherId!==null&&!this.familyByPerson.has(p.id)) {
      const familyId=this.familyByPerson.get(p.motherId)??this.familyByPerson.get(p.fatherId);
      if(familyId!==undefined){const f=this.families.get(familyId)!;f.members.push({id:p.id,name:p.name,role:'child',birthDay:day,motherId:p.motherId,fatherId:p.fatherId,alive:true,deathDay:null});f.children++;this.familyByPerson.set(p.id,familyId);}
    }
    const adults=citizens.filter(p=>p.ageDays>=18*120&&p.ageDays<55*120);
    // Courtships progress (Breeding): a pair that has
    // courted long enough forms a family; a pair split by
    // death or distance parts ways instead.
    for(const [key,court] of [...this.courtships]) {
      const a=alive.get(court.a),b=alive.get(court.b);
      if(!a||!b||a.site!==b.site){this.endCourtship(key,notify);continue;}
      if(day-court.startedDay>=COURTSHIP_DAYS){
        this.endCourtship(key,notify);
        this.formFamily(day,a,b,court.startedDay);
      }
    }
    // Pair compatible, unrelated adults in the same
    // settlement — into courtship first, not straight into
    // a family. Pairing is a process: the pair spends
    // time together (People walks them to each other)
    // before the household forms.
    for(const a of adults.sort((x,y)=>x.id-y.id)) {
      if(this.partnered.has(a.id)||this.courting.has(a.id))continue;
      const candidates=adults.filter(b=>b.id!==a.id&&!this.partnered.has(b.id)&&!this.courting.has(b.id)&&b.site===a.site&&b.sex!==a.sex
        &&Math.abs(b.ageDays-a.ageDays)<=18*120&&!this.related(a,b));
      if(!candidates.length){if(!this.familyByPerson.has(a.id))this.createFamily(day,a,null);continue;}
      candidates.sort((x,y)=>this.compatibility(a,y)-this.compatibility(a,x)||x.id-y.id);
      const b=candidates[0];
      this.startCourtship(day,a,b,notify);
    }
    // Pregnancies come due (Breeding): the child is born
    // now, PREGNANCY_DAYS after conception — recorded in
    // the chronicle, with both parents linked in the life
    // record (birthChild does the linking).
    for(const [motherId,preg] of [...this.pregnancies]) {
      const f=this.families.get(preg.familyId);
      const mother=alive.get(motherId),father=alive.get(preg.fatherId);
      if(!f||!mother||!father){this.endPregnancy(motherId,notify);continue;}
      if(day<preg.dueDay)continue;
      if(citizens.length>=120)continue;
      const child=birthChild(mother.id,father.id,day);
      this.endPregnancy(motherId,notify);
      if(!child)continue;
      const pair=this.partnerships.get(this.pairKey(mother.id,father.id));
      if(pair)pair.lastBirthDay=day;
      f.lastBirthDay=day;
      f.members.push({id:child.id,name:child.name,role:'child',birthDay:day,motherId:mother.id,fatherId:father.id,alive:true,deathDay:null});
      f.children++;this.familyByPerson.set(child.id,f.id);this.births++;
      this.event(day,'birth',`${child.name} is born`,`${child.name} is born to ${mother.name} and ${father.name} of the ${f.name}, after ${PREGNANCY_DAYS} days.`);
    }
    // A family grows only when both parents are healthy and the settlement can support it.
    // A successful roll starts a pregnancy (Breeding) — the
    // birth comes PREGNANCY_DAYS later, not the same day.
    const currentPop=citizens.length;
    if(currentPop<120) for(const [key,pair] of this.partnerships) {
      if(citizens.length>=120)break;
      const f=this.families.get(pair.familyId);if(!f||f.children>=4)continue;
      const parents=f.parents.map(id=>alive.get(id)).filter((p):p is SocietyCitizen=>!!p);
      if(parents.length!==2)continue;
      const mother=parents.find(p=>p.sex==='female'),father=parents.find(p=>p.sex==='male');
      if(!mother||!father||mother.ageDays>=42*120||mother.ageDays<18*120)continue;
      if(this.pregnancies.has(mother.id))continue;
      const sitePop=citizens.filter(p=>p.site===mother.site).length;
      if(sitePop>=32||parents.some(p=>p.needs.health<55||p.needs.hunger<35||p.needs.thirst<35))continue;
      if(day-pair.formedDay<90||day-pair.lastBirthDay<120)continue;
      const chance=0.012*elapsed;
      if(hash(this.seed,pair.familyId,day)<chance) {
        const dueDay=day+PREGNANCY_DAYS;
        this.pregnancies.set(mother.id,{familyId:f.id,motherId:mother.id,fatherId:father.id,conceivedDay:day,dueDay});
        notify?.pregnancyStart?.(mother.id,dueDay,day);
      }
    }
    for(const family of this.families.values()) {
      const siteCounts=new Map<number,number>();
      for(const member of family.members)if(member.alive){const person=alive.get(member.id);if(person)siteCounts.set(person.site,(siteCounts.get(person.site)||0)+1);}
      const currentSite=[...siteCounts.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0];
      if(currentSite)family.site=currentSite[0];
    }
    this.updateKingdoms(day,citizens,settlements,elapsed,damageCitizen,unrest);
    this.updateDivergence(day,settlements,citizens);
    return this.snapshot();
  }
  private startCourtship(day:number,a:SocietyCitizen,b:SocietyCitizen,notify?:SocietyNotify):void {
    const key=this.pairKey(a.id,b.id);
    if(this.courtships.has(key))return;
    this.courtships.set(key,{a:a.id,b:b.id,startedDay:day,site:a.site});
    this.relationships.set(key,{a:a.id,b:b.id,status:'courting',affection:25,trust:25,compatibility:clamp(this.compatibility(a,b),0,100),sinceDay:day,lastUpdatedDay:day});
    this.courting.add(a.id);this.courting.add(b.id);
    notify?.courtshipStart?.(a.id,b.id,day);
  }
  private endCourtship(key:string,notify?:SocietyNotify):void {
    const court=this.courtships.get(key);if(!court)return;
    this.courtships.delete(key);
    const rel=this.relationships.get(key);if(rel&&rel.status==='courting')rel.status='separated';
    this.courting.delete(court.a);this.courting.delete(court.b);
    notify?.courtshipEnd?.(court.a,court.b);
  }
  private endPregnancy(motherId:number,notify?:SocietyNotify):void {
    if(!this.pregnancies.has(motherId))return;
    this.pregnancies.delete(motherId);
    notify?.pregnancyEnd?.(motherId);
  }
  /** A courtship matures into a household: the pair becomes
   * partnered, and the family record opens. */
  private formFamily(day:number,a:SocietyCitizen,b:SocietyCitizen,courtedSince:number|null):FamilyRecord {
    const family=this.createFamily(day,a,b);
    this.partnered.add(a.id);this.partnered.add(b.id);
    this.partnerships.set(this.pairKey(a.id,b.id),{familyId:family.id,formedDay:day,lastBirthDay:day});
    const rel=this.relationships.get(this.pairKey(a.id,b.id));if(rel){rel.status='married';rel.affection=Math.max(65,rel.affection);rel.trust=Math.max(65,rel.trust);rel.lastUpdatedDay=day;}
    this.event(day,'family',`${a.name} and ${b.name} form a family`,
      courtedSince!==null
        ? `${a.name} and ${b.name} courted for ${day-courtedSince} days before forming a household, the ${family.name}, in settlement ${a.site+1}.`
        : `A new household, the ${family.name}, forms in settlement ${a.site+1}.`);
    return family;
  }
  /** Probe only: start a courtship between two adults now,
   * bypassing the compatibility search but not the 30-day
   * courtship itself. Returns false when the pair cannot
   * court (already partnered/courting, related, different
   * sites, not adults). */
  forceCourtship(aId:number,bId:number,day:number,citizens:SocietyCitizen[],notify?:SocietyNotify):boolean {
    const a=citizens.find(p=>p.id===aId),b=citizens.find(p=>p.id===bId);
    if(!a||!b||a.site!==b.site||a.sex===b.sex||this.partnered.has(a.id)||this.partnered.has(b.id)
      ||this.courting.has(a.id)||this.courting.has(b.id)||this.related(a,b))return false;
    if(a.ageDays<18*120||a.ageDays>=55*120||b.ageDays<18*120||b.ageDays>=55*120)return false;
    this.startCourtship(day,a,b,notify);
    return true;
  }
  /** Probe only: start a pregnancy for a partnered mother
   * now, bypassing the birth roll but not the 90-day
   * pregnancy. Returns the due day, or null when the
   * mother cannot conceive (no family, already pregnant,
   * too old/young, family full). */
  forcePregnancy(motherId:number,fatherId:number,day:number,citizens:SocietyCitizen[],notify?:SocietyNotify):{dueDay:number}|null {
    const mother=citizens.find(p=>p.id===motherId),father=citizens.find(p=>p.id===fatherId);
    if(!mother||!father||mother.sex!=='female'||father.sex!=='male'||mother.site!==father.site)return null;
    if(mother.ageDays<18*120||mother.ageDays>=42*120)return null;
    if(this.pregnancies.has(mother.id))return null;
    const familyId=this.familyByPerson.get(mother.id);
    if(familyId===undefined)return null;
    const f=this.families.get(familyId);
    if(!f||f.children>=4)return null;
    const dueDay=day+PREGNANCY_DAYS;
    this.pregnancies.set(mother.id,{familyId:f.id,motherId,fatherId,conceivedDay:day,dueDay});
    notify?.pregnancyStart?.(mother.id,dueDay,day);
    return {dueDay};
  }
  private related(a:SocietyCitizen,b:SocietyCitizen):boolean {
    return a.motherId===b.id||a.fatherId===b.id||b.motherId===a.id||b.fatherId===a.id
      ||(a.motherId!==null&&(a.motherId===b.motherId||a.motherId===b.fatherId))
      ||(a.fatherId!==null&&(a.fatherId===b.motherId||a.fatherId===b.fatherId));
  }
  private compatibility(a:SocietyCitizen,b:SocietyCitizen):number {
    return (100-Math.abs(a.traits.cooperation-b.traits.cooperation))*0.25
      +(a.traits.sociability+b.traits.sociability)*0.2
      +(a.traits.ambition+b.traits.ambition)*0.1
      // Cross-race prejudice (Valdrin V2): a small penalty
      // on pairing across races.
      +(a.race===b.race?0:-6)
      +hash(this.seed,a.id,b.id);
  }
  private createFamily(day:number,a:SocietyCitizen,b:SocietyCitizen|null):FamilyRecord {
    const id=this.nextFamily++,parents=b?[a.id,b.id]:[a.id];
    // Surname (Valdrin V2): the family's surname is the
    // father's — children inherit it from him, and the
    // family record carries it. A lone founder's family
    // takes their own surname.
    const father = b ? (a.sex === 'male' ? a : b) : a;
    const surname = father.surname ?? father.name;
    const family:FamilyRecord={id,name:`${a.name} family`,surname,site:a.site,formedDay:day,parents,
      members:[{id:a.id,name:a.name,role:'founder',birthDay:Math.max(1,day-a.ageDays),motherId:a.motherId,fatherId:a.fatherId,alive:true,deathDay:null}],
      children:0,lastBirthDay:day};
    this.familyByPerson.set(a.id,id);
    if(b){family.members.push({id:b.id,name:b.name,role:'partner',birthDay:Math.max(1,day-b.ageDays),motherId:b.motherId,fatherId:b.fatherId,alive:true,deathDay:null});this.familyByPerson.set(b.id,id);}
    this.families.set(id,family);return family;
  }
  private updateKingdoms(day:number,citizens:SocietyCitizen[],settlements:SocietySettlement[],elapsed:number,damageCitizen?:(id:number,damage:number)=>'fallen'|'wounded'|null,unrest?:Map<number,number>):void {
    const counts=new Map<number,number>();
    for(const p of citizens)counts.set(p.site,(counts.get(p.site)||0)+1);
    const occupied=settlements.map((s,i)=>({site:i,x:s.x,y:s.y,name:s.name||`Settlement ${i+1}`,population:counts.get(i)||0}))
      .filter(s=>s.population>0).sort((a,b)=>a.site-b.site);
    // A growing realm projects influence farther from its existing settlements.
    // Small outposts can join a nearby established realm; distant populations
    // remain independent and can found their own political identity.
    const groups:Array<typeof occupied>=[];
    for(const site of occupied){
      let group=groups.find(g=>{
        const pop=g.reduce((n,s)=>n+s.population,0);
        const reach=pop>=18?220+Math.min(180,pop*1.5):220;
        return g.some(other=>Math.hypot(other.x-site.x,other.y-site.y)<=reach);
      });
      if(!group){group=[];groups.push(group);}
      group.push(site);
    }
    const used=new Set<number>();
    for(const group of groups){
      const pop=group.reduce((n,s)=>n+s.population,0);
      if(pop<18)continue;
      const siteIds=group.map(s=>s.site).sort((a,b)=>a-b),id=siteIds[0]+1;
      used.add(id);
      let kingdom=this.kingdoms.get(id);
      const capital=[...group].sort((a,b)=>b.population-a.population||a.site-b.site)[0];
      const realmCitizens=citizens.filter(p=>siteIds.includes(p.site));
      const candidates=realmCitizens.filter(p=>p.ageDays>=18*120);
      candidates.sort((a,b)=>this.leadership(b)-this.leadership(a)||a.id-b.id);
      const adults=realmCitizens.filter(p=>p.ageDays>=16*120);
      const equipped=adults.filter(p=>p.tool&&p.tool!=='none');
      const maxLevy=Math.min(Math.floor(adults.length*0.35),Math.floor(equipped.length*0.75));
      const toolTiers:Record<string,number>={none:0,wood:1,stone:1,copper:2,bronze:3,iron:4};
      const toolTier=(tool:string|undefined):number=>toolTiers[tool||'none']??0;
      const levyIds=equipped.slice().sort((a,b)=>toolTier(b.tool)-toolTier(a.tool)||b.traits.cooperation-a.traits.cooperation||a.id-b.id).slice(0,maxLevy).map(p=>p.id);
      const army=levyIds.length;
      const avgTier=levyIds.length?levyIds.reduce((n,id)=>n+toolTier(equipped.find(p=>p.id===id)?.tool),0)/levyIds.length:0;
      const levyPeople=levyIds.map(id=>realmCitizens.find(p=>p.id===id)!).filter(Boolean);
      // Training is persistent per actual citizen. Healthy people can
      // practise while resting or idle; urgent needs and exhaustion pause it.
      for(const p of levyPeople){
        const healthy=p.needs.health>=55&&p.needs.hunger>=30&&p.needs.thirst>=30&&p.needs.energy>=35;
        if(healthy&&(p.state==='idle'||p.state==='rest'||p.state==='warm')){
          this.trainingXP.set(p.id,Math.min(100,(this.trainingXP.get(p.id)||0)+elapsed*(0.65+p.traits.cooperation/200)));
        }
      }
      const avgTraining=levyPeople.length?levyPeople.reduce((n,p)=>n+(this.trainingXP.get(p.id)||0),0)/levyPeople.length:0;
      const weaponTier:Record<string,number>={'stone-spear':1,'copper-spear':2,'bronze-spear':3,'iron-spear':4};
      const armorTier:Record<string,number>={'bronze-mail':3,'iron-mail':4};
      const weaponed=levyPeople.filter(p=>p.weapon&&p.weapon!=='none').length;
      const armoured=levyPeople.filter(p=>p.armor&&p.armor!=='none').length;
      const avgWeapon=levyPeople.length?levyPeople.reduce((n,p)=>n+(weaponTier[p.weapon||'']||0),0)/levyPeople.length:0;
      const avgArmor=levyPeople.length?levyPeople.reduce((n,p)=>n+(armorTier[p.armor||'']||0),0)/levyPeople.length:0;
      const companies:MilitaryCompany[]=[];
      const orderedLevy=[...levyPeople].sort((a,b)=>(this.trainingXP.get(b.id)||0)-(this.trainingXP.get(a.id)||0)||a.id-b.id);
      for(let i=0;i<orderedLevy.length;i+=4){
        const members=orderedLevy.slice(i,i+4);if(members.length<2)continue;
        const training=Math.round(members.reduce((n,p)=>n+(this.trainingXP.get(p.id)||0),0)/members.length);
        const rations=members.reduce((n,p)=>n+Math.max(0,p.rations??0),0);
        const supply=Math.round(clamp(members.reduce((n,p)=>n+clamp((p.rations??0)*50),0)/members.length));
        const morale=Math.round(clamp(45+kingdomMoraleBonus(members)+((this.kingdoms.get(id)?.stability??60)-60)*0.25+(supply-50)*0.12));
        const captain=[...members].sort((a,b)=>(this.trainingXP.get(b.id)||0)-(this.trainingXP.get(a.id)||0)||this.leadership(b)-this.leadership(a))[0];
        const companyId=id*100+i/4+1;
        const target=this.companyOrders.get(companyId)??null;
        const companyX=members.reduce((n,p)=>n+p.x,0)/members.length,companyY=members.reduce((n,p)=>n+p.y,0)/members.length;
        const arrived=!!target&&members.every(p=>Math.hypot(p.x-target.x,p.y-target.y)<=5);
        companies.push({id:companyId,name:`${i/4+1===1?'First':i/4+1===2?'Second':i/4+1===3?'Third':i/4+1+'th'} Company`,
          captainId:captain.id,memberIds:members.map(p=>p.id),training,morale,
          weaponed:members.filter(p=>p.weapon&&p.weapon!=='none').length,
          armoured:members.filter(p=>p.armor&&p.armor!=='none').length,rations,supply,
          x:Math.round(companyX*10)/10,y:Math.round(companyY*10)/10,target:target?{...target}:null,status:target?(arrived?'garrison':'marching'):'idle'});
      }
      const totalRations=levyPeople.reduce((n,p)=>n+Math.max(0,p.rations??0),0);
      const avgSupply=levyPeople.length?levyPeople.reduce((n,p)=>n+clamp((p.rations??0)*50),0)/levyPeople.length:0;
      const readiness=Math.round(clamp(avgTraining*0.45+(levyPeople.length?levyPeople.reduce((n,p)=>n+(p.needs.energy+p.needs.health)/2,0)/levyPeople.length*0.35:0)+avgSupply*0.2));
      const leaderCandidate=candidates[0];
      const culture=this.cultureOf(realmCitizens);
      const previousSites=kingdom?.sites.length??0;
      if(!kingdom){
        if(!leaderCandidate)continue;
        kingdom={id,name:`${capital.name} Realm`,foundedDay:day,capitalSite:capital.site,leaderId:leaderCandidate.id,leaderName:leaderCandidate.name,
          sites:siteIds,population:pop,families:0,territoryRadius:18+Math.sqrt(pop)*5,stability:65,
          government:this.governmentFor(pop,siteIds.length),relations:[],
          culture,army,armyStrength:army*(1+avgTier*0.08+avgTraining/100*0.2+avgWeapon*0.12+avgArmor*0.1+leaderCandidate.traits.ambition/900)*(0.75+avgSupply*0.0025),
          levyIds:[...levyIds],territorySites:[...siteIds],succession:[leaderCandidate.id],warsWon:0,warsLost:0,
          companies,training:Math.round(avgTraining),readiness,weaponed,armoured,rations:totalRations,supply:Math.round(avgSupply)};
        this.kingdoms.set(id,kingdom);
        this.event(day,'kingdom',`The ${kingdom.name} is founded`,`${leaderCandidate.name} becomes the first leader of a realm uniting ${siteIds.length} settlement(s).`);
        // A realm born a kingdom or an empire (Empty
        // Island arc): the founding already says so, but
        // the arc reads the government milestone itself.
        if(kingdom.government==='kingdom'){
          this.event(day,'kingdom',`${kingdom.name} becomes a kingdom`,`${leaderCandidate.name} now rules ${pop} people — the settlements answer to one crown.`);
        }
        if(kingdom.government==='empire'){
          this.event(day,'empire',`${kingdom.name} becomes an empire`,`${leaderCandidate.name} now rules ${pop} people across ${siteIds.length} settlements — the first empire of the island.`);
        }
        if(army>0)this.event(day,'military',`${kingdom.name} raises its first levy`,`${army} adult citizens with working tools are available for defence; this is a citizen levy, not a standing professional army.`);
      }else{
        const oldCulture=kingdom.culture,oldArmy=kingdom.army;
        kingdom.sites=siteIds;kingdom.population=pop;kingdom.capitalSite=capital.site;
        if(leaderCandidate&&!candidates.some(p=>p.id===kingdom!.leaderId)){
          const familyId=this.familyByPerson.get(kingdom.leaderId);
          const family=familyId===undefined?undefined:this.families.get(familyId);
          const relatives=family?candidates.filter(p=>family.members.some(m=>m.id===p.id&&m.alive)):[];
          const successor=[...(relatives.length?relatives:candidates)].sort((a,b)=>this.leadership(b)-this.leadership(a)||a.id-b.id)[0];
          if(successor){
            const formerLeader=kingdom.leaderName;
            kingdom.leaderId=successor.id;kingdom.leaderName=successor.name;
            kingdom.succession.push(successor.id);
            this.event(day,'succession',`${successor.name} succeeds to ${kingdom.name}`,
              relatives.length?`${successor.name} inherits leadership through the ruling family after ${formerLeader} leaves office or dies.`:`${successor.name} is selected by the realm after ${formerLeader} leaves office or dies.`);
          }
        }
        if(siteIds.length>previousSites){
          const added=siteIds.filter(s=>!kingdom!.territorySites.includes(s));
          kingdom.territorySites=[...new Set([...kingdom.territorySites,...siteIds])];
          if(added.length)this.event(day,'expansion',`${kingdom.name} expands its territory`,
            `${added.map(s=>settlements[s]?.name||`Settlement ${s+1}`).join(', ')} comes within the realm's growing sphere of influence.`);
        }
        if(oldCulture!==culture)this.event(day,'kingdom',`${kingdom.name} develops a new tradition`,`Its shared knowledge now centres on ${culture.toLowerCase()}.`);
        if(army>oldArmy&&army>0&&day%30===0)this.event(day,'military',`${kingdom.name} strengthens its levy`,`The available citizen levy grows to ${army} adults as more people gain working tools.`);
        kingdom.culture=culture;kingdom.army=army;kingdom.levyIds=[...levyIds];
        kingdom.companies=companies;kingdom.training=Math.round(avgTraining);kingdom.readiness=readiness;kingdom.weaponed=weaponed;kingdom.armoured=armoured;kingdom.rations=totalRations;kingdom.supply=Math.round(avgSupply);
        kingdom.armyStrength=army*(1+avgTier*0.08+avgTraining/100*0.2+avgWeapon*0.12+avgArmor*0.1+(leaderCandidate?.traits.ambition??50)/900)*(0.75+avgSupply*0.0025);
        kingdom.territoryRadius=18+Math.sqrt(pop)*5+Math.max(0,siteIds.length-1)*12;
        // The challenge (Empty Island): once a month, a
        // rival whose leadership clearly exceeds the
        // sitting leader's takes the throne — the first
        // challenge in the island's story came within a
        // generation of the first leader.
        if(day%30===0&&leaderCandidate&&leaderCandidate.id!==kingdom.leaderId){
          const current=realmCitizens.find(p=>p.id===kingdom!.leaderId);
          if(current&&this.leadership(leaderCandidate)>this.leadership(current)+10){
            const former=kingdom.leaderName;
            kingdom.leaderId=leaderCandidate.id;kingdom.leaderName=leaderCandidate.name;
            kingdom.succession.push(leaderCandidate.id);
            this.event(day,'challenge',`${leaderCandidate.name} challenges ${former} for ${kingdom.name}`,
              `${leaderCandidate.name} stands before the settlement and claims the leadership — and the people follow. ${former} steps aside.`);
          }
        }
        const newGov=this.governmentFor(pop,siteIds.length);
        if(newGov==='kingdom'&&kingdom.government!=='kingdom'&&kingdom.government!=='empire'){
          this.event(day,'kingdom',`${kingdom.name} becomes a kingdom`,
            `${kingdom.leaderName} now rules ${pop} people — the settlements answer to one crown.`);
        }
        if(newGov==='empire'&&kingdom.government!=='empire'){
          this.event(day,'empire',`${kingdom.name} becomes an empire`,
            `${kingdom.leaderName} now rules ${pop} people across ${siteIds.length} settlements — the first empire of the island.`);
        }
        kingdom.government=newGov;
      }
      kingdom.families=[...this.families.values()].filter(f=>siteIds.includes(f.site)&&f.members.some(m=>m.alive)).length;
      // Unrest (Valdrin V3) drags stability down: a realm
      // whose settlements simmer loses its grip.
      kingdom.stability=clamp(60+group.length*4+Math.min(20,kingdom.families)-Math.max(0,30-pop)*1.2-(unrest?.get(kingdom.id)??0)*0.3);
    }
    for(const [id,k] of this.kingdoms)if(!used.has(id)&&day-k.foundedDay>120){
      this.kingdoms.delete(id);this.event(day,'kingdom','A realm dissolves',`${k.name} falls below the population needed to remain united.`);
    }
    const realms=[...this.kingdoms.values()];
    for(const realm of realms)realm.relations=[];
    for(let i=0;i<realms.length;i++)for(let j=i+1;j<realms.length;j++){
      const a=realms[i],b=realms[j],key=this.pairKey(a.id,b.id);
      let score=this.relations.get(key);
      if(score===undefined){score=Math.round(hash(this.seed,a.id,b.id)*41)-20;this.relations.set(key,score);}
      if(day%30===0){
        const distance=Math.hypot(settlements[a.capitalSite].x-settlements[b.capitalSite].x,settlements[a.capitalSite].y-settlements[b.capitalSite].y);
        score=clamp(score+(distance<420?-2:1)+(a.culture!==b.culture?-1:0),-100,100);
        const status:KingdomRelation['status']=score<=-75?'war':score<=-40?'rival':score>=65?'allied':score>=30?'friendly':'neutral';
        if(status==='war'&&a.army>0&&b.army>0){
          const powerA=a.armyStrength*(0.8+hash(this.seed,day,a.id)*0.4);
          const powerB=b.armyStrength*(0.8+hash(this.seed,day,b.id)*0.4);
          if(powerA>=powerB){a.warsWon++;b.warsLost++;a.stability=clamp(a.stability+2);b.stability=clamp(b.stability-5);score=clamp(score+8,-100,100);}
          else{b.warsWon++;a.warsLost++;b.stability=clamp(b.stability+2);a.stability=clamp(a.stability-5);score=clamp(score+8,-100,100);}
          const winner=powerA>=powerB?a:b,loser=powerA>=powerB?b:a;
          const wounded:string[]=[],fallen:string[]=[];
          if(damageCitizen&&loser.levyIds.length){
            const count=Math.min(loser.levyIds.length,Math.max(1,Math.ceil(loser.levyIds.length*0.05)));
            const targets=[...loser.levyIds].sort((x,y)=>hash(this.seed,day,x)-hash(this.seed,day,y)).slice(0,count);
            for(const personId of targets){
              const person=aliveCitizenById(citizens,personId);if(!person)continue;
              const outcome=damageCitizen(personId,45+Math.floor(hash(this.seed,day,personId+71)*31));
              if(outcome==='fallen')fallen.push(person.name);else if(outcome==='wounded')wounded.push(person.name);
            }
          }
          if(damageCitizen&&winner.levyIds.length>8){
            const target=[...winner.levyIds].sort((x,y)=>hash(this.seed,day,x+19)-hash(this.seed,day,y+19))[0];
            const person=aliveCitizenById(citizens,target);
            if(person){const outcome=damageCitizen(target,15+Math.floor(hash(this.seed,day,target+97)*16));
              if(outcome==='fallen')fallen.push(person.name);else if(outcome==='wounded')wounded.push(person.name);}
          }
          this.event(day,'military',`A border battle between ${a.name} and ${b.name}`,
            `${winner.name} wins. ${wounded.length} citizen(s) wounded${wounded.length?': '+wounded.join(', '):''}; ${fallen.length} fallen${fallen.length?': '+fallen.join(', '):''}. Injuries affect the real People records; fallen citizens leave the world through the normal death system.`);
        }
        this.relations.set(key,score);
      }
      const status:KingdomRelation['status']=score<=-75?'war':score<=-40?'rival':score>=65?'allied':score>=30?'friendly':'neutral';
      a.relations.push({kingdomId:b.id,score,status});b.relations.push({kingdomId:a.id,score,status});
    }
    // Conquered and rebelled sites stay where the kingdom
    // layer put them (Valdrin V3).
    this.applySiteOverrides();
  }
  private cultureOf(citizens:SocietyCitizen[]):string {
    const names:Record<string,string>={'iron-smelting':'Ironworking tradition',bronze:'Bronze craft tradition',smelting:'Furnace tradition',farming:'Harvest tradition','wooden-tools':'Woodworking tradition','stone-cutting':'Stonecraft tradition',fire:'Hearth tradition'};
    const counts=new Map<string,number>();
    for(const p of citizens)for(const k of p.knowledge??[])if(k.level>=3&&names[k.id])counts.set(k.id,(counts.get(k.id)||0)+1);
    const winner=[...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0];
    return winner?names[winner[0]]:'Oral tradition';
  }
  private leadership(p:SocietyCitizen):number{return p.traits.ambition*0.35+p.traits.cooperation*0.25+p.traits.intelligence*0.25+p.traits.sociability*0.15;}
  /** Government tier (Empty Island): an empire is the top
   * of the arc — 80+ people across 4+ settlements. */
  private governmentFor(pop:number,sites:number):KingdomRecord['government']{
    if(pop>=80&&sites>=4)return 'empire';
    if(pop>=50)return 'kingdom';
    if(pop>=30)return 'chiefdom';
    return 'clan council';
  }
  /** Order a company of real citizens to march to a map coordinate. */
  orderCompany(companyId:number,x:number,y:number):boolean {
    if(!Number.isFinite(x)||!Number.isFinite(y))return false;
    const exists=[...this.kingdoms.values()].some(k=>k.companies.some(co=>co.id===companyId));
    if(!exists)return false;
    const target={x:Math.round(x),y:Math.round(y)};
    this.companyOrders.set(companyId,target);
    for(const kingdom of this.kingdoms.values()){
      const company=kingdom.companies.find(co=>co.id===companyId);
      if(company){company.target={...target};company.status='marching';return true;}
    }
    return false;
  }
  /** Recall a company from its current post. */
  recallCompany(companyId:number):boolean {
    for(const kingdom of this.kingdoms.values()){
      const company=kingdom.companies.find(co=>co.id===companyId);
      if(company){this.companyOrders.delete(companyId);company.target=null;company.status='idle';return true;}
    }
    return false;
  }
  /** Political owner of a world coordinate. Overlapping spheres are
   * resolved by the nearest member settlement relative to each realm's radius. */
  territoryAt(x:number,y:number,settlements:Array<{x:number;y:number}>):number|null {
    let owner:number|null=null,bestRatio=1;
    for(const kingdom of this.kingdoms.values()){
      let nearest=Infinity;
      for(const siteId of kingdom.sites){
        const site=settlements[siteId];if(!site)continue;
        nearest=Math.min(nearest,Math.hypot(site.x-x,site.y-y));
      }
      const ratio=nearest/Math.max(1,kingdom.territoryRadius);
      if(ratio<=1&&(ratio<bestRatio||(ratio===bestRatio&&owner!==null&&kingdom.population>(this.kingdoms.get(owner)?.population??0)))){
        bestRatio=ratio;owner=kingdom.id;
      }
    }
    return owner;
  }
  snapshot():SocietySnapshot {
    return {day:this.lastDay<0?1:this.lastDay,families:[...this.families.values()].map(f=>({...f,parents:[...f.parents],members:f.members.map(m=>({...m}))})),
      kingdoms:[...this.kingdoms.values()].map(k=>({...k,sites:[...k.sites],relations:[...k.relations],territorySites:[...k.territorySites],succession:[...k.succession],levyIds:[...k.levyIds],companies:k.companies.map(c=>({...c,memberIds:[...c.memberIds],target:c.target?{...c.target}:null}))})),events:this.events.slice(-120).map(e=>({...e})),
      population:new Set([...this.families.values()].flatMap(f=>f.members.filter(m=>m.alive).map(m=>m.id))).size,births:this.births,deaths:this.deaths,
      courtships:[...this.courtships.values()].map(c=>({...c})),pregnancies:[...this.pregnancies.values()].map(p=>({...p})),relationships:[...this.relationships.values()].map(r=>({...r}))};
  }

  /** A saved society (Valdrin V2): written to localStorage
   * by main.ts, keyed by seed, and restored when the seed
   * matches. */
  serialize():SocietySave {
    return {version:1,seed:this.seed,day:this.lastDay<0?1:this.lastDay,nextFamily:this.nextFamily,
      families:[...this.families.values()].map(f=>({...f,parents:[...f.parents],members:f.members.map(m=>({...m}))})),
      partnered:[...this.partnered],
      partnerships:[...this.partnerships.entries()].map(([k,v])=>[k,{...v}] as [string,Partnership]),
      kingdoms:[...this.kingdoms.values()].map(k=>({...k,sites:[...k.sites],relations:k.relations.map(r=>({...r})),territorySites:[...k.territorySites],succession:[...k.succession],levyIds:[...k.levyIds]})),
      relations:[...this.relations.entries()],
      events:this.events.map(e=>({...e})),
      births:this.births,deaths:this.deaths,recordedDeaths:[...this.recordedDeaths],lastDay:this.lastDay,
      courtships:[...this.courtships.values()].map(c=>({...c})),
      pregnancies:[...this.pregnancies.values()].map(p=>({...p})),
      relationships:[...this.relationships.values()].map(r=>({...r})),
      siteRealm:[...this.siteRealm.entries()],
      dialects:[...this.dialects.entries()],
      contacts:[...this.contacts.entries()]};
  }

  /** Restore a saved society. People who no longer exist in
   * the live sim are dropped from family membership — they
   * stay in life records and chronicle events (the game
   * never forgets them, it just does not pretend they are
   * still standing here). Partnership time gates reset to
   * today so a resumed session behaves sanely. */
  restore(save:SocietySave,aliveIds:Set<number>,day:number,notify?:SocietyNotify):void {
    this.nextFamily=save.nextFamily;
    this.families=new Map(save.families.map(f=>[f.id,{...f,parents:[...f.parents],members:f.members.filter(m=>aliveIds.has(m.id)).map(m=>({...m}))}]));
    for(const [id,f] of [...this.families]) {
      f.children=f.members.filter(m=>m.role==='child').length;
      if(f.members.length===0)this.families.delete(id);
    }
    this.familyByPerson=new Map();
    for(const f of this.families.values())for(const m of f.members)this.familyByPerson.set(m.id,f.id);
    this.partnered=new Set([...save.partnered].filter(id=>aliveIds.has(id)));
    this.partnerships=new Map();
    for(const [key,pair] of save.partnerships) {
      const [a,b]=key.split(':').map(Number);
      if(!aliveIds.has(a)||!aliveIds.has(b))continue;
      this.partnerships.set(key,{...pair,formedDay:day,lastBirthDay:day});
      this.partnered.add(a);this.partnered.add(b);
    }
    // Courtships and pregnancies come back too (Breeding):
    // the people flags replay through notify, so a mother
    // still shows pregnant and a courting pair still seeks
    // each other after a reload. Saves written before
    // breeding have neither field — both default empty.
    this.courtships=new Map();
    this.courting=new Set();
    for(const c of save.courtships??[]) {
      if(!aliveIds.has(c.a)||!aliveIds.has(c.b))continue;
      this.courtships.set(this.pairKey(c.a,c.b),{...c});
      this.courting.add(c.a);this.courting.add(c.b);
      notify?.courtshipStart?.(c.a,c.b,c.startedDay);
    }
    this.relationships=new Map((save.relationships??[]).map(r=>[this.pairKey(r.a,r.b),{...r}]));
    this.pregnancies=new Map();
    for(const p of save.pregnancies??[]) {
      if(!aliveIds.has(p.motherId)||!aliveIds.has(p.fatherId))continue;
      this.pregnancies.set(p.motherId,{...p});
      notify?.pregnancyStart?.(p.motherId,p.dueDay,p.conceivedDay);
    }
    for(const f of this.families.values()) {
      if([...this.partnerships.values()].some(p=>p.familyId===f.id))f.lastBirthDay=day;
    }
    this.kingdoms=new Map(save.kingdoms.map(k=>[k.id,{...k,sites:[...k.sites],relations:k.relations.map(r=>({...r})),territorySites:[...k.territorySites],succession:[...k.succession],levyIds:k.levyIds.filter(id=>aliveIds.has(id))}]));
    this.relations=new Map(save.relations);
    this.events=save.events.map(e=>({...e}));
    this.births=save.births;this.deaths=save.deaths;
    this.recordedDeaths=new Set(save.recordedDeaths);
    this.siteRealm=new Map(save.siteRealm??[]);
    // Divergence (Specieon): dialects and contact days
    // come back too; the known sites are rebuilt from
    // them, so a resumed session does not treat every
    // settlement as newly founded (which would reset
    // every isolation clock to today). Saves written
    // before divergence have neither field — both default
    // empty, and the next update registers the sites.
    this.dialects=new Map(save.dialects??[]);
    this.contacts=new Map(save.contacts??[]);
    this.knownSites=new Set<number>();
    for(const site of this.dialects.keys())this.knownSites.add(site);
    for(const key of this.contacts.keys()){
      const [a,b]=key.split(':').map(Number);
      this.knownSites.add(a);this.knownSites.add(b);
    }
    this.lastDay=day;
  }
  familyOf(personId:number):FamilyRecord|null {const id=this.familyByPerson.get(personId);const f=id===undefined?null:this.families.get(id);return f?{...f,members:f.members.map(m=>({...m})),parents:[...f.parents]}:null;}
}
