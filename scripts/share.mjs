// Draws assets/share.png, the picture shown with a shared link, from the game's own first screen. Run after a build.
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})
const p=await browser.newPage({viewport:{width:1200,height:630},reducedMotion:'reduce'})
await p.addInitScript(()=>{Math.random=()=>.999})
await p.goto(pathToFileURL(process.argv[2]||'Beat the Planner.html').href);await p.waitForSelector('.pick')
await p.addStyleTag({content:`.hud,.help,footer,.pair,.goal,.lead p{display:none!important}
  header{padding-block:30px 6px!important}.brand{font-size:31px!important}.brand svg{width:44px!important}
  .lead h1{font-size:60px!important;line-height:1.04;max-width:900px;letter-spacing:-1.400px}.lead{padding-bottom:26px!important}`})
await p.waitForTimeout(500);await p.screenshot({path:'assets/share.png'});await browser.close()
