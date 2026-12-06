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
const marchers=new People(8831,world,0,0,false);
marchers.enabled=true;
const marcher=marchers.peopleList()[0];
if(!marchers.orderPersonTo(marcher.id,8,8))throw new Error('a real citizen should pathfind to a company rally point');
for(let i=0;i<24;i++)marchers.update(1,2,1,720);
const arrived=marchers.peopleList().find(p=>p.id===marcher.id);
if(arrived?.x!==8||arrived.y!==8||arrived.state!=='guard')throw new Error('a marching citizen should physically reach and hold the ordered garrison post');
if(!marchers.clearMilitaryPost(marcher.id))throw new Error('a garrisoned citizen should be releasable');
const released=marchers.peopleList().find(p=>p.id===marcher.id);
if(released?.militaryPost!==null||released.state!=='idle')throw new Error('recall should release the citizen back to normal life');
console.log('PASS: ordered citizens physically pathfind to a garrison and can be recalled');
