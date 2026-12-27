// One named check per behaviour. Each opens its own page and all of them run, so one failure hides nothing.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync,readdirSync,mkdirSync,statSync} from 'node:fs'
import {freemem} from 'node:os'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {rounds} from '../src/engine.mjs'
const path=process.argv[2]||'Beat the Planner.html', shots='.cache/shots/'
mkdirSync(shots,{recursive:true})
const file=pathToFileURL(path).href, html=readFileSync(path)
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
const best=[1,0,2,1,0,2,1,0]
async function openPage(pages,options={},url=file,before){
  const context=await browser.newContext({viewport:{width:1440,height:900},offline:url===file,...options})
  pages.push(context)
  const p=await context.newPage()
  p.setDefaultTimeout(20000)
  await p.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{async writeText(v){window.copied=v}}}))
  await p.addInitScript(()=>{Math.random=()=>.999}) // cards stay in source order
  if(before)await p.addInitScript(before)
  await p.goto(url,{waitUntil:url===file?'load':'commit'})
  return p
}
const phone={viewport:{width:360,height:800},hasTouch:true,isMobile:true}
const answer=async(p,k)=>{await p.keyboard.press(String(k+1));await p.waitForSelector('#next')}
async function play(p,picks){
  for(const [i,k] of picks.entries()){await answer(p,k);if(i<picks.length-1)await p.click('#next')}
}
// Resume a perfect run after n rounds. check.mjs plays whole games by hand.
const counts=JSON.parse(readFileSync('test/expected.json','utf8'))
async function resume(p,n){
  await p.evaluate(run=>sessionStorage.setItem('beat-the-planner-4',JSON.stringify({run,own:0})),best.slice(0,n).map((selected,i)=>({selected,pages:counts[i]})))
  await p.reload()
}
async function lab(p,first,second=''){
  await p.waitForSelector('#db.ready')
  await p.selectOption('#first',first);await p.selectOption('#second',second)
  await p.click('.lab button')
  await p.waitForFunction(()=>document.querySelector('output').textContent.includes('visits'))
  return p.innerText('output')
}
// The web version, as a static host serves it. onEngine decides what happens to each database file.
async function host(onEngine,use){
  // Only files the build wrote, whatever the request asks for.
  const files=new Map(readdirSync('site').map(f=>['/'+f,readFileSync('site/'+f)]))
  files.set('/',files.get('/index.html'))
  const server=createServer(async(req,res)=>{
    const name=req.url.slice(1), found=files.get(req.url)
    const verdict=name.endsWith('.bin')&&await onEngine(name,res)
    if(verdict==='held')return
    if(verdict)return res.writeHead(503).end()
    res.writeHead(found?200:404,{'content-type':req.url==='/'?'text/html; charset=utf-8':'application/octet-stream'})
    res.end(found)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  try{await use(`http://127.0.0.1:${server.address().port}/`)}finally{server.closeAllConnections();server.close()}
}
// Notes when the engine answers. With window.crash set, the engine dies right after
// its answer. This timer is set before the game's own, so it always fires before the result, on a slow computer too.
const fragile=()=>{const Real=Worker
  window.Worker=class extends Real{constructor(...a){super(...a);this.addEventListener('message',({data})=>{
    if(!data.plans)return
    window.replied=performance.now()
    if(window.crash){window.crash=false;setTimeout(()=>this.dispatchEvent(new ErrorEvent('error',{message:'planted'})),0)}
  })}}
}
const tests={
  async 'an engine that dies during the drive leaves a retry that works'(pages){
    const p=await openPage(pages,{},file,fragile), errors=[];p.on('pageerror',e=>errors.push(e.message))
    const die=async()=>{await p.waitForSelector('#db.ready');await p.evaluate(()=>{window.crash=true});await p.keyboard.press('1');await p.waitForSelector('#messages button')}
    await die();await p.waitForTimeout(900)
    assert.equal(await p.locator('#next').count(),0,'a dead engine still gave a result');assert(await p.locator('#messages button').isVisible())
    await p.click('#messages button');await die()
    // Retry and a new pick at once: only the new engine may answer it.
    await p.evaluate(()=>{document.querySelector('#messages button').click();document.querySelectorAll('.pick')[1].click()})
    await p.waitForTimeout(700);assert(await p.locator('#db.ready').count()||!await p.locator('#next').count(),'the old answer scored the new pick')
    await p.waitForSelector('#next');assert.match(await p.innerText('.mine'),/License plate[\s\S]*10 visits/);assert.match(await p.innerText('#score'),/1 \/ 8/)
    assert.deepEqual(errors,[])
  },
  async 'a failed download stops the others before it tries again'(pages){
    let broken=true;const open=new Set
    await host((name,res)=>{
      if(!broken)return false
      if(name.startsWith('trips'))return new Promise(r=>setTimeout(()=>r(true),300))
      open.add(name);res.on('close',()=>open.delete(name));res.writeHead(200);res.write('x'.repeat(100));return 'held'
    },async url=>{
      const p=await openPage(pages,{},url);await p.waitForSelector('#messages button')
      await p.waitForTimeout(300);assert.deepEqual([...open],[],'still downloading')
      broken=false;await p.click('#messages button');await p.waitForSelector('#db.ready')
    })
  },
  async 'a result that arrives behind a dialog takes the focus once it closes'(pages){
    const p=await openPage(pages,phone);await resume(p,1);await p.waitForSelector('#db.ready')
    await p.focus('#about');await p.keyboard.press('1');await p.keyboard.press('Enter')
    await p.waitForSelector('dialog[open]');await p.waitForSelector('#next',{state:'attached'});await p.keyboard.press('Escape')
    await p.waitForFunction(()=>document.activeElement.tagName==='H1',null,{timeout:3000})
    const b=await p.locator('h1').boundingBox();assert(b.y>=0&&b.y<700,'heading at '+b.y)
  },
  async 'the chart keeps its roads and counts when the page is zoomed'(pages){
    for(const width of [800,1280]){
      const p=await openPage(pages,{viewport:{width,height:600},reducedMotion:'reduce'});await p.waitForSelector('#db.ready');await answer(p,0)
      await p.evaluate(()=>{document.documentElement.style.zoom='200%'})
      const got=await p.evaluate(()=>[...document.querySelectorAll('.run')].map(r=>[r.getBoundingClientRect().width,r.querySelector('b').getBoundingClientRect().right]))
      for(const [w,right] of got){assert(w>width*.4,width+': a road is '+Math.round(w)+' px');assert(right<=width,width+': a count ends at '+Math.round(right))}
    }
  },
  async 'keyboard focus is never hidden under the fixed button'(pages){
    const p=await openPage(pages,{viewport:{width:360,height:640},reducedMotion:'reduce'});await p.waitForSelector('#db.ready');await answer(p,0)
    await p.evaluate(()=>{for(const d of document.querySelectorAll('details'))d.open=true})
    const seen=new Set
    for(let i=0;i<14;i++){
      await p.keyboard.press('Tab');await p.waitForTimeout(40)
      const f=await p.evaluate(()=>{const e=document.activeElement,b=e.getBoundingClientRect(),g=document.querySelector('.go').getBoundingClientRect();return {name:e.id||e.textContent.slice(0,30),inside:!!e.closest('.go')||e===document.body,top:b.top,limit:g.top}})
      seen.add(f.name);if(!f.inside)assert(f.top>=-1&&f.top<f.limit-10,f.name+' at '+Math.round(f.top)+' of '+Math.round(f.limit))
    }
    assert(seen.has('about')&&seen.size>6,[...seen].join('|'))
  },
  async 'the web version is a small page that plays round 1 while the database downloads'(pages){
    assert(statSync('site/index.html').size<1e6,'the page is '+statSync('site/index.html').size+' bytes')
    let release;const held=new Promise(r=>release=r)
    await host(()=>held,async url=>{
      const p=await openPage(pages,{},url)
      await p.waitForSelector('.pick',{timeout:5000});await p.keyboard.press('2')
      assert.match(await p.innerText('#messages'),/locked in/);assert.match(await p.innerText('#db'),/Loading/)
      release();await p.waitForSelector('#next');assert.match(await p.innerText('#score'),/1 \/ 8/)
    })
  },
  async 'a failed database download offers a retry that works'(pages){
    let broken=true
    await host(()=>broken,async url=>{
      const p=await openPage(pages,{},url)
      await p.waitForSelector('#messages button');broken=false
      await p.click('#messages button');await p.waitForSelector('#db.ready')
      await p.waitForTimeout(450);await answer(p,1);assert.match(await p.innerText('#score'),/1 \/ 8/)
    })
  },
  async 'a shared link has a title, a picture and an address'(){
    const head=readFileSync('site/index.html','utf8').slice(0,4000), tag=n=>head.match(new RegExp('"(?:og:|twitter:)?'+n+'" content="([^"]+)"'))?.[1]
    for(const n of ['og:title','og:description','og:url','og:image','og:image:alt','twitter:card'])assert(head.includes('"'+n+'"'),n)
    const png=readFileSync('site/share.png');assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1200,630])
    assert(tag('image').startsWith('https://')&&tag('image').endsWith('/share.png'));assert(png.length<1e6)
  },
  async 'first screen says a real database runs here and what the planner is'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(), text=await p.innerText('main')
    assert.match(text,/real PostgreSQL 19/i);assert.match(text,/planner/i)
    assert.match(await p.innerText('h1'),/PostgreSQL/)
    assert.match(await p.innerText('footer'),/Taha/);assert.match(await p.innerText('footer'),/made-up/)
    const maker=await p.locator('footer p').boundingBox();assert(maker.y+maker.height<=900,'maker line ends at '+Math.round(maker.y+maker.height))
    assert.equal(await p.evaluate(()=>document.activeElement===document.body),true,'focus jumped past the introduction')
    assert(await p.locator('meta[name=description]').count()&&await p.locator('link[rel=icon]').count())
    await p.screenshot({path:shots+'first-desktop.png'})
  },
  async 'first screen fits its three options on a 360x800 phone'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(phone)
    await p.screenshot({path:shots+'first-phone.png'})
    const box=await p.locator('.pick').last().boundingBox()
    assert(box.y+box.height<=800,'last option ends at '+Math.round(box.y+box.height))
  },
  async 'a double tap on Next round never answers the next round'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(phone)
    await p.locator('.pick').first().tap()
    await p.waitForSelector('#next')
    await p.waitForFunction(()=>{const b=document.querySelector('#next').getBoundingClientRect();return document.elementFromPoint(b.x+20,b.y+20)?.id==='next'})
    await p.locator('#next').scrollIntoViewIfNeeded()
    const b=await p.locator('#next').boundingBox(), at=[b.x+30,b.y+b.height/2]
    await p.touchscreen.tap(...at);await p.touchscreen.tap(...at)
    await p.waitForFunction(()=>/2 of 8/.test(document.querySelector('#round').textContent))
    // Long enough for a wrongly accepted pick to disable the options.
    await p.waitForTimeout(300)
    assert.equal(await p.locator('.pick:disabled,.outcome').count(),0,'round 2 was answered by the second tap')
    await p.locator('.pick').first().tap()
    await p.waitForSelector('#next')
  },
  async 'an impatient second tap never skips the finale result'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(phone);await resume(p,7)
    for(const gap of [250,500,750]){
      // Practice replays the finale from the end screen after the first pass.
      const pick=p.locator('.pick').nth(1)
      await pick.tap({trial:true})
      const b=await pick.boundingBox(), at=[b.x+b.width/3,b.y+b.height/2]
      await p.touchscreen.tap(...at);await p.waitForTimeout(gap);await p.touchscreen.tap(...at)
      await p.waitForSelector('#next')
      assert.equal(await p.locator('.outcome').count(),1,'result skipped at '+gap+' ms')
      await p.locator('#next').tap()
      await p.locator('.review-round').last().tap()
    }
  },
  async 'the query stays beside its explanation'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await answer(p,1)
    assert(await p.locator('pre',{hasText:'LIMIT 10'}).first().isVisible())
    await p.waitForTimeout(1000);await p.screenshot({path:shots+'result-desktop.png'})
  },
  async 'an unused index is labelled on its bar'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await answer(p,1)
    assert.match(await p.locator('.bar').first().innerText(),/not used/i)
    assert.doesNotMatch(await p.locator('.bar').nth(1).innerText(),/not used/i)
  },
  async 'the plan reads like EXPLAIN text'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await answer(p,1)
    await p.locator('.evidence>summary').click()
    await p.locator('.evidence details summary').nth(1).click()
    const plan=await p.locator('.evidence pre[tabindex]').nth(1).innerText()
    assert.match(plan,/^Limit  \(cost=/);assert.match(plan,/Index Cond: \(plate = /);assert.match(plan,/Buffers: shared hit=/)
    assert.doesNotMatch(plan,/"Node Type"/);assert(plan.split('\n').length<30)
    await p.screenshot({path:shots+'plans-desktop.png',fullPage:true})
  },
  async 'a round without a star does not look like a success'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(), colour=()=>p.locator('#reward svg').first().evaluate(n=>getComputedStyle(n).color)
    await answer(p,0);const lost=await colour()
    await p.click('#next');await answer(p,0)
    assert.notEqual(lost,await colour(),'no star has the colour of a star')
    const fill=()=>p.locator('#reward path').getAttribute('fill'), won=await fill()
    await p.click('#next');await answer(p,0)
    assert.notEqual(await fill(),won,'no star differs from a star by colour only')
    const [hit,miss]=await p.evaluate(()=>['hit','miss'].map(c=>{
      const i=document.createElement('i');i.className=c;document.querySelector('#progress').append(i)
      return getComputedStyle(i).borderTopWidth}))
    assert.notEqual(hit,miss,'a missed round differs from a won one by colour only')
  },
  async 'the finale says why Postgres guessed wrong and shows its estimates'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,7);await answer(p,2)
    const text=await p.innerText('#game')
    assert.match(text,/spread evenly/);assert.match(text,/\b23\b[\s\S]*\b217\b/)
    assert.doesNotMatch(text,/repeated visits/);assert.match(text,/981/)
    assert.match(await p.innerText('.outcome'),/no star/i)
    await p.waitForTimeout(1000);await p.screenshot({path:shots+'finale-desktop.png'})
  },
  async 'the finish line shows a star for each round, filled where it was won'(pages){
    const p=await openPage(pages);await resume(p,8)
    const row=()=>p.locator('.stars path').evaluateAll(n=>n.map(e=>e.getAttribute('fill')!=='none'))
    assert.deepEqual(await row(),Array(8).fill(true))
    await p.click('#replay');await play(p,[0,0,2,1,0,2,1,1]);await p.click('#next')
    assert.deepEqual(await row(),[false,true,true,true,true,true,true,false])
    assert.equal((await p.innerText('h1')).trim(),'6 of 8 stars')
  },
  async 'on a phone the next button is always in reach and hides nothing'(pages){
    const p=await openPage(pages,phone)
    for(let i=0;i<8;i++){
      await resume(p,i);await p.locator('.pick').nth((best[i]+1)%3).tap();await p.waitForSelector('#next')
      const b=await p.locator('#next').boundingBox()
      assert(b.y>=0&&b.y+b.height<=800,'round '+(i+1)+': button ends at '+Math.round(b.y+b.height))
      await p.evaluate(()=>scrollTo(0,document.body.scrollHeight))
      const [last,next]=await Promise.all(['footer p','#next'].map(q=>p.locator(q).boundingBox()))
      assert(last.y+last.height<=next.y,'round '+(i+1)+': the button covers the last line')
    }
  },
  async 'stars are the only score'(pages){
    const p=await openPage(pages);await resume(p,8)
    const other=/\/\s*10\b|out of 10|\bpoints\b/i
    assert.equal((await p.innerText('h1')).trim(),'8 of 8 stars')
    assert.doesNotMatch(await p.innerText('body'),other)
    await p.click('#copy');await p.waitForFunction(()=>window.copied)
    assert.doesNotMatch(await p.evaluate(()=>window.copied),other)
    await p.click('#about');assert.doesNotMatch(await p.innerText('#info'),other)
  },
  async 'the end screen mentions what an index costs and the share text explains itself'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,8)
    assert.match(await p.innerText('#game'),/slows? (down )?writes/i)
    await p.click('#copy');await p.waitForFunction(()=>window.copied)
    const copied=await p.evaluate(()=>window.copied)
    assert.match(copied,/1,116/);assert.match(copied,/database index/);assert.match(copied,/8 of 8 stars/)
    const seen=[], colour=()=>p.locator('output').evaluate(n=>getComputedStyle(n).color)
    await p.click('#copy');await p.waitForFunction(()=>window.copied);assert.doesNotMatch(await p.evaluate(()=>window.copied),/my own index/i)
    assert.match(await lab(p,'paid','crossed_at'),/lowest/);const better=await colour()
    await p.selectOption('#second','paid');await p.click('.lab button')
    assert.match(await p.innerText('output'),/different columns/);assert.notEqual(await colour(),better,'an error looks like success')
    await lab(p,'paid','plate');assert.notEqual(await colour(),better,'worse than the target looks like success')
    for(const k of [['paid'],['paid','plate'],['crossed_at'],['crossed_at','paid'],['vehicle','paid']])seen.push(await lab(p,...k))
    for(const [i,reason] of [/from 20 pages/,/keeps jumping/,/in time order/,/inside the index/,/each value of the first column/].entries())assert.match(seen[i],reason)
    await p.click('#copy');assert.match(await p.evaluate(()=>window.copied),/my own index took 3/i)
    await p.screenshot({path:shots+'end-desktop.png',fullPage:true})
  },
  async 'every losing option explains itself, whatever you pick'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open(phone)
    for(const k of best){
      await answer(p,k)
      const notes=await p.locator('.bar small').allInnerTexts()
      assert(notes.length>=2&&notes.every(n=>n.length>15),notes.join('|'))
      await p.waitForFunction(()=>!document.querySelector('.settling'))
      await p.screenshot({path:shots+'result-phone-'+(await p.innerText('#round')).match(/\d/)[0]+'.png',fullPage:true})
      await p.click('#next')
    }
    // Losing the finale still says why payment status wins.
    await resume(p,7);await answer(p,1)
    assert.match(await p.innerText('.outcome'),/payment index goes straight/)
  },
  async 'cards are shuffled and still score by what they are'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await p.addInitScript(()=>{Math.random=()=>0});await p.reload()
    assert.notEqual((await p.locator('.pick code').allInnerTexts()).join(),'(crossed_at),(plate),(crossed_at, plate)')
    await p.locator('.pick',{hasText:'(plate)'}).click();await p.waitForSelector('#next')
    assert.match(await p.innerText('#score'),/1 \/ 8/);assert.match(await p.locator('.mine').innerText(),/License plate[\s\S]*10 visits/)
    // Name, visits, reason, plan label and plan must all belong to the option shown at that place.
    const together=async(round,shown,picked)=>{
      const {keys,notes}=rounds[round]
      for(const [place,k] of shown.entries()){
        const bar=await p.locator('.bar').nth(place).innerText(), panel=p.locator('.evidence details').nth(place)
        assert(bar.startsWith(keys[k][0]+' ')||bar.startsWith(keys[k][0]+'\n'),bar);assert(bar.includes(counts[round][k].toLocaleString('en-US')+' visits'),bar);
        assert((await panel.locator('summary').textContent()).startsWith(keys[k][0]+':'))
        assert((await panel.locator('pre').first().textContent()).includes(keys[k][1]?'('+keys[k][1]+');':'No indexes'))
        if(k!==picked)assert(bar.includes(notes[k]),bar)
        else if(notes[k]){
          assert((await p.locator('.outcome p').first().innerText()).includes(notes[k]),'the text explains another card')
          assert(!bar.includes(notes[k]),'the reason is repeated')
        }
        const [,hit=0]=(await panel.locator('pre').last().textContent()).match(/Buffers: shared hit=(\d+)/)||[]
        assert.equal(Number(hit),counts[round][k],'plan of '+keys[k][0])
      }
    }
    await together(0,[1,2,0],1)
    await resume(p,7)
    assert.match(await p.locator('.pick').last().innerText(),/Full table scan/)
    await p.locator('.pick',{hasText:'(crossed_at)'}).click();await p.waitForSelector('#next')
    await together(7,[1,0,2],1)
    assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('beat-the-planner-4')).run[7].selected),1)
  },
  async 'beating Postgres in the finale is a bigger moment than any other round'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,7);await answer(p,0)
    const size=await p.locator('.versus b').first().evaluate(n=>parseFloat(getComputedStyle(n).fontSize))
    assert(size>=48);assert.match(await p.innerText('.versus'),/22[\s\S]*1,116/)
    await p.waitForTimeout(650);await p.screenshot({path:shots+'win-desktop.png'})
    await resume(p,7);await answer(p,2)
    assert.equal(await p.locator('.versus').count(),0);assert.match(await p.innerText('h1'),/whole table/i)
  },
  async 'after an engine failure dead buttons look dead and Copy score still works'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open({},file,()=>{const Real=window.Worker;window.Worker=class extends Real{constructor(...a){super(...a);window.engine=this}}})
    await resume(p,8);await p.waitForSelector('#db.ready')
    await p.evaluate(()=>window.engine.onmessage({data:{error:true}}))
    assert(await p.locator('#replay').evaluate(n=>getComputedStyle(n).opacity)<.8)
    await p.click('#copy');await p.waitForFunction(()=>window.copied)
  },
  async 'a failure while an index runs leaves Copy score working'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open({},file,()=>{const Real=window.Worker;window.Worker=class extends Real{constructor(...a){super(...a);window.engine=this}}})
    await resume(p,8);await p.waitForSelector('#db.ready')
    await p.evaluate(()=>{window.engine.postMessage=()=>{};document.querySelector('.lab button').click();window.engine.onmessage({data:{error:true}})})
    assert.doesNotMatch(await p.innerText('output'),/Running/)
    await p.click('#copy',{timeout:3000});await p.waitForFunction(()=>window.copied)
  },
  async 'the taxi drives into the lane you pick and is back at the start next round'(pages){
    const p=await openPage(pages);await p.waitForSelector('#db.ready')
    const middle=async q=>{const b=await p.locator(q).boundingBox();return b.x+b.width/2}
    const start=await middle('.taxi')
    for(const [k,side] of [[0,-1],[2,1]]){
      await p.keyboard.press(String(k+1));await p.waitForTimeout(450)
      assert.equal(await p.locator('.pick').count(),3,'the result came before the drive')
      const moved=await middle('.taxi')-start;assert(moved*side>100,'lane '+(k+1)+': moved '+moved)
      await p.waitForSelector('#next');await p.click('#next');await p.waitForTimeout(450)
      assert(Math.abs(await middle('.taxi')-start)<2,'the taxi did not go back')
    }
  },
  async 'the road stays still while the query runs, and counts never hide under the cars'(pages){
    for(const size of [{},phone]){
      const p=await openPage(pages,size);await p.waitForSelector('#db.ready')
      const top=()=>p.locator('.road').evaluate(n=>n.getBoundingClientRect().y), before=await top()
      await p.keyboard.press('1');await p.waitForTimeout(150)
      assert.match(await p.innerText('#messages'),/Running/);assert.equal(await top(),before)
      await p.waitForSelector('#next')
      const worst=await p.evaluate(async()=>{let hidden=0
        for(let i=0;i<30;i++){await new Promise(requestAnimationFrame)
          for(const r of document.querySelectorAll('.run')){const [a,b]=[r.querySelector('.tip svg'),r.querySelector('b')].map(n=>n.getBoundingClientRect())
            if(b.top<a.bottom-4&&a.top<b.bottom-4)hidden=Math.max(hidden,Math.min(a.right,b.right)-Math.max(a.left,b.left))}}
        return hidden})
      assert(worst<=2,'a count is '+Math.round(worst)+' px under its car')
    }
  },
  async 'every car stops at its own count and the whole table is marked'(pages){
    const p=await openPage(pages)
    for(const [i,k] of [[2,0],[7,1]]){
      await resume(p,i);await answer(p,k);await p.waitForTimeout(1500)
      const got=await p.evaluate(()=>[...document.querySelectorAll('.bar')].map(b=>{
        const t=b.querySelector('.run').getBoundingClientRect();return [(b.querySelector('.tip').getBoundingClientRect().x-t.x)/t.width,(b.querySelector('.mark').getBoundingClientRect().x-t.x)/t.width]}))
      const max=Math.max(...counts[i])
      counts[i].forEach((n,j)=>{assert(Math.abs(got[j][0]-n/max)<.01,'car '+j+' at '+got[j][0]);assert(Math.abs(got[j][1]-1000/max)<.01,'mark at '+got[j][1])})
    }
    assert.match(await p.innerText('.flag'),/1,000 pages/)
  },
  async 'reduced motion shows the result at once and nothing moves'(pages){
    const p=await openPage(pages,{reducedMotion:'reduce'},file,fragile);await p.waitForSelector('#db.ready')
    await p.evaluate(()=>{new MutationObserver((_,o)=>{if(document.querySelector('#next')){window.shown=performance.now();o.disconnect()}}).observe(document.querySelector('#game'),{childList:true})})
    await answer(p,0);const wait=await p.evaluate(()=>window.shown-window.replied);assert(wait<150,'waited '+Math.round(wait)+' ms')
    assert.equal(await p.evaluate(()=>document.getAnimations().length),0)
    await resume(p,8);assert.equal(await p.evaluate(()=>document.getAnimations().length),0)
  },
  async 'a run saved by an older set of options is not resumed'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open()
    await p.evaluate(()=>sessionStorage.setItem('beat-the-planner-2',JSON.stringify([{selected:1,pages:[1000,10,201,1000]},{selected:0,pages:[6,986,1000,1000]},{selected:2,pages:[183,23,3,1000]}])))
    await p.reload();assert.match(await p.innerText('#round'),/1 of 8/)
  },
  async 'dialogs close from outside and the shortcut switch is remembered'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await p.click('#help');await p.uncheck('#shortcuts')
    await p.mouse.click(20,450);assert.equal(await p.locator('dialog[open]').count(),0)
    // A damaged run must not take the switch with it.
    await p.evaluate(()=>sessionStorage.setItem('beat-the-planner-4','{'))
    await p.reload();await p.click('#help');assert.equal(await p.isChecked('#shortcuts'),false)
  },
  async 'a miss says so first and talks about the card you picked'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open()
    for(const [i,k] of [0,2,1,2,1,0,2].entries()){
      await answer(p,k)
      const h1=await p.innerText('h1'), [yours,winner]=await p.locator('.outcome p').allInnerTexts()
      assert.match(h1,/visits. The best took/);assert(h1.startsWith(counts[i][k].toLocaleString('en-US')),h1)
      assert(yours.includes(rounds[i].keys[k][0])&&yours.includes(rounds[i].notes[k]),yours)
      assert(!yours.includes(rounds[i].why));assert(winner.includes(rounds[i].why)&&winner.includes(rounds[i].keys[best[i]][0]),winner)
      assert.match(await p.locator('#reward').innerText(),/no star/i)
      assert.equal(await p.locator('h1').getAttribute('aria-describedby'),'reward')
      await p.click('#next')
    }
    const colour=s=>p.locator(s).first().evaluate(n=>getComputedStyle(n).backgroundColor)
    await answer(p,1)
    assert.notEqual(await colour('.mine .fill'),await p.locator('#score svg').evaluate(n=>getComputedStyle(n).color),'your losing bar has the colour of a star')
  },
  async 'the game and its lab record are saved together or not at all'(pages){
    const open=(...args)=>openPage(pages,...args)
    const full=p=>p.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')}})
    const copied=async p=>{await p.click('#copy');await p.waitForFunction(()=>window.copied);return p.evaluate(()=>window.copied)}
    const p=await open()
    // A lab win that can't be saved leaves the finished game alone.
    await resume(p,8);await full(p);await lab(p,'paid','crossed_at');await p.reload()
    assert.equal((await p.innerText('h1')).trim(),'8 of 8 stars')
    // A record never reaches a game that didn't earn it.
    await lab(p,'paid','crossed_at');await full(p);await p.click('#replay');await p.reload()
    assert.match(await p.innerText('#round'),/1 of 8/)
    for(const [i,k] of best.entries()){await answer(p,k);await p.click('#next')}
    assert.doesNotMatch(await copied(p),/my own index/i)
    // Nor does a nonsense one.
    for(const own of [-1,0.5,99,'3','<b>']){
      await p.evaluate(v=>{const s=JSON.parse(sessionStorage.getItem('beat-the-planner-4'));sessionStorage.setItem('beat-the-planner-4',JSON.stringify({...s,own:v}))},own)
      await p.reload();assert.doesNotMatch(await copied(p),/my own index/i,String(own))
    }
  },
  async 'an unfinished run never carries a lab record'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,7)
    await p.evaluate(()=>{const s=JSON.parse(sessionStorage.getItem('beat-the-planner-4'));sessionStorage.setItem('beat-the-planner-4',JSON.stringify({...s,own:3}))})
    await p.reload();await answer(p,best[7]);await p.click('#next')
    await p.click('#copy');await p.waitForFunction(()=>window.copied)
    assert.doesNotMatch(await p.evaluate(()=>window.copied),/my own index/i)
  },
  async 'Play again starts over even when removing fails'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,8)
    await p.evaluate(()=>{Storage.prototype.removeItem=()=>{throw new DOMException('no','InvalidStateError')}})
    await p.click('#replay');await p.reload()
    assert.match(await p.innerText('#round'),/1 of 8/)
  },
  async 'asking the lab before a failed start leaves no stale message'(pages){
    const open=(...args)=>openPage(pages,...args)
    // An engine that never answers, until the test reports a failure for it.
    const p=await open({},file,()=>{const Real=window.Worker;window.Worker=class extends Real{constructor(...a){super(...a);window.engine=this;this.postMessage=()=>{}}}})
    await resume(p,8)
    await p.waitForFunction(()=>window.engine);await p.evaluate(()=>{document.querySelector('.lab button').click();window.engine.onmessage({data:{error:true}})})
    assert.match(await p.innerText('#messages'),/could not/);assert.equal(await p.innerText('output'),'')
  },
  async 'small facts on screen are right'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open()
    await answer(p,1);assert.equal(await p.locator('#score span').getAttribute('aria-label'),'1 star')
    const texts=await p.locator('.evidence pre').allTextContents();assert(!texts.some(t=>/Execution time  0 ms/.test(t)))
    // Asking the lab too early leaves no stale message behind.
    await resume(p,8);await p.evaluate(()=>document.querySelector('.lab button').click())
    await p.waitForSelector('#db.ready');assert.doesNotMatch(await p.innerText('output'),/Wait/)
    await lab(p,'paid','crossed_at');await p.reload();await p.click('#copy');await p.waitForFunction(()=>window.copied)
    assert.match(await p.evaluate(()=>window.copied),/my own index took 3/i)
    await p.click('#replay');await resume(p,8);await p.click('#copy');await p.waitForFunction(()=>window.copied)
    assert.doesNotMatch(await p.evaluate(()=>window.copied),/my own index/i)
  },
  async 'a reload keeps the stars and the round'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await play(p,best.slice(0,2))
    await p.reload()
    assert.match(await p.innerText('#round'),/3 of 8/);assert.match(await p.innerText('#score'),/2 \/ 8/)
    for(const [i,k] of best.slice(2).entries()){await answer(p,k);await p.click('#next')}
    await p.reload()
    assert.equal((await p.innerText('h1')).trim(),'8 of 8 stars')
    await p.click('#replay');await p.reload()
    assert.match(await p.innerText('#round'),/1 of 8/);assert.match(await p.innerText('#score'),/0 \/ 8/)
  },
  async 'damaged saved runs are dropped and cannot add HTML'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open()
    const round={selected:0,pages:[22,3,1000,3]}, long=Array(9).fill(round)
    for(const saved of ['{','{}','null','[null]','{"run":[null],"own":3}',JSON.stringify({run:long,own:3}),JSON.stringify({run:[{...round,pages:[1,2,3]}]}),JSON.stringify({run:[{...round,selected:7}]}),
      JSON.stringify({run:[...Array(7).fill(round),{selected:0,pages:['<b id="proof">x</b>',2,3,4]}]}),JSON.stringify(long),JSON.stringify([{...round,pages:[1,2,3]}]),JSON.stringify([{...round,selected:7}]),
      JSON.stringify([...Array(7).fill(round),{selected:0,pages:['<b id="proof">x</b>',2,3,4]}]),
      JSON.stringify(Array(8).fill({won:true,selected:0,plans:Array(4).fill({pages:'<b id="proof">x</b>'})}))]){
      await p.evaluate(v=>{for(const key of Object.keys(sessionStorage).concat('beat-the-planner-4'))sessionStorage.setItem(key,v)},saved)
      await p.reload()
      assert.equal(await p.locator('.pick').count(),3,saved.slice(0,60));assert.match(await p.innerText('#round'),/1 of 8/,saved.slice(0,60))
      assert.equal(await p.locator('#proof').count(),0)
    }
  },
  async 'Play again starts over even when saving fails'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await resume(p,8)
    await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')}})
    await p.click('#replay');await p.reload()
    assert.match(await p.innerText('#round'),/1 of 8/)
  },
  async 'leaving a practice round cannot score a later round'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open({},file,()=>{
      // Hold worker replies on demand, to widen the moment while a query is running.
      const Real=window.Worker;window.held=null
      window.Worker=class extends Real{set onmessage(f){super.onmessage=e=>window.held?window.held.push(()=>f(e)):f(e)}}
    })
    await resume(p,8)
    await p.locator('.review-round').nth(1).click()
    await p.waitForSelector('.pick');await p.evaluate(()=>{window.held=[]})
    await p.keyboard.press('1')
    await p.waitForFunction(()=>window.held.length===1)
    const press=s=>p.evaluate(q=>document.querySelector(q)?.click(),s)
    await press('#cancel');await press('#replay')
    await p.keyboard.press('1')
    await p.evaluate(()=>{const queue=window.held;window.held=null;queue.forEach(f=>f())})
    await p.waitForSelector('#next')
    assert.match(await p.innerText('.outcome'),/practice/i)
    assert.match(await p.innerText('#score'),/8 \/ 8/)
  },
  async 'the licence panel carries the PostgreSQL notice and can take focus'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open();await p.click('#about');await p.click('dialog summary')
    const box=p.locator('dialog details pre')
    assert.match(await box.innerText(),/PostgreSQL Global Development Group/)
    assert.equal(await box.getAttribute('tabindex'),'0')
    assert.notEqual(await p.locator('dialog details p').evaluate(n=>getComputedStyle(n).paddingLeft+getComputedStyle(n).marginLeft),'0px0px')
  },
  async 'round 1 is playable before the database has downloaded'(pages){
    const open=(...args)=>openPage(pages,...args)
    let finish
    const cut=html.indexOf('<script id="assets"')+100000
    const server=createServer((_,res)=>{
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.write(html.subarray(0,cut));finish=()=>res.end(html.subarray(cut))
    })
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    try{
      const p=await open({},`http://127.0.0.1:${server.address().port}/`)
      await p.waitForSelector('.pick',{timeout:5000})
      await p.keyboard.press('2')
      assert.match(await p.innerText('#messages'),/locked in/)
      finish();await p.waitForSelector('#next')
      assert.match(await p.innerText('#score'),/1 \/ 8/)
    }finally{server.closeAllConnections();server.close()}
  },
  async 'a phone held sideways shows the question and an option'(pages){
    const open=(...args)=>openPage(pages,...args)
    const p=await open({viewport:{width:800,height:360},hasTouch:true,isMobile:true})
    await p.screenshot({path:shots+'sideways.png'})
    for(const s of ['.task','.pick>span']){
      const box=await p.locator(s).first().boundingBox()
      assert(box.y+box.height<=360,s+' ends at '+Math.round(box.y+box.height))
    }
  },
  async 'no build-tool comment is left in the page'(pages){
    const open=(...args)=>openPage(pages,...args)
    assert(!html.includes('taste-skill'))
  }
}
const chosen=Object.entries(tests).filter(([name])=>name.includes(process.argv[3]||'')), queue=[...chosen]
let failed=0
try{
  // Each page holds a whole database, about 450 MB, and check.mjs has four open at the same time.
  await Promise.all((freemem()>8e9?[1,2,3,4]:freemem()>5e9?[1,2,3]:[1,2]).map(async()=>{
    for(let next;next=queue.shift();){
      const [name,test]=next
      const pages=[]
      try{await test(pages);console.log('pass',name)}
      catch(e){failed++;console.log('FAIL',name,'\n    ',e.message.split('\n').slice(0,3).join(' ').slice(0,260))}
      finally{for(const context of pages)await context.close()}
    }
  }))
}finally{await browser.close()}
console.log(`${chosen.length-failed} of ${chosen.length} passed`)
process.exitCode=failed?1:0
