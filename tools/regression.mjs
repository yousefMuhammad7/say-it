// Say It regression: solved stays solved, questions never repeat same day.
// Run: npm i playwright-core && node tools/regression.mjs
// Chromium path: CHROMIUM=/path/to/chrome-headless-shell (optional)
import http from 'http';import fs from 'fs';import path from 'path';
import {fileURLToPath} from 'url';
let chromium;
try{({chromium}=await import('playwright-core'))}
catch{({chromium}=await import('/tmp/qtest/node_modules/playwright-core/lib/server/registry/index.js').catch(()=>({})))}
if(!chromium){try{({chromium}=await import('/tmp/qtest/node_modules/playwright-core/index.mjs'))}catch{}}
if(!chromium)throw new Error('Install playwright-core first: npm i playwright-core');
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..');
const mime={'.html':'text/html','.json':'application/json','.js':'text/javascript','.png':'image/png'};
const server=http.createServer((req,res)=>{
  let f=path.join(root,decodeURIComponent(req.url.split('?')[0]));
  if(req.url==='/'||req.url.startsWith('/index'))f=path.join(root,'index.html');
  fs.readFile(f,(e,d)=>{if(e){res.writeHead(404);res.end()}else{
    res.writeHead(200,{'content-type':mime[path.extname(f)]||'application/octet-stream'});res.end(d)}})});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}/index.html`;
const exe=process.env.CHROMIUM||'/home/hatch/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
const browser=await chromium.launch({executablePath:exe,args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:412,height:915}});
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
const assert=(c,m)=>{if(!c)throw new Error('ASSERT: '+m)};
const ev=(f,a)=>page.evaluate(f,a);
const dismiss=async()=>{await page.waitForTimeout(400);
  await ev(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()))};
await page.goto(url);await page.waitForTimeout(700);await dismiss();
const out={};
// 1) bank counts
out.counts=await ev(()=>qCounts());
assert(out.counts.total===10135,'total questions');
// 2) diversity: 10 consecutive sessions x24, all answered correctly
out.diversity=await ev(()=>{
  const ids=[],types={},topics={},levels={},words=new Set();
  for(let s=0;s<10;s++){
    const batch=qPick({surface:'practice',count:24,types:EX_KINDS,lv:currentStation().lv,
      pack:currentStation().pack,seed:today+':diversity:'+s});
    for(const id of batch){const q=qBuild(id);ids.push(id);words.add(qParse(id).key.toLowerCase());
      types[q.type]=(types[q.type]||0)+1;topics[q.topic]=(topics[q.topic]||0)+1;
      levels[q.lv]=(levels[q.lv]||0)+1;s===0?qRecord(q,true,q.answer,'practice'):(S.q[today]=S.q[today]||{},S.q[today][id]={ok:true,pick:q.answer,at:Date.now()},qMarkSeen(id,'practice'))}
  }
  return{n:ids.length,unique:new Set(ids).size,words:words.size,types,topics,levels};
});
assert(out.diversity.unique===240,'no repeated question in 10 sessions');
assert(out.diversity.words===240,'no repeated word same day');
const tc=Object.values(out.diversity.types);
assert(Math.max(...tc)-Math.min(...tc)<=16,'balanced types '+JSON.stringify(out.diversity.types));
// 3) scheduled review: wrong yesterday -> different shape today; correct -> spaced
out.review=await ev(()=>{
  const y=new Date(Date.now()-864e5).toISOString().slice(0,10);
  S.q[y]=S.q[y]||{};S.q[y]['blank:exhausted']={ok:false,pick:'x',at:1};
  S.q[y]['meaning:figure out']={ok:true,pick:'x',at:1};save();
  const picks=qPick({surface:'practice',count:50,types:EX_KINDS,seed:'review-test'});
  return{sameShapeWrong:picks.includes('blank:exhausted'),
    correctTooSoon:picks.some(id=>qParse(id).key==='figure out'),
    wrongWordOtherShape:picks.some(id=>qParse(id).key==='exhausted')};
});
assert(!out.review.sameShapeWrong,'wrong question never repeats same shape');
assert(!out.review.correctTooSoon,'correct word waits for spaced review');
// fresh state for persistence
await ev(()=>{localStorage.clear()});await page.reload();await page.waitForTimeout(700);await dismiss();
// 4) Finish it: solve -> refresh -> still solved
const fin=await ev(()=>{const q=dailyFinishQ();return{id:q.id,answer:q.answer}});
await page.locator('#guessOpts button',{hasText:fin.answer}).first().click();
await page.waitForTimeout(200);await page.reload();await page.waitForTimeout(700);await dismiss();
out.finish=await ev(()=>({solved:S.daily[today].finishIt.solved,
  tag:document.getElementById('guessTag').textContent}));
assert(out.finish.solved,'finish stays solved after refresh');
// 5) every question type in Practice: answer -> refresh -> result kept, no double count
out.types={};
for(const type of ['blank','meaning','listen','order','write','slang','trap']){
  await ev(t=>{const id=qPick({surface:'practice',count:1,types:[t],seed:'type:'+t+Date.now()})[0];
    S.qSurfaces.practice={date:today,ids:[id],i:0,results:{}};save();go('words');exNext()},type);
  await page.waitForTimeout(150);
  await ev(()=>{const s=qSurface('practice'),q=qBuild(s.ids[s.i]);
    if(q.options)[...document.querySelectorAll('#exBox .opts button')]
      .find(b=>b.textContent===q.answer).click();
    else if(q.input==='write'){document.getElementById('exBoxInput').value=
      'I use '+q.x.w+' in my real life every day.';qWriteCheck('exBox',q.id,'practice')}
    else if(q.input==='order'){qBuilt.practice=q.answer.split(/\s+/)
      .map(w=>q.words.indexOf(w));qOrderCheck('exBox',q.id,'practice')}});
  await page.waitForTimeout(150);
  const before=await ev(()=>exRight);  await page.reload();await page.waitForTimeout(600);
  out.types[type]=await ev(()=>{const s=qSurface('practice');
    return{kept:!!s.results[s.ids[s.i]]&&s.results[s.ids[s.i]].ok,exRight}});
  assert(out.types[type].kept,type+' result kept after refresh');
  assert(out.types[type].exRight===before,type+' not counted twice');
}
// usage type with Arabic shown
await ev(()=>{if(!S.ar)toggleArabic();
  const id=qPick({surface:'practice',count:1,types:['usage'],seed:'usage'+Date.now()})[0];
  S.qSurfaces.practice={date:today,ids:[id],i:0,results:{}};save();go('words');exNext()});
await page.waitForTimeout(200);
await ev(()=>{const s=qSurface('practice'),q=qBuild(s.ids[s.i]);
  [...document.querySelectorAll('#exBox .opts button')].find(b=>b.textContent===q.answer).click()});
await page.reload();await page.waitForTimeout(600);
out.types.usage=await ev(()=>{const s=qSurface('practice');
  return{kept:!!s.results[s.ids[s.i]]}});
assert(out.types.usage.kept,'usage kept');
// 6) surfaces: challenge/station/check/story/read persist
out.surfaces=await ev(()=>{
  startQChallenge();openStation(1);startStationQuestions();stationCheck();
  renderStoryQuestions();go('talk');openRead(0);
  return{challenge:qSurface('challenge').ids.length,station:qSurface('station1').ids.length,
    check:qSurface('check').ids.length,story:qSurface('story1').ids.length,
    read:qSurface('read0').ids.length}});
assert(Object.values(out.surfaces).join()=== '5,10,10,3,3','surface sizes');
await page.reload();await page.waitForTimeout(700);await dismiss();
out.surfacesAfterReload=await ev(()=>({challenge:qSurface('challenge').ids.length,
  station:qSurface('station1').ids.length,check:qSurface('check').ids.length}));
assert(out.surfacesAfterReload.challenge===5,'surfaces persist');
// 7) other exercises persist
out.other=await ev(()=>{
  trapNext();const trap=S.trapIdx;
  openStation(1);stationDrill(document.querySelector('#stOpts button'),station().drill.a);
  document.getElementById('storyWrite').value='Yesterday I trained hard because I felt strong.';
  storyWriteCheck();
  document.getElementById('stSay').value='Yesterday I went to the gym and I felt great.';
  stationSay();shadowNext();
  return{trap,grammar:S.path[1].grammar,storyWrite:!!S.storyWrite[1],
    say:!!S.path[1].sayText,shadow:!!S.shadowItem};
});
await page.reload();await page.waitForTimeout(700);await dismiss();
out.otherAfterReload=await ev(()=>{openStation(1);return{trap:S.trapIdx,grammar:S.path[1].grammar,
  storyWrite:document.getElementById('storyWrite').value,say:S.path[1].sayText,
  shadow:!!S.shadowItem,arabic:S.ar}});
assert(out.otherAfterReload.grammar&&out.otherAfterReload.storyWrite,'other exercises persist');
// 8) approved word card + Words session + one-motion nav + button alignment
const heroRow=await ev(()=>[...document.querySelector('.hero .acts').children].map(b=>{const r=b.getBoundingClientRect();return{h:r.height,c:r.top+r.height/2}}));
await ev(()=>go('words'));await page.waitForTimeout(650);
out.card=await ev(()=>{
  const hero=[...document.querySelector('.hero .acts').children]
    .map(b=>{const r=b.getBoundingClientRect();return{h:r.height,c:r.top+r.height/2}});
  const cards=[...document.querySelectorAll('#sessionWords .flipcard')];
  const rects=cards.map(c=>c.getBoundingClientRect());
  const first=sessionItems()[0];
  const st=cardState(first.w);st.own='I use '+first.w+' today.';st.updatedAt=Date.now();save();
  return{session:cards.length,keys:S.wordsSession.keys,
    guess:document.querySelector('#sessionWords').textContent.includes('خمّن'),
    iconOnly:[...document.querySelectorAll('#sessionWords .acts button,#sessionWords .faceacts button,#sessionWords .gradebtns button')]
      .every(b=>!b.textContent.trim()),
    gapH:+(rects[1].left-rects[0].right).toFixed(2),
    gapV:+(rects[2].top-rects[0].bottom).toFixed(2),
    heroH:0,heroC:0,
    navTransition:getComputedStyle(document.querySelector('#nav .navshell')).transitionProperty,
    ripples:document.querySelectorAll('#nav .ripple').length,
    ownSaved:!!cardState(first.w).own};
});
out.card.heroH=Math.max(...heroRow.map(x=>x.h))-Math.min(...heroRow.map(x=>x.h));out.card.heroC=Math.max(...heroRow.map(x=>x.c))-Math.min(...heroRow.map(x=>x.c));assert(out.card.session===6&&!out.card.guess&&out.card.iconOnly,'card/session shape');
assert(Math.abs(out.card.gapH-14)<0.7&&Math.abs(out.card.gapV-14)<0.7,'card gaps 14/14');
assert(out.card.heroH<1.5&&out.card.heroC<1.5,'hero button row aligned');
assert(out.card.navTransition==='transform, opacity'&&out.card.ripples===0,'nav one motion');
const oldSessionKeys=out.card.keys;
await page.reload();await page.waitForTimeout(700);await dismiss();
out.cardAfterReload=await ev(()=>({keys:S.wordsSession.keys,
  overlap:S.wordsSession.keys.some(k=>false)}));
assert(!out.cardAfterReload.keys.some(k=>oldSessionKeys.includes(k)),'fresh session on reopen');

// 9) improved home: cardless loop fractional progress + small Finish it, hint explanation
await ev(()=>{go('today');window.scrollTo(0,0)});
await page.waitForTimeout(300);
out.home=await ev(()=>{
  S.activity[today]={spokenSec:90,reviews:1,words:1};S.mine={};
  S.mine['__due1']={ar:'',ex:'',addedAt:Date.now(),stage:0,dueAt:0};
  S.mine['__due2']={ar:'',ex:'',addedAt:Date.now(),stage:0,dueAt:0};
  S.mine['__due3']={ar:'',ex:'',addedAt:Date.now(),stage:0,dueAt:0};
  paintLoop();
  const loop=document.querySelector('#page-today .loop'),cs=getComputedStyle(loop);
  const card=document.getElementById('guessCard');
  return{progress:loop.dataset.progress,bg:cs.backgroundColor,border:cs.borderTopWidth,
    shadow:cs.boxShadow,cardH:card.getBoundingClientRect().height,
    ring:!!document.querySelector('#page-today .qring,#page-today [class*=ring]')&&
      document.querySelector('#page-today').textContent.includes('1/4')};
});
assert(out.home.progress==='100,50,25','loop fractional progress '+out.home.progress);
assert(out.home.bg==='rgba(0, 0, 0, 0)'&&out.home.border==='0px','loop has no card');
await ev(()=>{newFinishQ(true)});
await page.waitForTimeout(250);
const fin2=await ev(()=>{const q=dailyFinishQ();
  return{answer:q.answer,options:q.options,h:document.getElementById('guessCard').getBoundingClientRect().height}});
await page.locator('#guessHint').click();await page.waitForTimeout(150);
out.hint=await ev(()=>({msg:document.getElementById('guessMsg').textContent,
  saved:S.daily[today].finishIt.hint}));
assert(out.hint.saved&&out.hint.msg.startsWith('💡')&&
  !out.hint.msg.toLowerCase().includes(fin2.answer.toLowerCase()),'hint is explanation, not answer/letter');
const wrongOpt=fin2.options.find(o=>o!==fin2.answer);
await page.locator('#guessOpts button',{hasText:wrongOpt}).first().click();
await page.waitForTimeout(200);
out.guessWrong=await ev(()=>({msg:document.getElementById('guessMsg').textContent,
  blank:document.querySelector('#guessCard .blank').textContent,
  h:document.getElementById('guessCard').getBoundingClientRect().height}));
await page.locator('#guessOpts button',{hasText:fin2.answer}).first().click();
await page.waitForTimeout(250);
out.guessSolved=await ev(()=>({solved:S.daily[today].finishIt.solved,
  solvedToday:S.daily[today].finishIt.solvedToday,
  score:document.getElementById('guessScore').textContent,
  msg:document.getElementById('guessMsg').textContent,
  h:document.getElementById('guessCard').getBoundingClientRect().height,
  opts:[...document.querySelectorAll('#guessOpts button')].map(b=>b.getBoundingClientRect().height)}));
assert(out.guessSolved.solved&&out.guessSolved.solvedToday>=1,'finish solvedToday saved');
assert(Math.abs(out.guessSolved.h-fin2.h)<2,'guess card fixed height '+fin2.h+'->'+out.guessSolved.h);
assert(Math.max(...out.guessSolved.opts)-Math.min(...out.guessSolved.opts)<1,'guess options equal height');
await page.reload();await page.waitForTimeout(700);await dismiss();
out.homeAfterReload=await ev(()=>({solved:S.daily[today].finishIt.solved,
  hint:S.daily[today].finishIt.hint,score:document.getElementById('guessScore').textContent}));
assert(out.homeAfterReload.solved&&out.homeAfterReload.hint,'home finish state survives refresh');

// concept: home hub, Talk accordion, reading choices/article/long read persist
out.concept=await ev(()=>({
 home:!!document.getElementById('cxHome'),
 chips:document.querySelectorAll('#cxWordChips button').length,
 article:document.querySelector('.articleRow h3').textContent,
 reads:CXREADS.length,
 types:[...new Set(CXREADS.map(r=>r.type))].sort().join(','),
 longWords:CXREADS.find(r=>r.id==='walking').sections.reduce((n,x)=>n+x[1].split(/\s+/).length,0)}));
assert(out.concept.home&&out.concept.chips===6,'home hub with 6 fresh words');
assert(out.concept.reads===13&&out.concept.types==='article,news,story','reading choices 13');
assert(out.concept.longWords>1000,'long read over 1000 words '+out.concept.longWords);
await ev(()=>{go('talk')});await page.waitForTimeout(300);
out.talk=await ev(()=>({headers:document.querySelectorAll('#page-talk .secin').length,
 open:[...document.querySelectorAll('#page-talk .secin.open')].map(e=>e.id)}));
assert(out.talk.headers===6&&out.talk.open.length===1,'talk one section open');
await ev(()=>{document.getElementById('secShadow').click()});await page.waitForTimeout(300);
out.talk2=await ev(()=>[...document.querySelectorAll('#page-talk .secin.open')].map(e=>e.id));
assert(out.talk2.join()==='secShadow','talk accordion switches section');
await ev(()=>{cxOpenReads('news');cxToggleFilters();cxSetFilter('topic','Tech')});await page.waitForTimeout(250);
out.readFilter=await ev(()=>({cards:document.querySelectorAll('.readCard').length,
 count:document.getElementById('readsCount').textContent}));
assert(out.readFilter.cards===1,'news Tech filter gives 1 read');
await ev(()=>{cxOpenRead('sleep','cxreads')});await page.waitForTimeout(300);
await ev(()=>{const b=document.querySelector('#artWordsList .wrow .wacts button:last-child');b.click();
 cxQAns(document.querySelectorAll('#artQopts button')[cxCur.quiz[0].a],cxCur.quiz[0].a)});
await page.waitForTimeout(250);
out.articleState=await ev(()=>({saved:S.cxReads.sleep.saved,mine:!!S.mine.recall}));
assert(out.articleState.saved.includes('recall')&&out.articleState.mine,'article word saved to Mine');
await ev(()=>{cxOpenRead('walking','today');cxLongDonePart(0);cxLongDonePart(1)});
await page.waitForTimeout(400);await page.reload();await page.waitForTimeout(700);await dismiss();
await ev(()=>{cxOpenRead('walking','today')});await page.waitForTimeout(300);
out.longResume=await ev(()=>({parts:document.querySelectorAll('.longPart').length,
 resume:document.getElementById('resumeBar').textContent,
 done:S.cxReads.walking.doneParts,part:S.cxReads.walking.part}));
assert(out.longResume.parts===6&&out.longResume.done.length===2&&out.longResume.part===2
 &&out.longResume.resume.includes('Part 3'),'long read place survives refresh');
await ev(()=>{go('today')});await page.waitForTimeout(250);


out.errors=errors;assert(!errors.length,'no page errors: '+errors.join('; '));
console.log(JSON.stringify(out,null,2));
await browser.close();server.close();
console.log('REGRESSION OK');
