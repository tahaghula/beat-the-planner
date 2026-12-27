import {readFileSync as read,writeFileSync as write,existsSync,mkdirSync,readdirSync,rmSync,copyFileSync} from 'node:fs'
import {gzipSync,gunzipSync} from 'node:zlib'
import {build} from 'esbuild'
import {PGlite} from '@electric-sql/pglite'
import {createHash} from 'node:crypto'
import {DATA} from '../src/data.mjs'

const address='https://tahaghula.github.io/beat-the-planner/'
// PostgreSQL only needs its log from the last checkpoint on. The rest is 4 MB of download, so it goes.
function trimLog(tar,lsn) {
  const [high,low]=lsn.split('/').map(h=>parseInt(h,16)), size=2**24
  const current='00000001'+[high,Math.floor(low/size)].map(n=>n.toString(16).toUpperCase().padStart(8,'0')).join('')
  const keep=[]
  for(let at=0;tar[at];) {
    const name=tar.toString('latin1',at,at+100).replace(/\0.*/s,''), length=parseInt(tar.toString('latin1',at+124,at+136),8)||0
    const next=at+512+Math.ceil(length/512)*512, segment=name.match(/pg_wal\/([0-9A-F]{24})$/)?.[1]
    if(segment===current)tar.fill(0,at+512+low%size,at+512+length)
    if(!segment||segment===current)keep.push(tar.subarray(at,next))
    at=next
  }
  return Buffer.concat([...keep,Buffer.alloc(1024)])
}

const folder='node_modules/@electric-sql/pglite/'
const text=path=>read(path,'utf8').replace(/^\uFEFF/,'')
const hash=createHash('sha256').update(DATA()).update(trimLog.toString()).update(read(folder+'package.json')).digest('hex').slice(0,10)
mkdirSync('.cache',{recursive:true})
const seed='.cache/seed-'+hash+'.tar.gz'
if(!existsSync(seed)) {
  const db=new PGlite()
  await db.exec(DATA())
  await db.exec('vacuum analyze crossings')
  await db.exec('checkpoint; select pg_switch_wal(); checkpoint')
  const dump=Buffer.from(await (await db.dumpDataDir('none')).arrayBuffer())
  const {rows:[log]}=await db.query(`select pg_current_wal_insert_lsn()::text as lsn, redo_lsn::text as redo, timeline_id as line,
    current_setting('wal_segment_size') as size from pg_control_checkpoint()`)
  // trimLog keeps one segment, so recovery has to begin and end in it.
  const segment=lsn=>lsn.split('/').map((h,i)=>i?parseInt(h,16)>>>24:h).join('/')
  if(log.size!=='16MB'||log.line!==1||segment(log.redo)!==segment(log.lsn))throw Error('The log is not where trimLog expects it: '+JSON.stringify(log))
  const trimmed=gzipSync(trimLog(dump,log.lsn),{level:9})
  const every="select count(*)::int as n, md5(string_agg(c::text,'|' order by ctid)) as rows from crossings c"
  const copy=new PGlite({loadDataDir:new Blob([trimmed])})
  const [before,after]=await Promise.all([db,copy].map(async d=>JSON.stringify((await d.query(every)).rows)))
  await copy.close()
  if(before!==after)throw Error('Trimming the log changed the data: '+before+' '+after)
  console.log('Trimmed database matches the original, row for row',after)
  write(seed,trimmed)
  await db.close()
}
async function bundle(file) {
  const result=await build({entryPoints:['src/'+file+'.mjs'],format:'iife',define:{'import.meta.url':JSON.stringify('file:///game/worker.js')},bundle:true,write:false,
    external:['node:*','fs/promises','module','url','child_process'],
    plugins:[{name:'browser-only', setup(b){
      b.onResolve({filter:/^(fs|path)$/},args=>({path:args.path,namespace:'node-only'}))
      b.onLoad({filter:/.*/,namespace:'node-only'},()=>({contents:'module.exports = {}'}))
    }}], minify:true,legalComments:'inline'})
  return result.outputFiles[0].text
}
const enc=bytes=>Buffer.from(bytes).toString('base64')
const engine=[['worker',Buffer.from(await bundle('worker'))],...['pglite.wasm','pglite.data','initdb.wasm'].map(f=>[f,gzipSync(read(folder+'dist/'+f),{level:9})]),['trips',read(seed)]]
const source=await bundle('app')
const fonts=['Overpass','OverpassMono','Doto'].map(n=>
  `@font-face{font-family:${n};font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,${enc(read('assets/'+n+'.woff2'))}) format('woff2')}`).join('')
const notices=[folder+'LICENSE','assets/postgresql-LICENSE.txt','assets/overpass-OFL.txt','assets/overpassmono-OFL.txt','assets/doto-OFL.txt']
  .map(file=>text(file).replaceAll('&','&amp;').replaceAll('<','&lt;')).join('\n')
const shell=text('src/index.html').replace('/*STYLE*/',()=>fonts+text('src/game.css'))
  .replace('/*SCRIPT*/',()=>source.replace(/<\/script/gi,'<\\/script'))
  .replace('LICENSE_TEXT',()=>notices)
const total=n=>Math.round(n/1e6), bytes=engine.reduce((n,[,data])=>n+data.length,0)
const page=(files,size,share='')=>shell.replace('ENGINE_FILES',()=>JSON.stringify(files)).replace('ENGINE_SIZE',size).replace('<!--SHARE-->',()=>share)

// One file that plays offline.
const single=page(engine.map(([,data])=>enc(data)),total(bytes*4/3))
write('Beat the Planner.html',single)

// The web version: a small page, with the engine beside it under names that change with the content.
const about=shell.match(/name="description" content="([^"]+)"/)[1]
const share=[['og:type','website'],['og:title','Beat the Planner'],['og:description',about],['og:url',address],['og:image',address+'share.png'],
  ['og:image:width','1200'],['og:image:height','630'],['og:image:alt','Three motorway signs over a road, a taxi, and the question: can you pick a better index than PostgreSQL?']]
  .map(([name,value])=>`<meta property="${name}" content="${value}">`).join('\n')+`\n<meta name="twitter:card" content="summary_large_image">\n<link rel="canonical" href="${address}">`
mkdirSync('site',{recursive:true})
for(const old of readdirSync('site').filter(f=>f.endsWith('.bin')))rmSync('site/'+old)
write('site/index.html',page(engine.map(([name,data])=>{
  const file=name.replace('.','-')+'-'+createHash('sha256').update(data).digest('hex').slice(0,8)+'.bin'
  write('site/'+file,data)
  return file
}),total(bytes),share))
copyFileSync('assets/share.png','site/share.png')
console.log('Single file',(single.length/1e6).toFixed(1),'MB. Web download',(bytes/1e6).toFixed(1),'MB')
