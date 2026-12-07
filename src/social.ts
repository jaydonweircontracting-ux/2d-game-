// social.ts — individual emotional state, wants, oral culture and written history.
// This is an additive daily layer: People remains authoritative for physical needs/actions.
import type { Race } from './people';

export type EmotionName = 'content' | 'curious' | 'afraid' | 'stressed' | 'lonely' | 'hopeful' | 'angry' | 'sad';
export type WantName = 'food' | 'water' | 'rest' | 'warmth' | 'safety' | 'belonging' | 'knowledge' | 'recognition' | 'comfort';
export interface MindNeeds { hunger:number; thirst:number; energy:number; warmth:number; health:number }
export interface MindTraits { curiosity:number; intelligence:number; creativity:number; memory:number; sociability:number; cooperation:number; caution:number; ambition:number }
export interface SocialCitizen {
  id:number; name:string; x:number; y:number; site:number; siteName?:string|null;
  state:string; needs:MindNeeds; traits:MindTraits; race:Race;
  knowledge:Array<{id:string;name:string;level:number;levelName:string}>;
  tool?:string;
}
export interface EmotionValue { name:EmotionName; strength:number }
export interface WantValue { name:WantName; urgency:number; reason:string }
export interface PersonMind {
  id:number; name:string; mood:EmotionName; emotions:EmotionValue[];
  wants:WantValue[]; knownStories:number; knownDiscoveries:string[];
  thought:string; nextStep:string; blockedReason:string|null; friends:string[];
}
export interface FriendshipRecord { a:number; b:number; affection:number; trust:number; sinceDay:number; lastInteractionDay:number; interactions:number }
export interface DevelopmentStep { id:string; label:string; status:'complete'|'ready'|'blocked'; level:number; knownBy:number; detail:string }
export interface DiscoveryRecord { id:string; name:string; firstKnownDay:number; firstKnownBy:string; populationKnowing:number; stage:'observed'|'discovered'|'practiced'|'mastered' }
export interface Rumour {
  id:number; day:number; site:number; subject:string; story:string; originator:string;
  teller:string; generation:number; accuracy:number; knownBy:number[];
}
export interface BookRecord { id:number; title:string; author:string; day:number; site:number; pages:string[]; sourceRumours:number[]; knowledgeIds:string[] }
export interface LanguageWord { id:string; meaning:string; symbol:string; uses:number; speakers:number[]; firstUsedDay:number }
export interface ConversationRecord { id:number; day:number; site:number; speakers:number[]; topic:string; sharedWord:string|null; trustBuilt:number }
export interface PersonalMemory { id:number; day:number; title:string; detail:string; importance:number; confidence:number }
export interface CommunityPlan { id:number; site:number; title:string; reason:string; phase:'discussing'|'agreed'|'rejected'; createdDay:number; lastDiscussedDay:number; discussionDays:number; support:number; opposition:number; participants:number[]; nextAction:string }
export interface SocialSnapshot {
  day:number; culture:'gesture'|'language'|'storytelling'|'writing'|'bookmaking';
  discoveries:DiscoveryRecord[]; rumours:Rumour[]; books:BookRecord[];
  minds:PersonMind[]; friendships:FriendshipRecord[]; roadmap:DevelopmentStep[];
  languageProgress:number; vocabulary:LanguageWord[]; conversations:ConversationRecord[];
  memories:Array<{personId:number;personName:string;items:PersonalMemory[]}>;
  communityPlans:CommunityPlan[];
  chronicle:Array<{day:number;title:string;detail:string}>;
}
const clamp=(v:number)=>Math.max(0,Math.min(100,v));
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const EMOTION_NAMES:EmotionName[]=['content','curious','afraid','stressed','lonely','hopeful','angry','sad'];
const DISCOVERY_NAMES:Record<string,string>={
  'stone-cutting':'Stone cutting','wooden-tools':'Wooden tools',fire:'Fire',cooking:'Cooking',
  farming:'Farming',mining:'Mining',smelting:'Smelting',bronze:'Bronze','iron-smelting':'Iron smelting',
};
const DEVELOPMENT_PLAN=[
  {id:'stone-cutting',label:'Primitive stone knowledge',knowledge:'stone-cutting',prereq:null,detail:'Observe useful stones, experiment with shaping and practise the result.'},
  {id:'fire',label:'Discover and control fire',knowledge:'fire',prereq:{id:'stone-cutting',level:4},detail:'Someone must master stone cutting before fire-making experiments can succeed.'},
  {id:'campsites',label:'Campsites and tents',knowledge:'tent-making',prereq:{id:'fire',level:3},detail:'Learn tent-making, gather fibre and timber, then build a temporary campsite.'},
  {id:'primitive-tools',label:'Primitive tools',knowledge:'wooden-tools',prereq:{id:'stone-cutting',level:3},detail:'Combine shaped stone and wood through experimentation to make useful tools.'},
  {id:'metalworking',label:'Metalworking',knowledge:'smelting',prereq:{id:'mining',level:3},detail:'Discover mining, gather ore and fuel, then experiment with smelting.'},
];
export class SocialHistory {
  private lastDay=-1;
  private nextRumour=1;
  private nextBook=1;
  private seen=new Map<string,number>();
  private discoveries:DiscoveryRecord[]=[];
  private rumours:Rumour[]=[];
  private books:BookRecord[]=[];
  private chronicle:Array<{day:number;title:string;detail:string}>=[];
  private minds:PersonMind[]=[];
  private friendships=new Map<string,FriendshipRecord>();
  private roadmap:DevelopmentStep[]=[];
  private culture:SocialSnapshot['culture']='gesture';
  private nextConversation=1;
  private nextMemory=1;
  private nextPlan=1;
  private conversations:ConversationRecord[]=[];
  private vocabulary=new Map<string,LanguageWord>();
  private memories=new Map<number,PersonalMemory[]>();
  private communityPlans:CommunityPlan[]=[];
  private languageProgress=0;
  update(day:number,citizens:SocialCitizen[],extraEvents:Array<{title:string;detail:string}> = []):SocialSnapshot {
    if(day===this.lastDay) return this.snapshot();
    this.lastDay=day;
    // Language begins with repeated attempts to communicate, not an automatic unlock.
    for(let i=0;i<present.length;i++)for(let j=i+1;j<present.length;j++){
      const a=present[i],b=present[j];
      if(a.site!==b.site||Math.hypot(a.x-b.x,a.y-b.y)>4)continue;
      const sociability=(a.traits.sociability+b.traits.sociability)/2;
      const cooperation=(a.traits.cooperation+b.traits.cooperation)/2;
      const roll=(((day*83492791)^(a.id*73856093)^(b.id*19349663))>>>0)/4294967296;
      if(roll>=0.08+sociability*0.0015+cooperation*0.0007)continue;
      const topic=Math.min(a.needs.thirst,b.needs.thirst)<55?'water':Math.min(a.needs.hunger,b.needs.hunger)<55?'food':Math.min(a.needs.warmth,b.needs.warmth)<55?'warmth':'belonging';
      const concept=topic==='water'?'water':topic==='food'?'food':topic==='warmth'?'warmth':'friend';
      let word=this.vocabulary.get(concept);
      if(!word){word={id:concept,meaning:topic,symbol:concept==='water'?'💧':concept==='food'?'🍎':concept==='warmth'?'🔥':'🤝',uses:0,speakers:[],firstUsedDay:day};this.vocabulary.set(concept,word);}
      word.uses++;for(const id of [a.id,b.id])if(!word.speakers.includes(id))word.speakers.push(id);
      this.conversations.push({id:this.nextConversation++,day,site:a.site,speakers:[a.id,b.id],topic,sharedWord:word.uses>=3?concept:null,trustBuilt:Math.round((cooperation+sociability)/20)});
      this.addMemory(a.id,a.name,day,'Conversation','Talked with '+b.name+' about '+topic+'.',2);
      this.addMemory(b.id,b.name,day,'Conversation','Talked with '+a.name+' about '+topic+'.',2);
    }
    this.conversations=this.conversations.slice(-300);
    const activeSpeakers=new Set(this.conversations.flatMap(c=>c.speakers));
    const sharedConcepts=[...this.vocabulary.values()].filter(w=>w.speakers.length>=3&&w.uses>=5);
    this.languageProgress=Math.min(100,Math.round((this.conversations.length/40)*55+(sharedConcepts.length/4)*45));
    if(this.culture==='gesture'&&this.conversations.length>=12&&activeSpeakers.size>=4&&sharedConcepts.length>=2){
      this.culture='language';
      this.chronicle.push({day,title:'Shared words emerge',detail:'After many conversations, several people begin using the same sounds and gestures for familiar needs. A small shared vocabulary is taking shape.'});
    }
    // Friendships emerge from repeated, face-to-face time. Teenagers
    // can form friendships long before they are old enough to court.
    const present=citizens.filter(p=>p.state!=='dead');
    for(let i=0;i<present.length;i++)for(let j=i+1;j<present.length;j++){
      const a=present[i],b=present[j];
      if(a.site!==b.site||Math.hypot(a.x-b.x,a.y-b.y)>4)continue;
      if(Math.min(a.needs.hunger,a.needs.thirst,b.needs.hunger,b.needs.thirst)<18)continue;
      const key=a.id<b.id?`${a.id}:${b.id}`:`${b.id}:${a.id}`;
      const social=(a.traits.sociability+b.traits.sociability)/2;
      const cooperative=(a.traits.cooperation+b.traits.cooperation)/2;
      const chance=0.04+social*0.0012+cooperative*0.0008;
      const roll=(((day*73856093)^(a.id*19349663)^(b.id*83492791))>>>0)/4294967296;
      if(roll>=chance)continue;
      let bond=this.friendships.get(key);
      if(!bond){bond={a:Math.min(a.id,b.id),b:Math.max(a.id,b.id),affection:20,trust:20,sinceDay:day,lastInteractionDay:day,interactions:0};this.friendships.set(key,bond);}
      bond.interactions++;bond.lastInteractionDay=day;
      bond.affection=clamp(bond.affection+5+social*0.025);
      bond.trust=clamp(bond.trust+4+cooperative*0.025);
      if(bond.interactions===2){this.addMemory(a.id,a.name,day,'Friendship','Began forming a friendship with '+b.name+'.',4);this.addMemory(b.id,b.name,day,'Friendship','Began forming a friendship with '+a.name+'.',4);}
    }
    const mindById=new Map<number,PersonMind>();
    for(const p of citizens) {
      const n=p.needs, t=p.traits;
      const low=Math.min(n.hunger,n.thirst,n.energy,n.warmth,n.health);
      const fear=clamp((100-n.health)*0.65+(100-n.warmth)*0.2+t.caution*0.15);
      const stress=clamp((100-n.hunger)*0.22+(100-n.thirst)*0.24+(100-n.energy)*0.2+(100-n.warmth)*0.16+(100-n.health)*0.18);
      const curious=clamp(t.curiosity*0.55+t.intelligence*0.2+t.creativity*0.25);
      const lonely=clamp((100-t.sociability)*0.2+(p.state==='idle'?25:0));
      const hopeful=clamp(n.health*0.35+n.energy*0.2+n.hunger*0.2+t.ambition*0.25);
      const angry=clamp((100-n.hunger)*0.18+(100-n.thirst)*0.16+(100-n.health)*0.26+t.ambition*0.2+(p.state==='idle'?5:0));
      const sad=clamp((100-n.health)*0.35+(100-n.hunger)*0.2+(100-n.warmth)*0.2+lonely*0.25);
      const vals:Record<EmotionName,number>={content:clamp(low*0.72+hopeful*0.28),curious,afraid:fear,stressed:stress,lonely,hopeful,angry,sad};
      const emotions=EMOTION_NAMES.map(name=>({name,strength:Math.round(vals[name])})).sort((a,b)=>b.strength-a.strength);
      const wants=([
        {name:'food',urgency:100-n.hunger,reason:n.hunger<35?'Hungry and seeking something to eat':'Keeping food stores secure'},
        {name:'water',urgency:100-n.thirst,reason:n.thirst<35?'Thirsty and looking for clean water':'Keeping hydrated'},
        {name:'rest',urgency:100-n.energy,reason:n.energy<35?'Exhausted and needs sleep':'Saving energy for later'},
        {name:'warmth',urgency:100-n.warmth,reason:n.warmth<40?'Cold and seeking shelter or fire':'Staying comfortable'},
        {name:'safety',urgency:clamp((100-n.health)*0.7+t.caution*0.3),reason:n.health<60?'Worried about injury or survival':'Avoiding danger'},
        {name:'belonging',urgency:clamp(t.sociability*0.65+lonely*0.35),reason:'Wants company and trusted relationships'},
        {name:'knowledge',urgency:clamp(t.curiosity*0.65+t.intelligence*0.2+t.creativity*0.15),reason:'Wants to explore, learn and understand'},
        {name:'recognition',urgency:clamp(t.ambition*0.7+t.creativity*0.3),reason:'Wants to contribute and be remembered'},
        {name:'comfort',urgency:clamp((100-n.energy)*0.35+(100-n.warmth)*0.35+(100-n.health)*0.3),reason:'Wants a safer, more comfortable life'},
      ] as WantValue[]).sort((a,b)=>b.urgency-a.urgency);
      const knownDiscoveries=p.knowledge.filter(k=>k.level>=3).map(k=>k.name);
      const level=(id:string)=>p.knowledge.find(k=>k.id===id)?.level??0;
      const stateThought:Record<string,string>={
        idle:'I am looking around and deciding what would help us survive next.',toTree:'I am looking for useful wood.',chop:'I am learning how wood can be gathered and shaped.',
        toFood:'I need to find something edible.',gather:'I am gathering food for myself and the group.',toWater:'I am looking for fresh water.',drink:'I am drinking and recovering.',
        toRest:'I need a safe place to rest.',rest:'I am resting so I can keep going.',toFire:'I am looking for warmth and a safe fire.',warm:'I am keeping warm by the fire.',
        toBuild:'I am taking materials to a building site.',build:'I am working on a shelter; it will take time.',toDeposit:'I am searching for useful minerals.',mine:'I am trying to obtain ore.',
      };
      let thought=stateThought[p.state]??`I am ${p.state.replace(/([A-Z])/g,' $1').toLowerCase()} and learning from what happens around me.`;
      let immediate='Continue what I am doing and watch for useful things to learn.';
      if(n.thirst<35){thought='I am thirsty. Finding safe water matters more than other work.';immediate='Find fresh water and drink.';}
      else if(n.hunger<35){thought='I am hungry. I need food before I can do much else.';immediate='Find edible plants, fruit or other food.';}
      else if(n.energy<25){thought='I am exhausted. I need to rest before taking on another task.';immediate='Find a safe place to sleep and recover.';}
      else if(n.warmth<35){thought='I am cold. I need shelter or a source of warmth.';immediate='Find protection from the weather or a known fire.';}
      const plan=DEVELOPMENT_PLAN.find(step=>level(step.knowledge)<3);
      let blockedReason:string|null=null;
      let nextStep=immediate;
      if(plan){
        if(plan.prereq&&level(plan.prereq.id)<plan.prereq.level){
          blockedReason=`${plan.label} is blocked: ${DISCOVERY_NAMES[plan.prereq.id]??plan.prereq.id} must reach level ${plan.prereq.level}; this person has level ${level(plan.prereq.id)}.`;
          nextStep=`Learn ${DISCOVERY_NAMES[plan.prereq.id]??plan.prereq.id} first, through observation, experiments and practice.`;
        }else if(immediate==='Continue what I am doing and watch for useful things to learn.'){
          nextStep=plan.detail;
          thought=level(plan.knowledge)>0?`I have begun learning ${plan.label.toLowerCase()}, but I have not mastered it yet.`:`I wonder how ${plan.label.toLowerCase()} could help us. I need to observe and experiment.`;
        }
      }
      const friends=[...this.friendships.values()].filter(f=>(f.a===p.id||f.b===p.id)&&f.interactions>=2)
        .map(f=>citizens.find(other=>other.id===(f.a===p.id?f.b:f.a))?.name).filter((name):name is string=>!!name);
      const remembered=this.memories.get(p.id)??[];
      const lastMemory=remembered[remembered.length-1];
      if(lastMemory&&lastMemory.importance>=4&&n.health>35&&n.energy>25&&immediate==='Continue what I am doing and watch for useful things to learn.')thought+=' I remember: '+lastMemory.detail;
      const mind:PersonMind={id:p.id,name:p.name,mood:emotions[0].name,emotions,wants,knownStories:this.rumours.filter(r=>r.knownBy.includes(p.id)).length,knownDiscoveries,thought,nextStep,blockedReason,friends};
      mindById.set(p.id,mind);
      for(const k of p.knowledge) {
        if(k.level<=0) continue;
        const stage:DiscoveryRecord['stage']=k.level>=5?'mastered':k.level>=4?'practiced':k.level>=3?'discovered':'observed';
        const existing=this.discoveries.find(d=>d.id===k.id);
        if(!existing && k.level>=3) {
          this.discoveries.push({id:k.id,name:k.name||DISCOVERY_NAMES[k.id]||k.id,firstKnownDay:day,firstKnownBy:p.name,populationKnowing:1,stage});
          this.chronicle.push({day,title:`Discovery: ${k.name||DISCOVERY_NAMES[k.id]||k.id}`,detail:`${p.name} worked out how to use ${(k.name||k.id).toLowerCase()}. The knowledge can now spread through teaching and stories.`});
          this.addMemory(p.id,p.name,day,'Discovery','Discovered '+(k.name||k.id)+' through observation and practice.',9);
          this.addRumour(day,p.site,`Discovery: ${k.name||k.id}`,`${p.name} discovered ${(k.name||k.id).toLowerCase()}.`,p.name,p.name,0,100,[p.id]);
        } else if(existing) {
          existing.populationKnowing=new Set([...this.knowners(k.id,citizens),p.id]).size;
          if(stage==='mastered'||stage==='practiced') existing.stage=stage;
        }
      }
    }
    this.minds=[...mindById.values()];
    const communityLevel=(id:string)=>Math.max(0,...citizens.map(p=>p.knowledge.find(k=>k.id===id)?.level??0));
    this.roadmap=DEVELOPMENT_PLAN.map(step=>{
      const level=communityLevel(step.knowledge);
      const prerequisiteLevel=step.prereq?communityLevel(step.prereq.id):Infinity;
      const blocked=!!step.prereq&&prerequisiteLevel<step.prereq.level;
      return {id:step.id,label:step.label,level,knownBy:citizens.filter(p=>(p.knowledge.find(k=>k.id===step.knowledge)?.level??0)>=3).length,
        status:level>=3?'complete':blocked?'blocked':'ready',
        detail:level>=3?'Discovered by the community.':blocked?`Needs ${DISCOVERY_NAMES[step.prereq!.id]??step.prereq!.id} at level ${step.prereq!.level}; community is at ${prerequisiteLevel}.`:step.detail};
    });
    const metalTool=citizens.some(p=>p.tool==='copper'||p.tool==='bronze'||p.tool==='iron');
    const smelting=communityLevel('smelting');
    this.roadmap.push({id:'permanent-buildings',label:'Permanent buildings',level:metalTool?3:smelting,knownBy:citizens.filter(p=>p.tool==='copper'||p.tool==='bronze'||p.tool==='iron').length,
      status:metalTool?'complete':smelting<3?'blocked':'ready',
      detail:metalTool?'A person has made and carries a metal tool.':smelting<3?'Needs discovered metalworking and a crafted copper, bronze or iron tool.':'Metalworking is known; someone still needs to craft a metal tool.'});
    for(const e of extraEvents) {
      if(e.title && !this.chronicle.some(c=>c.day===day&&c.title===e.title)) {
        this.chronicle.push({day,title:e.title,detail:e.detail});
        const witness=citizens.filter(p=>p.state!=='dead').slice(0,3);
        for(const w of witness) this.addRumour(day,w.site,e.title,e.detail,w.name,w.name,0,95,[w.id]);
      }
    }
    // Conversation is local and gradual. High sociability/memory improves transmission;
    // every retelling can alter details, so rumours are not treated as verified facts.
    for(const r of this.rumours.slice(-160)) {
      const tellers=citizens.filter(p=>r.knownBy.includes(p.id));
      for(const teller of tellers) {
        const t=teller.traits;
        for(const listener of citizens) {
          if(listener.id===teller.id||listener.site!==teller.site||r.knownBy.includes(listener.id)) continue;
          if(Math.hypot(listener.x-teller.x,listener.y-teller.y)>6) continue;
          const chance=(0.08+(t.sociability/100)*0.22+(listener.traits.memory/100)*0.08)
            // Cross-race prejudice (Valdrin V2): rumours
            // spread less freely between races.
            *(teller.race===listener.race?1:0.8);
          const roll=((day*73856093)^(teller.id*19349663)^(listener.id*83492791)^(r.id*2654435761))>>>0;
          if(roll/4294967296<chance) {
            const distortion=(100-listener.traits.memory)*0.0025;
            r.knownBy.push(listener.id);
            if(r.generation<4) {
              const changed=r.accuracy*(1-distortion);
              if(changed<r.accuracy) r.accuracy=Math.round(changed);
              r.generation++;
              r.teller=listener.name;
              r.story=this.retell(r.story,r.accuracy);
            }
          }
        }
      }
    }
    this.rumours=this.rumours.slice(-240);
    const totalKnown=this.discoveries.length;
    if(this.culture==='language'&&this.rumours.filter(r=>r.knownBy.length>=3).length>=2) this.culture='storytelling';
    if(this.culture==='storytelling'&&this.chronicle.length>=8&&totalKnown>=3&&citizens.length>=4) {
      this.culture='writing';
      this.chronicle.push({day,title:'Writing is developed',detail:'The community begins preserving important events as marks and written records, instead of relying only on memory and spoken stories.'});
    }
    if(this.culture==='writing'&&this.books.length===0&&this.chronicle.length>=9) this.culture='bookmaking';
    if(this.culture==='bookmaking'&&this.books.length<Math.floor(this.chronicle.length/6)) {
      const author=[...citizens].sort((a,b)=>b.traits.memory-a.traits.memory)[0];
      if(author) {
        const pages=this.chronicle.slice(-6).map(c=>`Day ${c.day}: ${c.title}. ${c.detail}`);
        const book:BookRecord={id:this.nextBook++,title:this.bookTitle(pages),author:author.name,day,site:author.site,pages,sourceRumours:this.rumours.filter(r=>r.knownBy.includes(author.id)).slice(-4).map(r=>r.id),knowledgeIds:this.discoveries.map(d=>d.id)};
        this.books.push(book);
        this.chronicle.push({day,title:`Book written: ${book.title}`,detail:`${author.name} recorded six events so the community can preserve and pass on its history.`});
      }
    }
    this.advanceCommunityPlans(day,present);
    this.chronicle=this.chronicle.slice(-500);
    this.discoveries.sort((a,b)=>a.firstKnownDay-b.firstKnownDay);
    return this.snapshot();
  }
  private addMemory(personId:number,personName:string,day:number,title:string,detail:string,importance:number):void {
    const items=this.memories.get(personId)??[];
    if(items.some(m=>m.day===day&&m.title===title&&m.detail===detail))return;
    items.push({id:this.nextMemory++,day,title,detail,importance,confidence:100});
    this.memories.set(personId,items.slice(-24));
  }
  private advanceCommunityPlans(day:number,citizens:SocialCitizen[]):void {
    const sites=[...new Set(citizens.map(p=>p.site))];
    for(const site of sites){
      const residents=citizens.filter(p=>p.site===site);if(residents.length<3)continue;
      let plan=this.communityPlans.find(p=>p.site===site&&p.phase==='discussing');
      if(!plan){
        const urgent=residents.map(p=>Math.max(100-p.needs.hunger,100-p.needs.thirst,100-p.needs.warmth)).sort((a,b)=>b-a)[0];
        const title=urgent>55?'Improve food, water and warmth':'Learn a new survival skill together';
        const reason=urgent>55?'Several residents have unmet survival needs.':'Residents have time to share observations and practise useful knowledge.';
        plan={id:this.nextPlan++,site,title,reason,phase:'discussing',createdDay:day,lastDiscussedDay:day,discussionDays:0,support:0,opposition:0,participants:[],nextAction:'Meet, exchange observations and decide what would help the group.'};
        this.communityPlans.push(plan);this.chronicle.push({day,title:'A community discussion begins: '+title,detail:reason});
      }
      if(plan.lastDiscussedDay===day)continue;
      plan.lastDiscussedDay=day;plan.discussionDays++;
      const meeting=residents.filter(p=>this.conversations.some(c=>c.day>=day-3&&c.site===site&&c.speakers.includes(p.id)));
      for(const p of meeting)if(!plan.participants.includes(p.id))plan.participants.push(p.id);
      const votes=meeting.map(p=>p.traits.cooperation*0.4+p.traits.curiosity*0.35+p.traits.ambition*0.25);
      plan.support=votes.filter(v=>v>=48).length;plan.opposition=votes.length-plan.support;
      if(plan.discussionDays>=3&&plan.support>=Math.max(3,Math.ceil(meeting.length*0.5))){
        plan.phase='agreed';plan.nextAction='The group agrees. Gather more observations and check missing materials or knowledge before work begins.';
        this.chronicle.push({day,title:'The group agrees: '+plan.title,detail:plan.support+' residents support the shared plan after '+plan.discussionDays+' days of discussion. No building starts until prerequisites and materials are ready.'});
      }else if(plan.discussionDays>=7){plan.phase='rejected';plan.nextAction='The group did not reach agreement. Revisit the idea when circumstances change.';}
      else plan.nextAction='Continue discussion: '+plan.support+' support, '+plan.opposition+' disagree or have not joined.';
    }
    this.communityPlans=this.communityPlans.slice(-40);
  }
  private knowners(id:string,citizens:SocialCitizen[]):number[]{return citizens.filter(p=>p.knowledge.some(k=>k.id===id&&k.level>0)).map(p=>p.id)}
  private addRumour(day:number,site:number,subject:string,story:string,originator:string,teller:string,generation:number,accuracy:number,knownBy:number[]):void {
    if(this.rumours.some(r=>r.day===day&&r.subject===subject&&r.originator===originator)) return;
    this.rumours.push({id:this.nextRumour++,day,site,subject,story,originator,teller,generation,accuracy,knownBy:[...knownBy]});
  }
  private retell(story:string,accuracy:number):string {
    if(accuracy>=90) return story;
    if(accuracy>=70) return story.replace('discovered','may have discovered').replace('worked out','seems to have worked out');
    return `A story says that ${story.charAt(0).toLowerCase()+story.slice(1)} (details uncertain).`;
  }
  private bookTitle(pages:string[]):string {
    const words=pages.join(' ').toLowerCase();
    if(words.includes('fire')) return 'The First Fire';
    if(words.includes('settlement')) return 'The Founding of Our Home';
    if(words.includes('discovery')) return 'Things We Have Learned';
    return 'The Chronicle of Our People';
  }
  recordEvent(day:number,site:number,title:string,detail:string,witnesses:Array<{id:number;name:string}> = []):void {
    if(!title.trim()||!detail.trim()) return;
    if(!this.chronicle.some(c=>c.day===day&&c.title===title)) this.chronicle.push({day,title,detail});
    for(const w of witnesses.slice(0,5)) this.addRumour(day,site,title,detail,w.name,w.name,0,95,[w.id]);
  }
  person(id:number):PersonMind|null{return this.minds.find(m=>m.id===id)||null}
  snapshot():SocialSnapshot {
    return {day:this.lastDay,culture:this.culture,discoveries:this.discoveries.map(d=>({...d})),
      rumours:this.rumours.map(r=>({...r,knownBy:[...r.knownBy]})),books:this.books.map(b=>({...b,pages:[...b.pages],sourceRumours:[...b.sourceRumours],knowledgeIds:[...b.knowledgeIds]})),
      minds:this.minds.map(m=>({...m,emotions:m.emotions.map(e=>({...e})),wants:m.wants.map(w=>({...w})),knownDiscoveries:[...m.knownDiscoveries],friends:[...m.friends]})),
      languageProgress:this.languageProgress,vocabulary:[...this.vocabulary.values()].map(w=>({...w,speakers:[...w.speakers]})),
      conversations:this.conversations.map(c=>({...c,speakers:[...c.speakers]})),
      memories:[...this.memories.entries()].map(([personId,items])=>({personId,personName:this.minds.find(m=>m.id===personId)?.name??('Person '+personId),items:items.map(m=>({...m}))})),
      communityPlans:this.communityPlans.map(p=>({...p,participants:[...p.participants]})),
      friendships:[...this.friendships.values()].filter(f=>f.interactions>=2).map(f=>({...f})),roadmap:this.roadmap.map(step=>({...step})),
      chronicle:this.chronicle.map(c=>({...c}))};
  }
}
