import {rounds,columns,explainCustom,planText} from './engine.mjs'
const $=s=>document.querySelector(s)
const game=$('#game'), messages=$('#messages'), dialog=$('dialog')
const road=$('.road'), DRIVE=650
const still=matchMedia('(prefers-reduced-motion: reduce)')
const arrow=d=>`<svg class="arrow" viewBox="0 0 40 44" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`
const down=arrow('M15 0h10v24h13L20 44 2 24h13z'), ahead=arrow('M0 17h20V4l20 18-20 18V27H0z')
// Seen from above. Yours is the taxi.
const car='<svg viewBox="0 0 74 38" aria-hidden="true"><path fill="#14171a" d="M12 0h12v5H12zM50 0h12v5H50zM12 33h12v5H12zM50 33h12v5H50z"/><rect x="2" y="3" width="70" height="32" rx="10" fill="currentColor"/><path fill="#243642" d="M47 7q8 12 0 24l-8-3V10zM15 8q-5 11 0 22l7-3V11z"/><path fill="#fff" d="M68 7h3v7h-3zM68 24h3v7h-3z"/><rect class="roof" x="25" y="11" width="11" height="16" rx="2"/></svg>'
const pixels='M8 0h4v4h2v2h6v3h-2v2h-3v4h2v4h-4v-2h-2v-2H9v2H7v2H3v-4h2v-4H2V9H0V6h6V4h2Z'
const mark=(d,won)=>`<svg ${won?'':'class="empty" '}viewBox="0 0 20 19" aria-hidden="true"><path ${won?'fill="currentColor"':'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"'} d="${d}"/></svg>`
const painted='M10 .8l2.8 6 6.400.8-4.700 4.500 1.200 6.500L10 15.400l-5.700 3.200 1.200-6.500L.8 7.600l6.400-.8z'
const star=mark(painted,true), noStar=mark(painted)
let shortcuts=true,practice=false,order,record,worker,workerURL,ready=false,failed=false,timeout,index=0,selected=null,history=[],mode='pick',settling,picked=0,attempt
// A reload, or a phone that dropped the tab, resumes this run. Private windows may refuse storage.
// Raise the number whenever a round's options change, or old picks would point at new ones.
const SAVE='beat-the-planner-4', KEYS='beat-the-planner-keys'
const intact=run=>Array.isArray(run)&&run.length<=rounds.length&&run.every(({selected,pages})=>
  [0,1,2].includes(selected)&&Array.isArray(pages)&&pages.length===4&&pages.every(n=>Number.isSafeInteger(n)&&n>0))
try{
  const {run,own}=JSON.parse(sessionStorage.getItem(SAVE))
  if(intact(run))history=run
  if(history.length===rounds.length&&Number.isSafeInteger(own)&&own>0&&own<history[7].pages[0])record=own
}catch{}
try{shortcuts=!sessionStorage.getItem(KEYS)}catch{}
function save(){
  // One value, so a failed write leaves the last good state whole.
  try{sessionStorage.setItem(SAVE,JSON.stringify({run:history,own:record}))}catch{}
}
const starred=({selected,pages})=>pages[selected]===Math.min(...pages.slice(0,3))
const score=()=>history.filter(starred).length
const format=n=>n.toLocaleString('en-US')

