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
}
export interface EmotionValue { name:EmotionName; strength:number }
export interface WantValue { name:WantName; urgency:number; reason:string }
export interface PersonMind {
  id:number; name:string; mood:EmotionName; emotions:EmotionValue[];
  wants:WantValue[]; knownStories:number; knownDiscoveries:string[];
}
export interface DiscoveryRecord { id:string; name:string; firstKnownDay:number; firstKnownBy:string; populationKnowing:number; stage:'observed'|'discovered'|'practiced'|'mastered' }
export interface Rumour {
  id:number; day:number; site:number; subject:string; story:string; originator:string;
  teller:string; generation:number; accuracy:number; knownBy:number[];
}
export interface BookRecord { id:number; title:string; author:string; day:number; site:number; pages:string[]; sourceRumours:number[]; knowledgeIds:string[] }
export interface SocialSnapshot {
  day:number; culture:'gesture'|'language'|'storytelling'|'writing'|'bookmaking';
  discoveries:DiscoveryRecord[]; rumours:Rumour[]; books:BookRecord[];
  minds:PersonMind[]; chronicle:Array<{day:number;title:string;detail:string}>;
}
const clamp=(v:number)=>Math.max(0,Math.min(100,v));
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const EMOTION_NAMES:EmotionName[]=['content','curious','afraid','stressed','lonely','hopeful','angry','sad'];
const DISCOVERY_NAMES:Record<string,string>={
  'stone-cutting':'Stone cutting','wooden-tools':'Wooden tools',fire:'Fire',cooking:'Cooking',
  farming:'Farming',mining:'Mining',smelting:'Smelting',bronze:'Bronze','iron-smelting':'Iron smelting',
};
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
  private culture:SocialSnapshot['culture']='gesture';
  update(day:number,citizens:SocialCitizen[],extraEvents:Array<{title:string;detail:string}> = []):SocialSnapshot {
    if(day===this.lastDay) return this.snapshot();
    this.lastDay=day;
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
      const mind:PersonMind={id:p.id,name:p.name,mood:emotions[0].name,emotions,wants,knownStories:this.rumours.filter(r=>r.knownBy.includes(p.id)).length,knownDiscoveries};
      mindById.set(p.id,mind);
      for(const k of p.knowledge) {
        if(k.level<=0) continue;
        const stage:DiscoveryRecord['stage']=k.level>=5?'mastered':k.level>=4?'practiced':k.level>=3?'discovered':'observed';
        const existing=this.discoveries.find(d=>d.id===k.id);
        if(!existing && k.level>=3) {
          this.discoveries.push({id:k.id,name:k.name||DISCOVERY_NAMES[k.id]||k.id,firstKnownDay:day,firstKnownBy:p.name,populationKnowing:1,stage});
          this.chronicle.push({day,title:`Discovery: ${k.name||DISCOVERY_NAMES[k.id]||k.id}`,detail:`${p.name} worked out how to use ${(k.name||k.id).toLowerCase()}. The knowledge can now spread through teaching and stories.`});
          this.addRumour(day,p.site,`Discovery: ${k.name||k.id}`,`${p.name} discovered ${(k.name||k.id).toLowerCase()}.`,p.name,p.name,0,100,[p.id]);
        } else if(existing) {
          existing.populationKnowing=new Set([...this.knowners(k.id,citizens),p.id]).size;
          if(stage==='mastered'||stage==='practiced') existing.stage=stage;
        }
      }
    }
    this.minds=[...mindById.values()];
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
    if(this.culture==='gesture'&&citizens.length>=2) this.culture='language';
    if(this.culture==='language'&&this.rumours.length>=2) this.culture='storytelling';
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
    this.chronicle=this.chronicle.slice(-500);
    this.discoveries.sort((a,b)=>a.firstKnownDay-b.firstKnownDay);
    return this.snapshot();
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
      minds:this.minds.map(m=>({...m,emotions:m.emotions.map(e=>({...e})),wants:m.wants.map(w=>({...w})),knownDiscoveries:[...m.knownDiscoveries]})),
      chronicle:this.chronicle.map(c=>({...c}))};
  }
}
