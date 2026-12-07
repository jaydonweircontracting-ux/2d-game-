import { build } from 'esbuild';
await build({ entryPoints:['src/civic.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-civic-project.mjs',logLevel:'silent' });
const { advanceCivicDeliberation } = await import('/tmp/lr-civic-project.mjs');

const residents = Array.from({length:6},(_,id)=>({
  id,name:`Citizen ${id}`,
  traits:{cooperation:80,intelligence:80,ambition:80,curiosity:80,strength:50},
}));
const proposal={phase:'proposed',createdDay:1,deliberationDays:0,lastDeliberationDay:0,
  meetingIds:residents.map(p=>p.id),votesFor:0,votesAgainst:0,workerIds:[]};
if(advanceCivicDeliberation(proposal,1,residents)!=='pending')throw new Error('proposal must not pass on its first meeting day');
if(advanceCivicDeliberation(proposal,1,residents)!=='pending'||proposal.deliberationDays!==1)throw new Error('a proposal must advance only once per game-day');
if(advanceCivicDeliberation(proposal,2,residents)!=='pending')throw new Error('proposal must remain under discussion on day two');
if(advanceCivicDeliberation(proposal,3,residents)!=='approved')throw new Error('three days and a majority should approve the proposal');
if(proposal.votesFor!==6||proposal.votesAgainst!==0)throw new Error('meeting votes should be recorded');
const rejected={...proposal,phase:'proposed',deliberationDays:0,lastDeliberationDay:0,votesFor:0,votesAgainst:0};
const divided=residents.map(p=>({...p,traits:{...p.traits,cooperation:0,intelligence:0,ambition:0,curiosity:0}}));
let result='pending';
for(let day=1;day<=7;day++)result=advanceCivicDeliberation(rejected,day,divided);
if(result!=='rejected')throw new Error('a proposal without majority must be rejected after seven days');
console.log('PASS: civic proposals require three distinct days of deliberation and a recorded majority');
console.log('PASS: repeated same-day updates do not accelerate deliberation');
console.log('PASS: proposals without a majority are rejected after seven days');
