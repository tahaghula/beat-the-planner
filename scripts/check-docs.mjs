// Fails when a page and the project disagree: dead links to files, or a results table that differs from the tested counts.
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {rounds} from '../src/engine.mjs'
const read=file=>readFileSync(file,'utf8'), problems=[]
const pages=[...readdirSync('.'),...readdirSync('docs').map(f=>'docs/'+f)].filter(f=>f.endsWith('.md'))
for(const page of pages)for(const [,link] of read(page).matchAll(/\]\((?!https?:|#)([^)\s]+)\)/g))
  if(!existsSync(join(dirname(page),link)))problems.push(`${page}: no such file: ${link}`)

const number=s=>Number(s.match(/([\d,]+)$/)[1].replaceAll(',',''))
const rows=read('docs/how-it-was-measured.md').split('\n').filter(l=>/^\| \d\. /.test(l)).map(l=>l.split('|').slice(1,-1).map(s=>s.trim()))
const expected=JSON.parse(read('test/expected.json'))
if(rows.length!==expected.length)problems.push(`the results table has ${rows.length} rounds, the game ${expected.length}`)
rows.forEach(([title,...cells],i)=>{
  if(title!==`${i+1}. ${rounds[i].title}`)problems.push(`round ${i+1} is called "${rounds[i].title}"`)
  if(cells.map(number).join()!==expected[i].join())problems.push(`round ${i+1}: the page says ${cells.map(number)}, the tests say ${expected[i]}`)
})
console.log(problems.length?problems.join('\n'):`${pages.length} pages agree with the project`)
process.exitCode=problems.length?1:0
