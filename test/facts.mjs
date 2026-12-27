import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DATA } from '../src/data.mjs'
import { rounds, columns, measure, custom, planText, explainCustom } from '../src/engine.mjs'
const db=new PGlite()
await db.exec(DATA())
await db.exec('vacuum analyze crossings')
assert.equal(rounds.length,8)
// Keep the player clues tied to the generated log, including the UTC date boundary.
const {rows:[facts]}=await db.query(`SELECT
  count(*) FILTER (WHERE plate='GC288WQ') AS rare,
  count(*) FILTER (WHERE plate='BUS7001') AS bus,
  count(*) FILTER (WHERE plate='BUS7001' AND crossed_at >= '2025-12-31') AS lastday,
  count(DISTINCT account) FILTER (WHERE lower(account)='aisha.abbott1@example.com') AS emails,
  count(*) FILTER (WHERE vehicle='car') AS cars,
  count(*) FILTER (WHERE vehicle='truck') AS trucks,
  count(DISTINCT plate) FILTER (WHERE vehicle='bus') AS buses,
  count(DISTINCT vehicle) AS types,
  current_setting('server_version') AS version,
  count(*) FILTER (WHERE NOT paid) AS unpaid,
  (min(crossed_at) FILTER (WHERE NOT paid))::date::text AS first_unpaid
FROM crossings`)
assert.deepEqual(facts,{rare:8,bus:4045,lastday:8,emails:3,cars:40025,trucks:2570,buses:1,types:6,version:'19.0',unpaid:501,first_unpaid:'2025-12-24'})
for (const r of rounds.slice(6)) assert.match(r.clue,/Dec(ember)? 24/)
for (const [i,r] of rounds.entries()) {
  const first = await measure(db,i)
  const pages=first.map(p=>p.pages)
  console.log(i+1,pages,first.map(p=>p.nodes.join(' / ')))
  assert.equal(new Set(r.keys).size,3)
  assert.equal(pages.length,4)
  assert(first.every(p=>Number.isFinite(p.elapsed)&&p.elapsed>=0&&p.plan['Total Cost']>0))
  if(i>=6) {
    assert(first[2].nodes.includes('Seq Scan'))
    assert(first[3].nodes.some(n=>n.endsWith('_crossed_at')))
    assert.equal(rounds[i].keys[2][1],null)
    if(i===6) assert.equal(first[1].pages, first[3].pages)
  }
  if(i===7) {
    assert(first[2].pages<first[3].pages)
  }
  assert(pages.every(x=>Number.isInteger(x)&&x>0))
  assert.deepEqual(pages.slice(0,3).flatMap((v,k)=>v===Math.min(...pages)?[k]:[]),[r.best])
  if(i===7) assert(pages[3]>pages[r.best]*10)
  assert.deepEqual((await measure(db,i)).map(p=>p.pages),pages)
}
// Every number in the finale's explanation.
const {rows:[last]}=await db.query(`WITH fifth AS (SELECT max(crossed_at) AS t FROM
    (SELECT crossed_at FROM crossings WHERE NOT paid ORDER BY crossed_at LIMIT 5) q)
  SELECT count(*) FILTER (WHERE paid) AS passed, count(DISTINCT (ctid::text::point)[0]) AS pages,
    (SELECT count(DISTINCT (ctid::text::point)[0]) FROM crossings WHERE NOT paid) AS unpaid
  FROM crossings,fifth WHERE crossed_at<=t`)
