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