function hud(screen){
  document.body.dataset.screen=screen
  $('#round').textContent=index===8?'Finish':(practice?'Practice ':'Round ')+(index+1)+' of 8'
  $('#score').innerHTML=star+`<span aria-label="${score()} ${score()===1?'star':'stars'}">${score()} / 8</span>`
  $('#progress').innerHTML=rounds.map((_,i)=>`<i class="${history[i]?(starred(history[i])?'hit':'miss'):i===index?'current':''}"></i>`).join('')
}
function focusHeading(){
  // The second tap of a double tap must not press what has just appeared under the finger.
  game.classList.add('settling');clearTimeout(settling)
  settling=setTimeout(()=>game.classList.remove('settling'),mode==='result'?700:400)
  // Closing a dialog hands the focus back to its button, so the heading takes it after that.
  if(dialog.open){dialog.addEventListener('close',focusHeading,{once:true});return}
  game.querySelector('h1').focus({preventScroll:true})
  if(window.scrollY>0)window.scrollTo(0,0)
}
function sql(query){
  const colored=query.replace(/'[^']*'|\b(SELECT|FROM|WHERE|ORDER BY|LIMIT|DESC|ASC|AND|NOT|count|sum|lower|\d+)\b|</g,
    s=>s==='<'?'&lt;':s.startsWith("'")?`<em>${s}</em>`:/^\d/.test(s)?`<strong>${s}</strong>`:`<b>${s}</b>`)
  return `<div class="sql board" role="group" aria-label="SQL query"><pre>${colored}</pre></div>`
}
function pick(loading){
  mode='pick';selected=null;messages.textContent='';hud('pick');delete road.dataset.lane
  const r=rounds[index], first=index===0&&!practice
  // A new card order each time. The full scan stays last.
  order=[0,1,2]
  for(let i=index>=6?1:2;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    ;[order[i],order[j]]=[order[j],order[i]]
  }
  game.innerHTML=`${first?`<div class="lead wrap"><h1 tabindex="-1">Can you pick a better index than PostgreSQL?</h1>
    <p>A real PostgreSQL 19 runs in this page. An index is its shortcut to the right rows. Pick the best one, eight times. In round 8, beat the planner, the part of Postgres that picks for you.</p></div>`:''}
    <div class="wrap pair"><div class="sign ask">${first?`<h2 class="task">${r.title}</h2>`:`<h1 tabindex="-1">${r.title}</h1>`}
    <p>${r.clue}</p></div>${sql(r.sql)}</div>
    <div class="wrap goal"><h2>${index>=6?'Pick a lane: an index or a full scan':'Pick a lane. Each one is an index'}</h2>
    <span>${index===7?'Beat the planner on page visits. Only the best pick earns a star.':index===6?'Match or beat Postgres on page visits. The best pick earns a star.':'Fewest page visits wins the star. A page is a block of data.'}</span></div>
    <div class="gantry wrap">${order.map(k=>r.keys[k]).map(([name,key],i)=>`<button class="pick sign">
      <kbd><i>Lane </i>${i+1}</kbd><span>${name}<code>${key?'('+key+')':'No index'}</code></span>${down}</button>`).join('')}</div>
    ${practice?'<div class="wrap"><button id="cancel" class="secondary">Back to score</button></div>':''}`
  if(practice)$('#cancel').onclick=finish
  game.querySelectorAll('.pick').forEach((button,i)=>button.onclick=()=>choose(i))
  if(!loading)focusHeading()
}
function choose(i){
  if(mode!=='pick'||failed)return
  mode='running';selected=order[i];picked=performance.now();road.dataset.lane=i
  // Every button, so a practice round cannot be left while its result is on the way.
  game.querySelectorAll('button').forEach(button=>button.disabled=true)
  game.querySelectorAll('.pick')[i].classList.add('chosen')
  if(ready)run()
  else messages.textContent='Choice locked in. Starting Postgres with 50,000 trips…'
}
function run(keys){
  if(!keys)messages.textContent='Running the query with each index…'
  timeout=setTimeout(problem,45000)
  worker.postMessage({index:keys?7:index,keys})
}
function inspect(plans,names,r,shown) {
  return `<details class="evidence"><summary>Inspect the execution plans</summary>
    <p>Postgres ran the query with each choice on its own, then with ${index>=6?'both indexes':'no index'}. “Not used” means it left the index alone and read the whole table in order, a sequential scan. Cost is the planner’s estimate, in its own units. Time varies from run to run. Only page visits count.</p>
    ${shown.map(i=>{
      const {plan,nodes,elapsed}=plans[i]
      const ddl=i===3&&index>=6?'Both indexes available':r.keys[i]?.[1]
        ?`CREATE INDEX ON crossings (${r.keys[i][1]});`:'No indexes available'
      return `<details><summary>${names[i]}: ${nodes.join(' → ')}</summary>
        <pre>${ddl}
Estimated cost  ${plan['Total Cost']}
Execution time  ${elapsed||'under 0.1'} ms
Page visits     ${plan['Shared Hit Blocks']} hits + ${plan['Shared Read Blocks']} reads</pre>
        <pre tabindex="0" aria-label="Execution plan for ${names[i]}"></pre></details>`
    }).join('')}</details>`
}
function finishRound(plans){
  const r=rounds[index], best=Math.min(...plans.slice(0,3).map(p=>p.pages))
  const winner=plans.findIndex(p=>p.pages===best)
  const won=plans[selected].pages===best, final=index===7
  const difference=plans[3].pages-plans[selected].pages
  if(!practice){history.push({selected,pages:plans.map(p=>p.pages)});save()}
  hud('result');messages.textContent=''
  const names=[...r.keys.map(k=>k[0]),index>=6?'Postgres, both indexes':'No index']
  const max=Math.max(...plans.map(p=>p.pages)), share=n=>(100*n/max).toFixed(2)+'%'
  const duel=difference>0?(won?'You beat the planner!':'Even reading the whole table beat the planner.'):difference===0?'You tied Postgres.':'Postgres wins.'
  const ignored=i=>r.keys[i]?.[1]&&plans[i].nodes.includes('Seq Scan')
  const heading=final?duel:index===6&&won?'You matched Postgres!':won?r.lesson:`<span>${format(plans[selected].pages)} visits.</span> <span>The best took ${format(best)}.</span>`
  const shown=[...order,3]
  const cost=i=>Math.round(plans[i].plan['Total Cost'])
  const notes=[...r.notes,index>=6?`It guessed a cost of ${cost(1)} for crossing time and ${cost(0)} for payment status, so it chose time.`:'']
  // Each car drives as far as its index had to read: a few visits are over at once, a thousand take a while.
  const bars=shown.map((i,lane)=>`<div class="bar ${i===selected?'mine':''} ${i===3?'rival':''} ${i<3&&plans[i].pages===best?'best':''}" style="--far:${share(plans[i].pages)};--table:${share(1000)};--duration:${200+1000*plans[i].pages/max}ms">
      <div class="sign name"><span>${names[i]}</span>${i===selected?'<em>You</em>':''}${i<3&&plans[i].pages===best?'<em>Best</em>':''}${ignored(i)?'<em>Not used</em>':''}</div>
      <div class="run"><div class="fill"></div><div class="mark">${lane?'':'<span class="flag">Whole table: 1,000 pages</span>'}</div>
      <div class="tip">${car}</div><b>${format(plans[i].pages)} visits</b></div>
      ${notes[i]&&i!==selected?`<small>${notes[i]}</small>`:''}
    </div>`).join('')
  const rival=index>=6?'Postgres':'with no index'
  const delta=difference===0?`As many visits as ${rival}`:`${format(Math.abs(difference))} ${difference>0?'fewer':'more'} visits than ${rival}`
  game.innerHTML=`<div class="wrap pair outcome"><div class="sign verdict ${won?'won':'lost'}">
    <div id="reward">${won?star:noStar}<span>${won?practice?'Express lane: best pick':'Express lane: 1 star':'Detour: no star'}</span></div>
    <h1 tabindex="-1" aria-describedby="reward">${heading}</h1>
    ${final&&won?`<div class="versus"><span><b>${format(best)}</b> you</span><span><b>${format(plans[3].pages)}</b> Postgres</span></div>`:''}</div>
    <div class="sign note">${won?`<p>${r.why}</p>`:`<p>You picked <b>${names[selected]}</b>. ${ignored(selected)?'Postgres left it unused and read the whole table. ':''}${r.notes[selected]}</p>
    <p><b>${names[winner]}</b> was best. ${r.why}</p>`}${practice?'<div class="aside">Practice run. Score unchanged.</div>':''}</div></div>
    <div class="chart"><h2 class="comparison wrap">${delta}</h2><div class="lanes">${bars}</div></div>
    <div class="go wrap"><button id="next" class="primary sign">${practice?'Back to score':final?'See score':'Next round'} ${ahead}</button></div>
    <div class="wrap">${sql(r.sql)}${inspect(plans,names,r,shown)}</div>`
  game.querySelectorAll('pre[tabindex]').forEach((pre,i)=>pre.textContent=planText(plans[shown[i]].plan))
  mode='result';focusHeading()
  $('#next').onclick=()=>{if(practice||final)finish();else {index++;pick()}}
}
function finish(){
  mode='end';index=8;practice=false;hud('end')
  const last=history[7], target=last.pages[0], yours=last.pages[last.selected], theirs=last.pages[3]
  const recap=()=>`I got ${score()} of 8 stars in Beat the Planner, a game where you pick each database index and a real PostgreSQL runs it in your browser. Final round: ${format(yours)} page visits for me, ${format(theirs)} for Postgres.${record?` My own index took ${record}.`:''}`
  const options=columns.map(c=>`<option>${c}</option>`).join('')
  const verdict=yours<theirs?'You beat Postgres':yours===theirs?'You tied Postgres':'Postgres won'
  game.innerHTML=`<div class="wrap pair"><div>
    <h1 class="final-score board" tabindex="-1"><span class="stars">${history.map(h=>mark(pixels,starred(h))).join('')}</span>${score()} of 8 stars</h1>
    <div class="sign note"><p class="final">${verdict} in the final round, ${format(yours)} page visits to ${format(theirs)}.</p>
    <p>Indexes are free in this game. In a real database they slow writes and take space: these run from 44 to 244 pages, beside a table of 1,000.</p>
    <div class="row"><button class="secondary" id="copy">Copy score</button>
    <button class="secondary" id="replay">Play again</button></div>
    <div id="copyStatus" role="status"></div></div></div>
    <form class="sign ask lab"><h2>One more: can you do it in 3?</h2>
    <p>The best index in round 8 took ${target} visits. Build your own from one or two columns. Order matters.</p>
    <div class="row"><label>First column<select id="first">${options}</select></label>
    <label>Then<select id="second"><option value="">None</option>${options}</select></label></div>
    <button class="primary sign">Run index ${ahead}</button><output></output></form></div>
    <section class="review wrap"><h2>Practice a round</h2>
    <p>Try another index without changing your score.</p>
    <div class="review-grid">${history.map((played,i)=>`<button class="review-round sign">
      <kbd>${i+1}</kbd><span>${rounds[i].title}</span><small class="${starred(played)?'won':''}">${starred(played)?star+'Best':'Retry'}</small></button>`).join('')}</div></section>`
  focusHeading()
  game.querySelectorAll('.review-round').forEach((button,i)=>{
    button.onclick=()=>{index=i;practice=true;pick()}
  })
  $('#replay').onclick=()=>{history=[];index=0;record=0
    try{sessionStorage.removeItem(SAVE)}catch{save()}
    pick()}
  $('#copy').onclick=async()=>{
    const status=$('#copyStatus')
    try{await navigator.clipboard.writeText(recap());status.textContent='Score copied.'}
    catch{status.innerHTML='Select and copy your score:<span></span>';status.lastChild.textContent=recap()}
  }
  $('.lab').onchange=()=>say('')
  $('.lab').onsubmit=e=>{
    e.preventDefault()
    if(mode!=='end'||failed)return
    if(!ready){say('Wait for Postgres to start, then try again.');return}
    const keys=[$('#first').value,$('#second').value].filter(Boolean)
    if(keys[0]===keys[1]){say('Choose different columns, or select None.');return}
    mode='lab';say('Running…')
    game.querySelectorAll('button:not(#copy),select').forEach(el=>el.disabled=true)
    run(keys)
  }
}
function say(text,better=false){
  $('output').textContent=text
  $('output').classList.toggle('better',better)
}
function releaseURL(){
  if(workerURL)URL.revokeObjectURL(workerURL)
  workerURL=null
}
function problem(){
  if(failed)return
  game.querySelectorAll('button:not(#copy),select').forEach(el=>el.disabled=true)
  if($('output'))say('')
  failed=true;attempt.abort();clearTimeout(timeout);worker?.terminate();releaseURL()
  game.classList.add('failed')
  $('#db').textContent='Postgres unavailable';$('#db').className=''
  messages.innerHTML='Postgres could not start or finish this round. Check your connection, close other tabs, then retry. <button class="secondary">Retry</button>'
  $('#messages button').onclick=()=>{
    game.classList.remove('failed')
    failed=false;messages.textContent='';$('#db').textContent='Loading Postgres…'
    if(mode==='result')index=practice?8:index+1
    if(index===8)finish();else pick()
    boot()
  }
  $('#messages button').focus()
}
// The single file carries the engine as text. The web version names files to fetch.
async function load(s,signal){
  if(!s.endsWith('.bin'))return decode(s)
  const reply=await fetch(s,{signal})
  if(!reply.ok)throw Error(s+' '+reply.status)
  return new Uint8Array(await reply.arrayBuffer())
}
function decode(s){
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s)
  const raw=atob(s),bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  return bytes
}
async function boot(){
  ready=false
  // Once an attempt has failed, its downloads stop and nothing it still sends counts.
  const {signal}=attempt=new AbortController
  timeout=setTimeout(problem,180000)
  try{
    const [code,...assets]=await Promise.all(JSON.parse($('#assets').textContent).map(s=>load(s,signal)))
    if(signal.aborted)return
    clearTimeout(timeout)
    $('#db').textContent='Starting Postgres…'
    workerURL=URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
    worker=new Worker(workerURL)
    worker.onerror=e=>{ console.error(e.message,e.lineno,e.colno);problem() }
    worker.onmessage=({data})=>{
      if(signal.aborted)return
      clearTimeout(timeout)
      if(data.error){problem();return}
      if(data.ready){
        releaseURL()
        ready=true;$('#db').textContent='Postgres ready, 50,000 trips';$('#db').className='ready'
        if(mode==='running')run()
        if(mode==='end')say('')
      }else if(mode==='running'){
        // The answer waits until the taxi has reached its lane.
        setTimeout(()=>{if(!signal.aborted)finishRound(data.plans)},still.matches?0:Math.max(0,DRIVE-(performance.now()-picked)))
      }
      else if(mode==='lab'){
        const [p]=data.plans
        const diff=history[7].pages[0]-p.pages
        const change=diff===0?'tied with the best single index':format(Math.abs(diff))+(diff>0?' fewer':' more')+' than the best pick in round 8'
        if(diff>0){record=Math.min(record||p.pages,p.pages);save()}
        say(`${format(p.pages)} page visits, ${change}${p.pages===3?', the lowest any index here can do':''}. ${explainCustom(p)} ${p.nodes.join(' → ')}`,diff>0)
        game.querySelectorAll('button,select').forEach(el=>el.disabled=false)
        mode='end';$('.lab button').focus()
      }
    }
    timeout=setTimeout(problem,60000)
    worker.postMessage({assets},assets.map(a=>a.buffer))
  }catch(error){if(!signal.aborted){console.error(error);problem()}}
}
function explain(scoring){
  $('#info').innerHTML=scoring?`<h2 id="dialogTitle">How scoring works</h2>
    <p>A page is an 8 KB block of data. We count every visit, including repeated visits and pages already in memory. Fewer visits means less work by this measure, though it can still take longer.</p>
    <p>PostgreSQL 19 runs each plan in your browser, through PGlite. Each car drives as far as its page count. Shorter is better. We add shared hits and reads from EXPLAIN ANALYZE after a warm-up. Building the index is free in this game.</p>
    <p>Rounds 1–6 compare against no index. In rounds 7 and 8, you can choose a full table scan. Postgres has both indexes and can also skip them. The lowest count earns a star. Practice never changes the score.</p>
    <details><summary>Software and font licenses</summary><p>PGlite 0.6.4, PostgreSQL 19, Overpass, Overpass Mono and Doto</p></details>`:
    `<h2 id="dialogTitle">How to play</h2>
    <p>You run a toll bridge with 50,000 trips in its log. Each round asks a question about them.</p>
    <ol><li><b>Pick an index.</b> It is a sorted list, like the index of a book. A plate index groups trips by license plate. A time index puts them in date order. Tap one, or press 1, 2 or 3.</li>
    <li><b>Watch Postgres run it.</b> Each car drives as far as the pages its index visited. A page is a block of data, so a short drive is better.</li>
    <li><b>Win the star</b> with the fewest page visits. In the last round, beat the planner, the part of Postgres that normally picks the index.</li></ol>
    <label class="shortcut"><input type="checkbox" id="shortcuts" ${shortcuts?'checked':''}> Enable number shortcuts (1–3)</label>`
  if(scoring)$('#info details').append($('#licenses').content.cloneNode(true))
  else $('#shortcuts').onchange=e=>{
    shortcuts=e.target.checked
    try{sessionStorage.setItem(KEYS,shortcuts?'':'off')}catch{}
  }
  dialog.showModal()
}
$('#help').onclick=()=>explain(false)
$('#about').onclick=()=>explain(true)
document.addEventListener('keydown',e=>{
  if(shortcuts&&!dialog.open&&!e.repeat&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&/^[123]$/.test(e.key))choose(Number(e.key)-1)
})
if(history.length>=rounds.length)finish()
else{index=history.length;pick(true)}
// This script sits above the engine in the file, so round 1 is playable while the rest downloads.
addEventListener('DOMContentLoaded',()=>requestAnimationFrame(()=>requestAnimationFrame(boot)))