assert.deepEqual(last,{passed:49005,pages:981,unpaid:20})
const finale=(await measure(db,7)).map(p=>p.pages)
assert.equal(finale[1],981+135)
assert.match(rounds[7].why,/49,005/)
assert.match(rounds[7].notes[1],/981[\s\S]*135/)
// Round 5 says Postgres itself would take the worse of the two covering indexes.
await db.exec('BEGIN')
await db.exec('CREATE INDEX good ON crossings (vehicle, toll); CREATE INDEX worse ON crossings (toll, vehicle)')
assert.match(planText((await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+rounds[4].sql)).rows[0]['QUERY PLAN'][0].Plan),/using worse/)
await db.exec('ROLLBACK')
// The lab quotes the size of the winning index.
await db.exec('BEGIN')
await db.exec('CREATE INDEX size ON crossings (paid, crossed_at)')
const [{n:paidTime}]=(await db.query("SELECT pg_relation_size('size')/8192 AS n")).rows
await db.exec('ROLLBACK')
assert(explainCustom((await measure(db,7,['paid','crossed_at']))[0]).includes(`${paidTime} pages`),String(paidTime))
// So does the size of the partial index it recommends, which needs the same three visits.
await db.exec('BEGIN')
await db.exec('CREATE INDEX part ON crossings (crossed_at) WHERE NOT paid')
await db.query(rounds[7].sql)
const partial=(await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+rounds[7].sql)).rows[0]['QUERY PLAN'][0].Plan
const [{n:partSize}]=(await db.query("SELECT pg_relation_size('part')/8192 AS n")).rows
await db.exec('ROLLBACK')
assert.deepEqual([partial['Shared Hit Blocks']+partial['Shared Read Blocks'],partSize],[3,4])
assert.match(explainCustom((await measure(db,7,['paid','crossed_at']))[0]),/WHERE NOT paid, does the same in 4/)
// Round 3 says what the missing index would do, and the end screen quotes index sizes and a record.
assert.equal((await measure(db,2,['crossed_at']))[0].pages,3)
const sizes=[]
for(const def of new Set(rounds.flatMap(r=>r.keys.map(k=>k[1])).filter(Boolean))) {
  await db.exec('BEGIN')
  await db.exec('CREATE INDEX size ON crossings ('+def+')')
  sizes.push((await db.query("SELECT pg_relation_size('size')/8192 AS n")).rows[0].n)
  await db.exec('ROLLBACK')
}
assert(readFileSync('src/app.mjs','utf8').includes(`${Math.min(...sizes)} to ${Math.max(...sizes)} pages`),'sizes '+Math.min(...sizes)+' '+Math.max(...sizes))
let lowest=Infinity
// Round 3 claims a skip scan: several index searches, more where the first column has more values.
const [,types,states]=await measure(db,2)
assert(types.plan['Index Searches']>=6)
assert(states.plan['Index Searches']>=2&&states.plan['Index Searches']<types.plan['Index Searches'])
// The displayed plan must match what psql prints for the same run, times aside.
const steady=s=>s.replace(/actual time=[\d.]+/g,'actual time=').replace(/time=\.\.[\d.]+/g,'time=')
for(const [i,r] of rounds.entries()) for(const [,def] of r.keys) {
  await db.exec('BEGIN')
  if(def)await db.exec('CREATE INDEX shown ON crossings ('+def+')')
  await db.query(r.sql)
  const json=(await db.query('EXPLAIN (ANALYZE, BUFFERS, SUMMARY OFF, FORMAT JSON) '+r.sql)).rows[0]['QUERY PLAN'][0].Plan
  const text=(await db.query('EXPLAIN (ANALYZE, BUFFERS, SUMMARY OFF) '+r.sql)).rows.map(x=>x['QUERY PLAN']).join('\n').split('\nPlanning:')[0]
  await db.exec('ROLLBACK')
  assert.equal(steady(planText(json)),steady(text),'round '+(i+1)+' '+def)
}
// The lab may only blame repeated page visits when table pages really are revisited.
for(const first of columns) for(const second of [null,...columns.filter(c=>c!==first)]) {
  const [p]=await measure(db,7,[first,second].filter(Boolean)), said=explainCustom(p), name=[first,second].filter(Boolean).join(', ')
  lowest=Math.min(lowest,p.pages)
  // Expected reason from the plan itself. Table visits above 20 mean the 20 pages were revisited.
  const kinds=p.nodes.join(' '), index=name.replaceAll(', ','_')
  const expected=kinds.includes('Seq Scan')?/skipped this index/
    :index==='paid_crossed_at'?/no sort is needed/
    :index==='crossed_at_paid'?/inside the index/
    :first==='crossed_at'?/in time order/
    :kinds.includes('Bitmap')?/each value of the first column/
    :index==='paid'?/fetched all 501 unpaid trips from 20 pages/:/keeps jumping/
  assert.match(said,expected,name)
  if(!kinds.includes('Seq Scan')) assert(p.pages!==1000,name)
}
assert.equal(lowest,3)
// Every losing option explains itself under its bar.
for(const r of rounds) r.notes.forEach((note,k)=>assert.equal(Boolean(note),k!==r.best,r.title))
assert.throws(()=>custom(['paid','nope']))
assert.throws(()=>custom(['paid','paid']))
assert.throws(()=>custom([]))
assert((await measure(db,7,['paid','crossed_at']))[0].pages<20)
assert.equal((await db.query("select * from pg_indexes where tablename='crossings'")).rows.length,0)
await db.close()
console.log('All eight rounds, repeats, sandbox and cleanup passed.')
