import { build } from 'esbuild';
await build({ entryPoints:['src/society.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-society-test.mjs',logLevel:'silent' });
const { Society } = await import('/tmp/lr-society-test.mjs');
const traits={ambition:65,cooperation:72,sociability:78,intelligence:66,memory:70};
function run(seed){
  const society=new Society(seed);
  let nextId=1000;
  const people=Array.from({length:40},(_,i)=>({
    id:i,name:`Citizen${i}`,site:i<18?0:i<36?1:2,x:i<18?0:i<36?1000:240,y:0,ageDays:25*120+i,sex:i%2===0?'female':'male',
    motherId:null,fatherId:null,state:'idle',needs:{hunger:75,thirst:75,energy:80,warmth:80,health:100},
    traits:{...traits,ambition:traits.ambition+(i%5)},tool:i%3===0?'iron':i%2===0?'stone':'none',weapon:i%4===0?'iron-spear':i%3===0?'stone-spear':'none',armor:i%5===0?'bronze-mail':'none',rations:i%4,
    knowledge:i%4===0?[{id:'farming',level:3}]:[],
  }));
  const settlements=[{x:0,y:0,name:'First Vale',population:18},{x:1000,y:0,name:'Far Meadow',population:18},{x:3000,y:0,name:'New Outpost',population:4}];
  for(let day=1;day<=600;day++){
    for(const p of people)p.ageDays++;
    if(day===200){settlements[2].x=240;for(const p of people.filter(p=>p.site===2)){p.x=240;}}
    society.update(day,people,settlements,(motherId,fatherId,birthDay)=>{
      const mother=people.find(p=>p.id===motherId),father=people.find(p=>p.id===fatherId);
      const child={id:nextId++,name:`Child${nextId}`,site:mother.site,x:mother.x,y:mother.y,ageDays:0,
        sex:nextId%2===0?'female':'male',motherId,fatherId,state:'idle',
        needs:{hunger:80,thirst:80,energy:90,warmth:85,health:100},traits:{...traits}};
      people.push(child);return child;
    });
  }
  const snap=society.snapshot();
  if(snap.families.length<10)throw new Error('adult pairs should form family records');
  if(snap.kingdoms.length!==2)throw new Error('two populous distant settlements should form two kingdoms');
  if(snap.births<1)throw new Error('healthy families should produce children over a long run');
  if(!snap.relationships.some(r=>r.status==='married'))throw new Error('courtships should become recorded marriages');
  if(!snap.relationships.every(r=>r.affection>=0&&r.affection<=100&&r.trust>=0&&r.trust<=100))throw new Error('relationship affection and trust must remain bounded');
  const saved=society.serialize();
  const restored=new Society(seed);
  restored.restore(saved,new Set(people.map(p=>p.id)),600);
  if(JSON.stringify(restored.snapshot().relationships)!==JSON.stringify(snap.relationships))throw new Error('relationship histories must survive save and restore');
  if(!snap.kingdoms.every(k=>k.leaderId>=0&&k.population>=18))throw new Error('kingdom leadership/census incomplete');
  if(!snap.kingdoms.some(k=>k.sites.includes(2)&&k.territorySites.includes(2)))throw new Error('a growing realm should absorb a nearby populated outpost');
  const outpostRealm=snap.kingdoms.find(k=>k.sites.includes(2));
  if(!outpostRealm||society.territoryAt(240,0,settlements)!==outpostRealm.id)throw new Error('the political map must assign owned coordinates to their kingdom');
  if(society.territoryAt(5000,5000,settlements)!==null)throw new Error('unclaimed land outside every realm radius must stay unowned');
  if(!snap.kingdoms.some(k=>k.culture==='Harvest tradition'))throw new Error('kingdom culture should reflect discoveries known by its people');
  if(!snap.kingdoms.some(k=>k.territorySites.includes(2))||!snap.kingdoms.some(k=>k.sites.length>1))throw new Error('territory should include an outpost absorbed after the realm was founded');
  if(!snap.kingdoms.every(k=>k.army>0&&k.armyStrength>0&&k.levyIds.length===k.army))throw new Error('citizen levies should track actual tool-holding people');
  if(!snap.kingdoms.every(k=>k.levyIds.every(id=>people.some(p=>p.id===id))))throw new Error('levy membership must reference real citizens, not spawned units');
  if(!snap.kingdoms.every(k=>k.training>0&&k.readiness>0&&k.companies.length>0))throw new Error('levy members should train and organise into real-citizen companies');
  if(!snap.kingdoms.every(k=>k.companies.every(co=>co.memberIds.length>=2&&co.memberIds.every(id=>k.levyIds.includes(id)))))throw new Error('company rosters must be formed from the kingdom levy');
  const orderable=snap.kingdoms[0].companies[0];
  if(!society.orderCompany(orderable.id,44,52))throw new Error('a real company should accept a world-map rally order');
  const ordered=society.snapshot().kingdoms[0].companies.find(co=>co.id===orderable.id);
  if(ordered?.target?.x!==44||ordered.target.y!==52||ordered.status!=='marching')throw new Error('company orders should persist with marching status');
  if(!society.recallCompany(orderable.id))throw new Error('a company should accept recall');
  const recalled=society.snapshot().kingdoms[0].companies.find(co=>co.id===orderable.id);
  if(recalled?.target!==null||recalled.status!=='idle')throw new Error('recall should clear the company rally point');
  if(!snap.kingdoms.every(k=>k.weaponed>0&&k.armoured>0))throw new Error('military readiness should count actual citizen weapons and armour');
  if(!snap.kingdoms.every(k=>k.companies.every(co=>co.rations===co.memberIds.reduce((n,id)=>n+(people.find(p=>p.id===id)?.rations??0),0)&&co.supply>=0&&co.supply<=100)))throw new Error('company supply must reflect carried rations on its actual members');
  if(!snap.families.some(f=>f.members.some(m=>m.role==='child')))throw new Error('children must be recorded in family lineages');
  const formerLeader=snap.kingdoms[0].leaderId;
  const withoutLeader=people.filter(p=>p.id!==formerLeader);
  society.update(601,withoutLeader,settlements,()=>null);
  if(society.snapshot().deaths!==1)throw new Error('a deceased family member must be recorded exactly once');
  if(!society.snapshot().events.some(e=>e.kind==='succession'))throw new Error('a realm must record a succession when its leader dies');
  if(!society.snapshot().kingdoms.some(k=>k.succession.length>1))throw new Error('succession history should retain the new ruler');
  return snap;
}
function runConflict(seed){
  const society=new Society(seed);
  let nextId=5000,damageCalls=0;
  const people=Array.from({length:36},(_,i)=>({
    id:i,name:`Guard${i}`,site:i<18?0:1,x:i<18?0:250,y:0,ageDays:25*120,sex:i%2===0?'female':'male',
    motherId:null,fatherId:null,state:'idle',needs:{hunger:20,thirst:70,energy:80,warmth:80,health:100},
    traits:{...traits},tool:'iron',weapon:'bronze-spear',armor:'bronze-mail',knowledge:[],
  }));
  const settlements=[{x:0,y:0,name:'Border North',population:18},{x:250,y:0,name:'Border South',population:18}];
  for(let day=1;day<=1800;day++){
    society.update(day,people,settlements,()=>null,(id,damage)=>{
      const p=people.find(q=>q.id===id);if(!p)return null;
      damageCalls++;p.needs.health=Math.max(0,p.needs.health-damage);
      return p.needs.health===0?'fallen':'wounded';
    });
  }
  const snap=society.snapshot();
  if(snap.kingdoms.length!==2)throw new Error('nearby independent settlements should remain separate realms');
  if(!snap.events.some(e=>e.title.includes('border battle')))throw new Error('persistent border tension should eventually produce a real battle');
  if(damageCalls===0)throw new Error('border battles must apply injuries to actual citizen IDs');
  return {snap,damageCalls};
}
const conflict=runConflict(9152);
const a=run(7788),b=run(7788);
if(JSON.stringify(a)!==JSON.stringify(b))throw new Error('same seed and day sequence must produce identical family and kingdom histories');
console.log('PASS: compatible adults form persistent family lineages');
console.log('PASS: children are born and recorded with both parents');
console.log('PASS: settlements form kingdoms with leaders and populations');
console.log('PASS: nearby outposts enter a growing realm and territory expands');
console.log('PASS: citizen levies are grounded in existing adult tool holders');
console.log('PASS: levy members train and form companies from actual citizens');
console.log('PASS: companies accept persistent map rally orders and recall');
console.log('PASS: weapon and armour counts reflect real equipment on levy members');
console.log('PASS: ruling-family succession is recorded when a leader dies');
console.log('PASS: family deaths are retained without double-counting');
console.log('PASS: same seed and daily inputs produce identical society history');
// Empty Island — the challenge and the empire: a rival
// whose leadership clearly exceeds the sitting leader's
// takes the throne once a month, and a realm of 80+ people
// across 4+ settlements becomes an empire.
{
  const society = new Society(4242);
  const mkTraits = (ambition) => ({ ambition, cooperation: 72, sociability: 78, intelligence: 66, memory: 70 });
  const people = [];
  for (let site = 0; site < 4; site++) {
    for (let i = 0; i < 25; i++) {
      const id = site * 100 + i;
      people.push({ id, name: `Citizen${id}`, site, x: site * 10, y: 0, ageDays: 25 * 120, sex: i % 2 === 0 ? 'female' : 'male',
        motherId: null, fatherId: null, state: 'idle', needs: { hunger: 75, thirst: 75, energy: 80, warmth: 80, health: 100 },
        traits: mkTraits(50 + (i % 5)), tool: 'stone', weapon: 'none', armor: 'none', rations: 2, knowledge: [] });
    }
  }
  const settlements = [
    { x: 0, y: 0, name: 'First Vale', population: 25 },
    { x: 10, y: 0, name: 'Second Vale', population: 25 },
    { x: 0, y: 10, name: 'Third Vale', population: 25 },
    { x: 10, y: 10, name: 'Fourth Vale', population: 25 },
  ];
  for (let day = 1; day <= 60; day++) society.update(day, people, settlements, () => null);
  const snap = society.snapshot();
  if (snap.kingdoms.length !== 1) throw new Error(`four close settlements should form one realm, got ${snap.kingdoms.length}`);
  const realm = snap.kingdoms[0];
  if (realm.population < 80) throw new Error(`the realm should hold 80+ people, got ${realm.population}`);
  if (realm.sites.length < 4) throw new Error(`the realm should hold 4 settlements, got ${realm.sites.length}`);
  if (realm.government !== 'empire') throw new Error(`a realm of 80+ across 4 settlements should be an empire, got ${realm.government}`);
  if (!snap.events.some((e) => e.kind === 'empire')) throw new Error('the empire must be chronicled');
  // The challenge: raise a rival's ambition far above the
  // sitting leader's, then run to the next monthly check.
  const leader = people.find((p) => p.id === realm.leaderId);
  const rival = people.find((p) => p.id !== realm.leaderId && p.site === realm.capitalSite);
  if (!leader || !rival) throw new Error('the realm needs a leader and a rival');
  leader.traits = mkTraits(10);
  rival.traits = mkTraits(95);
  const oldLeader = realm.leaderId;
  for (let day = 61; day <= 90; day++) society.update(day, people, settlements, () => null);
  const after = society.snapshot();
  const challenged = after.kingdoms[0];
  if (challenged.leaderId === oldLeader) throw new Error('a rival outshining the leader by 10+ should take the throne');
  if (!after.events.some((e) => e.kind === 'challenge')) throw new Error('the challenge must be chronicled');
  if (challenged.leaderId !== rival.id) throw new Error(`the challenger should rule, got leader ${challenged.leaderId}`);
}
console.log('PASS: a rival who outshines the leader takes the throne in a recorded challenge');
console.log('PASS: a realm of 80+ people across 4 settlements becomes a chronicled empire');
console.log('PASS: nearby independent kingdoms develop border wars and battles injure actual levy members');
// Specieon — settlement divergence: settlements cut off
// from each other drift apart, name their own dialect,
// and diverge in knowledge; contact resets the clock.
{
  const society = new Society(4242);
  const mkTraits = () => ({ ambition: 65, cooperation: 72, sociability: 78, intelligence: 66, memory: 70 });
  const people = [];
  for (let site = 0; site < 2; site++) {
    for (let i = 0; i < 10; i++) {
      const id = site * 100 + i;
      people.push({ id, name: `Citizen${id}`, site, x: site * 1000, y: 0, ageDays: 25 * 120, sex: i % 2 === 0 ? 'female' : 'male',
        motherId: null, fatherId: null, state: 'idle', needs: { hunger: 75, thirst: 75, energy: 80, warmth: 80, health: 100 },
        traits: mkTraits(), tool: 'stone', weapon: 'none', armor: 'none', rations: 2,
        knowledge: site === 0 ? [{ id: 'farming', level: 3 }] : [{ id: 'mining', level: 3 }] });
    }
  }
  const settlements = [
    { x: 0, y: 0, name: 'First Vale', population: 10 },
    { x: 1000, y: 0, name: 'Far Meadow', population: 10 },
  ];
  // 400 days with no contact at all: both sites diverge
  // past the dialect threshold and name their own speech.
  for (let day = 1; day <= 400; day++) society.update(day, people, settlements, () => null);
  if (society.divergence(0, 1, 400) < 0.99) throw new Error(`two settlements with no contact for 400 days should be fully diverged, got ${society.divergence(0, 1, 400)}`);
  if (society.divergence(0, 1, 100) < 0.27 || society.divergence(0, 1, 100) > 0.28) throw new Error(`divergence should grow at one year per full split, got ${society.divergence(0, 1, 100)} at day 100`);
  const dialects = society.dialectsMap();
  if (dialects.size !== 2) throw new Error(`both cut-off settlements should name a dialect, got ${dialects.size}`);
  if (![...dialects.values()].every((d) => d.includes('First Vale') || d.includes('Far Meadow'))) throw new Error('dialect names should carry their settlement name');
  if (!society.snapshot().events.some((e) => e.kind === 'divergence')) throw new Error('the dialect split must be chronicled');
  // Knowledge: the two sites know different things, and
  // the measurement says so.
  if (society.knowledgeDivergence(0, 1) < 0.99) throw new Error(`sites that know different discoveries should diverge in knowledge, got ${society.knowledgeDivergence(0, 1)}`);
  // Contact resets the clock: a traveller arrives on day 400.
  society.noteContact(0, 1, 400);
  if (society.divergence(0, 1, 400) !== 0) throw new Error('contact should reset divergence to zero');
  if (society.divergence(0, 1, 580) < 0.49 || society.divergence(0, 1, 580) > 0.51) throw new Error(`divergence should regrow after contact, got ${society.divergence(0, 1, 580)} at day 580`);
  // Dialects stay after contact — a split does not un-split.
  if (society.dialectsMap().size !== 2) throw new Error('dialects must survive resumed contact');
  // Save/restore keeps dialects and contact history.
  const saved = society.serialize();
  const restored = new Society(4242);
  restored.restore(saved, new Set(people.map((p) => p.id)), 580);
  if (restored.dialectsMap().size !== 2) throw new Error('dialects must survive save and restore');
  if (restored.divergence(0, 1, 580) < 0.49) throw new Error('contact history must survive save and restore');
  // Determinism: same seed, same days, same dialects.
  const society2 = new Society(4242);
  for (let day = 1; day <= 400; day++) society2.update(day, people, settlements, () => null);
  if (JSON.stringify([...society2.dialectsMap().entries()]) !== JSON.stringify([...dialects.entries()])) throw new Error('dialect naming must be deterministic per seed');
}
console.log('PASS: isolated settlements diverge, name dialects, and diverge in knowledge; contact resets the clock');
