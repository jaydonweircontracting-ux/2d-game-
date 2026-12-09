import { build } from 'esbuild';
await build({ entryPoints:['src/social.ts'],bundle:true,format:'esm',outfile:'/tmp/lr-social-library.mjs',logLevel:'silent' });
const { SocialHistory } = await import('/tmp/lr-social-library.mjs');
const social=new SocialHistory();
const names=['Ada','Bram','Cora','Dane'];
const knowledge=[
  [{id:'fire',name:'Fire',level:3,levelName:'discovered'}],
  [{id:'farming',name:'Farming',level:3,levelName:'discovered'}],
  [{id:'stone-cutting',name:'Stone cutting',level:3,levelName:'discovered'}],
  [{id:'cooking',name:'Cooking',level:3,levelName:'discovered'}],
];
const citizens=names.map((name,i)=>({
  id:i,name,x:i,y:0,site:0,siteName:'First Camp',state:'idle',
  needs:{hunger:80,thirst:80,energy:80,warmth:80,health:100},
  traits:{curiosity:80,intelligence:75,creativity:70,memory:90,sociability:80,cooperation:80,caution:40,ambition:65},
  knowledge:knowledge[i],
}));
const events=Array.from({length:10},(_,i)=>({title:`Recorded event ${i+1}`,detail:`The community experienced event ${i+1} and remembered it.`}));
let snap=social.update(1,citizens,events);
if(!['writing','bookmaking'].includes(snap.culture))throw new Error('a community with discoveries and a long chronicle should develop writing and bookmaking');
if(snap.books.length<1)throw new Error('the community should produce a written history book');
const book=snap.books[0];
if(book.pages.length!==6||!book.author||!book.title)throw new Error('books should contain six authored historical pages');
if(!['fire','farming','stone-cutting','cooking'].every(id=>book.knowledgeIds.includes(id)))throw new Error('written books should reference the real discoveries known when they were written');
const title=book.title;
snap.books[0].pages[0]='tampered';
snap.books[0].knowledgeIds[0]='tampered';
if(social.snapshot().books[0].pages[0]==='tampered'||social.snapshot().books[0].knowledgeIds[0]==='tampered')throw new Error('library snapshots must not mutate the underlying book record or its knowledge index');
const later=social.update(2,citizens,[{title:'A new season',detail:'The weather changed and the people adapted.'}]);
if(later.books[0].title!==title)throw new Error('recorded books should persist across later social updates');
console.log('PASS: learned discoveries and events unlock writing and create a real six-page history book');
console.log('PASS: book records persist and library snapshots are isolated copies');

// — Social persistence: books, the discovery register,
// rumours, chronicle, friendships and daily minds survive
// a serialize→restore round trip, and old saves without
// the layer migrate cleanly. —
const saved=social.serialize();
if(saved.version!==1||!Array.isArray(saved.books)||!Array.isArray(saved.discoveries)||!Array.isArray(saved.rumours))throw new Error('serialize must produce a versioned save with books, discoveries and rumours');
const restored=new SocialHistory();
restored.restore(saved);
const before=social.snapshot();
const after=restored.snapshot();
if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('social serialize→restore must preserve discoveries, rumours, books, chronicle, friendships, minds and culture exactly');
console.log('PASS: books, discovery register, rumours and chronicle survive a serialize→restore round trip identical');
// Continuing after a restore must not duplicate the
// records: the same discoveries stay recorded once, and
// the original book (by id — two books may share a
// generated title) appears exactly once.
const continued=restored.update(3,citizens);
if(continued.discoveries.length!==after.discoveries.length)throw new Error('restored discoveries must not duplicate on the next daily update');
if(continued.books.filter(b=>b.id===saved.books[0].id).length!==1)throw new Error('the restored book must appear exactly once after the next daily update');
console.log('PASS: restored social state continues without duplicating discoveries or books');
// Migration: a missing, null, empty or unknown-version
// save starts the layer fresh and empty — old saves
// written before this layer was persisted still load.
for(const bad of [undefined,null,{},{version:99}]) {
  const migrated=new SocialHistory();
  migrated.restore(bad);
  const s=migrated.snapshot();
  if(s.discoveries.length||s.rumours.length||s.books.length||s.chronicle.length||s.minds.length||s.friendships.length||s.culture!=='gesture')throw new Error('missing or unknown-version social saves must migrate to a fresh empty layer');
}
console.log('PASS: old saves without the social layer migrate cleanly to an empty layer');
// Restore must not alias the save: mutating the
// restored layer leaves the saved payload untouched.
restored.recordEvent(4,0,'A later event','Something happened after the restore.');
if(saved.chronicle.length!==before.chronicle.length)throw new Error('restoring must deep-copy: later events must not leak into the saved payload');
console.log('PASS: restore deep-copies the save instead of aliasing it');
