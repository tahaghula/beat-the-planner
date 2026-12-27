import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
const file=pathToFileURL('Beat the Planner.html').href
const expected=JSON.parse(readFileSync('test/expected.json','utf8'))
async function play(mobile){
  const viewport=mobile?{width:390,height:844}:{width:1366,height:850}
  const p=await browser.newPage({viewport,offline:true,reducedMotion:mobile?'reduce':'no-preference'})
  const errors=[]
  await p.addInitScript(()=>{Math.random=()=>.999}) // cards stay in source order
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,120))})
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Network request')})
  const photo=name=>p.screenshot({path:'.cache/shots/'+name+'.png',fullPage:true,animations:'disabled'})
  const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow')
  await p.addInitScript(blocked=>Object.defineProperty(navigator,'clipboard',{value:{
    async writeText(value){if(blocked)throw Error('denied');window.copied=value}
  }}),mobile)
  const start=Date.now()
  await p.goto(file)
  assert.match(await p.innerText('main'), /PostgreSQL/)
  await p.click('#help')
  await p.uncheck('#shortcuts')
  await p.keyboard.press('Escape')
  await p.keyboard.press('1')
  assert.equal(await p.locator('button.pick:disabled').count(),0)
  await p.click('#help')
  await p.check('#shortcuts')
  await p.keyboard.press('1')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('button.pick:disabled').count(),0)
  assert(await p.locator('#help').evaluate(n=>n===document.activeElement))
  if(mobile){
    for(const width of [320,360,768,820,1024,390]){
      await p.setViewportSize({...viewport,width})
      await fits()
    }
  }
  if(!mobile)await p.waitForSelector('#db.ready')
  await photo(mobile?'phone':'desktop')
  const sequence=mobile?[1,2,0,0,1,0,0,1]:[1,0,2,1,0,2,1,0]
  for(const [i,k] of sequence.entries()){
    await fits()
    if(i>=6)assert.match(await p.locator('.pick').last().innerText(),/Full table scan/)
    if(i===7)await photo(mobile?'boss-phone':'boss')
    if(mobile)await p.locator('.pick').nth(k).click()
    else await p.keyboard.press(String(k+1))
    await p.keyboard.press('3')
    await p.waitForSelector('#next',{timeout:30000})
    const visits=(await p.locator('.bar b').allTextContents()).map(s=>parseInt(s.replaceAll(',','')))
    assert.deepEqual(visits,expected[i])
    assert.match(await p.locator('.mine').innerText(),new RegExp('You'))
    await fits()
    assert.match(await p.innerText('.outcome'), /star/i)
    if(i===6)assert.match(await p.innerText('.comparison'),/Postgres/)
    if(i===7)assert.match(await p.innerText('h1'),mobile?/tied/i:/beat/i)
    if(i===0){
      console.log(mobile?'phone size':'desktop','first result',Date.now()-start,'ms including UI checks')
      await p.click('details>summary')
      await p.locator('details details summary').first().click()
      assert.match(await p.locator('details details pre').first().innerText(),/Estimated cost[\s\S]*Execution time.+ms/)
      assert.match(await p.locator('details details pre[tabindex]').first().innerText(),/Buffers: shared hit=/)
      await fits()
      await p.locator('details>summary').first().click()
    }
    if(i===7){
      await photo(mobile?'loss':'victory')
      await p.locator('.evidence>summary').click()
      assert.match(await p.innerText('.evidence'),/both indexes/)
      await p.locator('.evidence>summary').click()
    }
    await p.click('#next')
  }
  const stars=(mobile?'1':'8')+' of 8 stars'
  assert.equal((await p.innerText('h1')).trim(),stars)
  assert.equal(await p.locator('.review-round').count(),8)
  await p.click('#copy')
  await p.waitForFunction(()=>!!document.querySelector('#copyStatus').textContent)
  const recap=mobile?await p.innerText('#copyStatus'):await p.evaluate(()=>window.copied)
  assert.match(recap,mobile?/1,116 page visits for me, 1,116 for Postgres/:/ 22 page visits for me, 1,116 for Postgres/)
  assert(recap.includes(stars))
  await p.locator('.review-round').first().click()
  await p.click('#cancel')
  assert.equal((await p.innerText('h1')).trim(),stars)
  await p.locator('.review-round').last().click()
  await p.locator('.pick').nth(2).click()
  await p.waitForSelector('#next')
  assert.match(await p.innerText('h1'),/beat/i)
  assert.match(await p.innerText('.outcome'),/no star/i)
  await p.click('#next')
  assert.equal((await p.innerText('h1')).trim(),stars)
  await p.selectOption('#second','paid')
  await p.click('.lab button')
  assert.match(await p.innerText('output'),/different columns/)
  await p.selectOption('#second','crossed_at')
  await p.click('.lab button')
  await p.waitForFunction(()=>document.querySelector('output').textContent.includes('visits'))
  console.log('Custom',await p.innerText('output'))
  assert(parseInt(await p.innerText('output'))<22)
  await fits()
  assert.match(await p.innerText('output'),/19 fewer/)
  assert.match(await p.innerText('output'),/unpaid[\s\S]*no sort is needed/)
  await photo(mobile?'end-phone':'end')
  await p.selectOption('#first','plate')
  assert.equal(await p.innerText('output'),'')
  await p.click('.lab button')
  await p.waitForFunction(()=>document.querySelector('output').textContent.includes('visits'))
  assert.match(await p.innerText('output'),/1,000 page visits.*skipped/)
  await p.click('#replay')
  assert.match(await p.innerText('#score'),/0 \/ 8/)
  await p.click('#about')
  await p.locator('dialog summary').click()
  assert.doesNotMatch(await p.innerText('dialog details p'), /[?]/)
  await fits()
  await p.click('.close')
  assert.deepEqual(errors,[])
  await p.close()
}
try{
  await Promise.all([play(false),play(true),recovery().then(()=>practice([0,1])),practice([2,3,4]),practice([5,6,7])])
} finally{await browser.close()}
// Every pick that was not the best one, replayed after a perfect run.
async function practice(rounds){
  const p=await browser.newPage({offline:true,reducedMotion:'reduce'}), errors=[]
  await p.addInitScript(()=>{Math.random=()=>.999})
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(file)
  const sequence=[1,0,2,1,0,2,1,0]
  for(const k of sequence){await p.keyboard.press(String(k+1));await p.waitForSelector('#next',{timeout:30000});await p.click('#next')}
  for(const round of rounds){
    for(const choice of [0,1,2].filter(i=>i!==sequence[round])){
      await p.locator('.review-round').nth(round).click()
      await p.locator('.pick').nth(choice).click()
      await p.waitForSelector('#next')
      assert.match(await p.innerText('.outcome'), /score unchanged/i)
      assert.equal(await p.locator('.mine b').innerText(),expected[round][choice].toLocaleString('en-US')+' visits')
      assert.equal(await p.locator('.best.mine').count(),0)
      assert.match(await p.innerText('.outcome p'), /[.]$/)
      await p.click('#next')
      assert.equal((await p.innerText('h1')).trim(),'8 of 8 stars')
    }
  }
  assert.deepEqual(errors,[])
  await p.close()
  console.log('Practice rounds',rounds.map(r=>r+1).join(' '),'kept the stars on every alternate pick')
}
async function recovery(){
  const p=await browser.newPage({offline:true})
  await p.addInitScript(()=>{Math.random=()=>.999})
  await p.addInitScript(()=>{
    const release=URL.revokeObjectURL
    window.released=0
    URL.revokeObjectURL=url=>{window.released++;release.call(URL,url)}
    const RealWorker=window.Worker
    window.Worker=class{constructor(){window.Worker=RealWorker;throw Error('fixture')}}
  })
  await p.goto(file)
  await p.waitForSelector('#messages button')
  assert.match(await p.innerText('#messages'), /could not/)
  assert.equal(await p.locator('.pick').first().evaluate(el=>getComputedStyle(el).cursor),'not-allowed')
  assert.equal(await p.evaluate(()=>window.released),1)
  await p.click('#messages button')
  await p.keyboard.press('2')
  await p.waitForSelector('#next')
  console.log('Retry and early pick passed')
  // Zoomed text must not interrupt scoring.
  const resizeErrors=[]
  p.on('pageerror',e=>resizeErrors.push(e.message))
  await p.setViewportSize({width:720,height:450})
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.evaluate(async()=>{
    document.documentElement.style.zoom='200%'
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  await p.click('#next')
  assert.deepEqual(resizeErrors,[])
  assert.equal(await p.locator('.pick').count(),3)
  await p.close()
  console.log('200% CSS zoom passed')
}
