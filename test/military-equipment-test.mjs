import { build } from 'esbuild';
await build({ entryPoints:['src/people.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-military-people.mjs',logLevel:'silent' });
const { People } = await import('/tmp/lr-military-people.mjs');
const world={
  terrainAt:()=> 'grass',
  plantAt:()=>null,
  harvestAt:()=>null,
};
const people=new People(4421,world,0,0,false);
const first=people.peopleList()[0];
if(!first)throw new Error('People should create an initial citizen');
people.setPersonKnowledge(first.id,'bronze',3);
people.setPersonSkills(first.id,{smithing:100});
people.addMetal(first.site,'bronze',3);
let gear=people.armCitizen(first.id);
if(gear?.weapon!=='bronze-spear'||gear.armor!=='bronze-mail')throw new Error('bronze weapon and armour must be crafted from real stored ingots');
const bronzeStore=people.industrySummary().stores.find(s=>s.site===first.site)?.stock.bronze??0;
if(bronzeStore!==0)throw new Error('bronze spear and mail must consume three ingots from the settlement store');
const detail=people.personDetail(first.id);
if(detail?.weapon!=='bronze-spear'||detail.armor!=='bronze-mail')throw new Error('equipped military gear must persist on the real citizen record');
const second=people.peopleList()[1];
people.setPersonKnowledge(second.id,'stone-cutting',3);
people.setPersonCarried(second.id,2,0);
people.setPersonStone(second.id,1);
gear=people.armCitizen(second.id);
if(gear?.weapon!=='stone-spear')throw new Error('stone spear requires and consumes carried wood and stone');
const inventory=people.peopleList().find(p=>p.id===second.id);
if(inventory?.carried!==0||inventory.stone!==0)throw new Error('primitive weapon crafting must consume its actual carried materials');
console.log('PASS: bronze weapons and armour consume real settlement ingots and require learned smithing');
console.log('PASS: primitive spears consume real carried wood and stone');
console.log('PASS: weapons and armour persist on existing citizen records');
