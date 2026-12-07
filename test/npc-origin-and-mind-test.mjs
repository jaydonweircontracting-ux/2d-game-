import { build } from 'esbuild';

await build({entryPoints:['src/people.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-origin-people.mjs',logLevel:'silent'});
await build({entryPoints:['src/social.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-origin-social.mjs',logLevel:'silent'});
const {People}=await import('/tmp/lr-origin-people.mjs');
const {SocialHistory}=await import('/tmp/lr-origin-social.mjs');

const world={
  terrainAt:(x,y)=>Math.abs(x%31)<1||Math.abs(y%31)<1?'water':'grass',
  plantAt:()=>({kind:'tree',stage:'mature'}),
  harvestAt:()=>null,
};
const people=new People(5581,world,0,0,false,true);
const founders=people.peopleList();
if(founders.length!==12)throw new Error('expected 12 founding teenagers, got '+founders.length);
if(founders.some(p=>p.ageDays<13*120||p.ageDays>=18*120))throw new Error('all first-generation NPCs must start as teenagers aged 13–17');
const bySite=new Map();
for(const p of founders){const list=bySite.get(p.site)||new Set();list.add(p.sex);bySite.set(p.site,list);}
if([...bySite.values()].some(group=>group.size!==1))throw new Error('founding groups must be separated by sex');
if(new Set(founders.map(p=>p.sex)).size!==2)throw new Error('the world must start with both female and male groups');
if(people.hutsList().length||people.tentsList().length)throw new Error('founders must not start with free shelters');
if(founders.some(p=>p.state!=='idle'))throw new Error('founders must begin by observing and deciding, not auto-building');

const citizen=(id,name,x,knowledge=[])=>({
  id,name,x,y:0,site:0,state:'idle',
  needs:{hunger:85,thirst:85,energy:85,warmth:85,health:100},
  traits:{curiosity:90,intelligence:85,creativity:80,memory:90,sociability:95,cooperation:90,caution:45,ambition:60},
  race:'human',knowledge,tool:'none',
});
const citizens=[citizen(1,'Ari',0),citizen(2,'Mira',1)];
const history=new SocialHistory();
for(let day=1;day<=90;day++)history.update(day,citizens);
const snapshot=history.snapshot();
if(!snapshot.minds.every(m=>m.thought&&m.nextStep))throw new Error('every NPC must expose a current thought and next step');
if(!snapshot.friendships.length)throw new Error('repeated face-to-face time should create friendships');
if(!snapshot.minds.some(m=>m.friends.length))throw new Error('friendship names should appear in individual minds');
const fire=snapshot.roadmap.find(step=>step.id==='fire');
if(!fire||fire.status!=='blocked'||!fire.detail.toLowerCase().includes('stone cutting'))throw new Error('the roadmap must explain the missing stone-cutting prerequisite for fire');
const learned=[citizen(1,'Ari',0,[{id:'stone-cutting',name:'Stone cutting',level:4,levelName:'Mastered'}]),citizen(2,'Mira',1)];
history.update(91,learned);
const fireReady=history.snapshot().roadmap.find(step=>step.id==='fire');
if(!fireReady||fireReady.status!=='ready')throw new Error('fire should become ready only after stone cutting reaches level 4');

console.log('PASS: first generation spawns as teenagers aged 13–17');
console.log('PASS: female and male founding groups occupy separate sites');
console.log('PASS: founders start without tents, houses or an assigned build task');
console.log('PASS: repeated social contact creates friendships and visible NPC thoughts');
console.log('PASS: development roadmap reports missing prerequisites and unlocks the next stage');