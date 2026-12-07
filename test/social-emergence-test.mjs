import { build } from 'esbuild';
await build({entryPoints:['src/social.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-social-emergence.mjs',logLevel:'silent'});
const {SocialHistory}=await import('/tmp/lr-social-emergence.mjs');
const make=(id,name,x,hunger,thirst)=>({
  id,name,x,y:0,site:0,state:'idle',
  needs:{hunger,thirst,energy:90,warmth:90,health:100},
  traits:{curiosity:90,intelligence:85,creativity:80,memory:95,sociability:90,cooperation:90,caution:30,ambition:70},
  race:'human',knowledge:[],tool:'none',
});
// Two nearby groups repeatedly communicate about different needs.
// This lets the test verify that shared words emerge from use, not a population-count unlock.
const citizens=[
  make(1,'Ari',0,90,10),make(2,'Mira',1,90,10),make(3,'Tomas',2,90,10),
  make(4,'Nia',10,10,90),make(5,'Eli',11,10,90),make(6,'Sana',12,10,90),
];
const history=new SocialHistory();
let snapshot;
for(let day=1;day<=90;day++)snapshot=history.update(day,citizens);
snapshot=history.snapshot();
if(snapshot.conversations.length<12)throw new Error('nearby residents should develop repeated conversations');
if(snapshot.culture==='gesture')throw new Error('shared language should emerge only after repeated successful communication');
if(!snapshot.vocabulary.some(w=>w.id==='water'&&w.speakers.length>=3))throw new Error('water word should be shared by repeated speakers');
if(!snapshot.vocabulary.some(w=>w.id==='food'&&w.speakers.length>=3))throw new Error('food word should be shared by repeated speakers');
if(snapshot.memories.length!==6||snapshot.memories.some(m=>!m.items.length))throw new Error('each resident should retain personal memories');
if(!snapshot.communityPlans.length)throw new Error('groups should formulate shared plans');
if(!snapshot.communityPlans.some(p=>p.phase==='agreed'))throw new Error('a group should be able to reach agreement after several discussion days');
if(!snapshot.chronicle.some(e=>e.title.includes('Shared words emerge')))throw new Error('language emergence should be recorded in the chronicle');
console.log('PASS: language emerges from repeated conversations and shared vocabulary');
console.log('PASS: memories are retained per person');
console.log('PASS: groups discuss and agree on multi-day community plans');
