import { build } from 'esbuild';
await build({ entryPoints:['src/people.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-book-learning.mjs',logLevel:'silent' });
const { People } = await import('/tmp/lr-book-learning.mjs');
const world={terrainAt:()=> 'grass',plantAt:()=>null,harvestAt:()=>null};
const people=new People(7341,world,0,0,false);
const reader=people.peopleList()[0];
people.setPersonTraits(reader.id,{intelligence:95,creativity:95,memory:95});
people.setPersonSkills(reader.id,{toolmaking:500});
let result=people.studyFromBook(reader.id,'farming',reader.site);
if(result?.status!=='observed'||result.level!==1)throw new Error('first reading should expose an unknown recorded topic');
for(let i=0;i<6&&people.personDetail(reader.id).knowledge.find(k=>k.id==='farming')?.level<3;i++){
  result=people.studyFromBook(reader.id,'farming',reader.site);
}
let level=people.personDetail(reader.id).knowledge.find(k=>k.id==='farming')?.level??0;
if(level<3)throw new Error('repeated study should allow the reader to experiment and discover the book topic');
result=people.studyFromBook(reader.id,'farming',reader.site);
level=people.personDetail(reader.id).knowledge.find(k=>k.id==='farming')?.level??0;
if(level!==4||result?.status!=='practiced')throw new Error('studying a discovered topic should improve it through the normal practice system');
people.studyFromBook(reader.id,'farming',reader.site);
result=people.studyFromBook(reader.id,'farming',reader.site);
level=people.personDetail(reader.id).knowledge.find(k=>k.id==='farming')?.level??0;
if(level!==5)throw new Error('continued study should be able to master the recorded knowledge');
const blocked=people.studyFromBook(reader.id,'fire',reader.site);
if(blocked?.status!=='blocked')throw new Error('book study must respect real discovery prerequisites');
const away=people.studyFromBook(reader.id,'farming',reader.site+1);
if(away?.status!=='blocked')throw new Error('a reader must be in the book’s settlement');
console.log('PASS: reading a book moves an actual citizen from observation to discovery and mastery');
console.log('PASS: book learning respects settlement location and technology prerequisites');
