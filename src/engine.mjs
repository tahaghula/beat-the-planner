const plate = ['License plate','plate'], time = ['Crossing time','crossed_at']
const type = ['Vehicle type','vehicle'], paid = ['Payment status','paid']
const scan = ['Full table scan',null]
const recent = id => `SELECT * FROM crossings
WHERE plate = '${id}'
ORDER BY crossed_at DESC LIMIT 10;`
const unpaid = order => `SELECT * FROM crossings
WHERE NOT paid
ORDER BY crossed_at ${order} LIMIT 5;`

// why explains the best pick to everyone. notes[k] sits under the bar of option k, whichever one was picked.
export const rounds = [
  { title:'Find up to 10 recent trips for one car.',
    clue:'Only 8 of the 50,000 trips had this plate.',
    sql:recent('GC288WQ'), keys:[time,plate,['Time, then plate','crossed_at, plate']], best:1,
    lesson:'Go straight to the plate.',
    why:'The plate index points directly at the 8 trips. An index pays off most when few rows match.',
    notes:['There is no tenth trip to find, so it would walk the whole year.','','Sorted by time, this plate is scattered. It read the whole index.'] },
  { title:'Now find the last 10 trips for the shuttle.',
    clue:'Same query, different plate. The shuttle is the only bus in the log: 4,045 trips, 8 of them on the last day.',
    sql:recent('BUS7001'), keys:[time,plate,['Type, then time','vehicle, crossed_at']], best:0,
    lesson:'Read backward and stop early.',
    why:'The shuttle crosses so often that reading back from the newest trip finds ten almost at once.',
    notes:['','It has to fetch all 4,045 trips to find the newest ten.','You know the shuttle is the only bus. Postgres does not.'] },
  { title:'Find every trip in a two-hour window.',
    clue:'The query only asks about time, but every index here starts with something else.',
    sql:"SELECT * FROM crossings\nWHERE crossed_at >= '2025-06-09 02:00'\n  AND crossed_at < '2025-06-09 04:00';",
    keys:[['Plate, then time','plate, crossed_at'],['Type, then time','vehicle, crossed_at'],['Payment, then time','paid, crossed_at']], best:2,
    lesson:'Jump to 2 am in every group.',
    why:'A trip is either paid or unpaid, so there are only two groups, and Postgres jumps to 2 am in each. This is a skip scan, added in PostgreSQL 18. A plain time index would take 3 visits.',
    notes:['There are thousands of plates to search through.','It works the same way, but there are six vehicle types to check.',''] },
  { title:'Find an account with mixed capitalization.',
    clue:'The same email appears in three different combinations of upper and lower case.',
    sql:"SELECT * FROM crossings\nWHERE lower(account) =\n  'aisha.abbott1@example.com';",
    keys:[['Email as entered','account'],['Lowercase email','lower(account)'],['Email, then time','account, crossed_at']], best:1,
    lesson:'Index what the query asks for.',
    why:'The query asks for lower(account), and the lowercase index stores exactly that. All three spellings land together.',
    notes:['It lists emails the way they were typed.','','Adding time does not change how the emails are stored.'] },
  { title:'Add up the tolls charged to cars.',
    clue:'The log records a toll amount for each trip. Cars make up four in five rows.',
    sql:"SELECT sum(toll) FROM crossings\nWHERE vehicle = 'car';",
    keys:[['Type, then toll','vehicle, toll'],type,['Toll, then type','toll, vehicle']], best:0,
    lesson:'Never open the table.',
    why:'It holds both fields and keeps the cars together, so Postgres can add up the tolls from the index alone.',
    notes:['','Four rows in five match, so reading the whole table is cheaper.','It avoids the table too, but looks for cars under each toll amount. Given both, Postgres would choose this one.'] },
  { title:'Count truck trips since March.',
    clue:'Only 2,570 of the 50,000 trips were by truck, but the date range covers ten months.',
    sql:"SELECT count(*) FROM crossings\nWHERE vehicle = 'truck'\n  AND crossed_at >= '2025-03-01';",
    keys:[type,['Time, then type','crossed_at, vehicle'],['Type, then time','vehicle, crossed_at']], best:2,
    lesson:'Exact match first, range second.',
    why:'Type first puts all the trucks together, and inside that group March onward is one short stretch.',
    notes:['It finds the trucks, then opens the table to check each date.','It reads ten months of every vehicle to find the trucks.',''] },
  { title:'Find the five newest unpaid trips.',
    clue:'There are 501 unpaid trips, all since December 24. Can you match Postgres when it has both indexes?',
    sql:unpaid('DESC'), keys:[paid,time,scan], best:1,
    lesson:'The unpaid trips sit at the end.',
    why:'All the unpaid trips are recent, so starting from the newest finds five within a few rows.',
    notes:['It fetches all 501 unpaid trips to find the newest five.','','It checks all 50,000 trips to find five near the end.'] },
  { title:'Beat Postgres to the five oldest unpaid trips.',
    clue:'All 501 unpaid trips fall between December 24 and 31. Postgres has both indexes. You get at most one.',
    sql:unpaid('ASC'), keys:[paid,time,scan], best:0,
    why:'Postgres assumes unpaid trips are spread evenly through the year, so it started in January and passed 49,005 paid trips before it had five. The payment index goes straight to the 501 unpaid ones.',
    notes:['','It opened 981 pages of the table, plus 135 of its own.','It reads each of the 1,000 pages once.'] },
]

export const columns = ['paid','crossed_at','vehicle','plate','account','toll']
export function custom(keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length>2 || new Set(keys).size!==keys.length ||
      keys.some(k=>!columns.includes(k))) throw Error('Choose one or two different columns.')
  return keys.join(', ')
}

function nodes(p) {
  return [p['Node Type']+(p['Index Name']?' on '+p['Index Name']:''),...(p.Plans||[]).flatMap(nodes)]
}

export function explainCustom({nodes,pages}) {
  const uses=text=>nodes.some(n=>n.endsWith(text))
  if(nodes.includes('Seq Scan')) return 'Postgres skipped this index and read the whole table.'
  if(uses('_paid_crossed_at')) return 'Payment status groups the unpaid trips. Time puts the oldest five first, so no sort is needed. That index fills 194 pages. A partial index, (crossed_at) WHERE NOT paid, does the same in 4.'
  if(uses('_crossed_at_paid')) return 'Payment status is checked inside the index, so paid trips never open the table. The search still starts in January.'
  if(nodes.some(n=>n.startsWith('Bitmap'))) return 'Postgres looked for unpaid trips under each value of the first column, then fetched all 501 to find the oldest five.'
  if(!nodes.includes('Sort')) return 'Postgres read trips in time order until it found five unpaid ones.'
  return pages>22 ? 'The 501 unpaid trips sit on just 20 pages, but this order keeps jumping between them.'
    : 'Postgres fetched all 501 unpaid trips from 20 pages to find the oldest five.'
}

// The same layout as EXPLAIN (ANALYZE, BUFFERS) in psql, from the plan that was scored.
export function planText(p, depth=0) {
  const pad=' '.repeat(depth?depth*6-4:0), f=n=>n.toFixed(2), t=n=>n.toFixed(3)
  const scan=p['Node Type']+(p['Scan Direction']==='Backward'?' Backward':'')
  const name=p['Index Name']?(scan.startsWith('Bitmap')?' on ':' using ')+p['Index Name']:''
  const table=p['Relation Name']?' on '+p['Relation Name']:''
  const lines=[pad+(depth?'->  ':'')+scan+name+table+
    `  (cost=${f(p['Startup Cost'])}..${f(p['Total Cost'])} rows=${p['Plan Rows']} width=${p['Plan Width']})`+
    ` (actual time=${t(p['Actual Startup Time'])}..${t(p['Actual Total Time'])} rows=${f(p['Actual Rows'])} loops=${p['Actual Loops']})`]
  const detail=(label,value)=>{ if(value!==undefined&&value!=='')lines.push(' '.repeat(depth*6+2)+label+': '+value) }
  detail('Sort Key',p['Sort Key']?.join(', '))
  if(p['Sort Method'])detail('Sort Method',`${p['Sort Method']}  ${p['Sort Space Type']}: ${p['Sort Space Used']}kB`)
  detail('Recheck Cond',p['Recheck Cond'])
  detail('Index Cond',p['Index Cond'])
  detail('Filter',p.Filter)
  detail('Rows Removed by Filter',p['Rows Removed by Filter']||undefined)
  detail('Heap Fetches',p['Heap Fetches'])
  if(p['Exact Heap Blocks'])detail('Heap Blocks','exact='+p['Exact Heap Blocks'])
  detail('Index Searches',p['Index Searches'])
  detail('Buffers',[['hit','Shared Hit Blocks'],['read','Shared Read Blocks']].filter(([,k])=>p[k]).map(([k,v])=>k+'='+p[v]).join(' ').replace(/^/,'shared '))
  return [...lines,...(p.Plans||[]).map(child=>planText(child,depth+1))].join('\n')
}

export async function measure(db,i,keys) {
  const round=rounds[i], definitions=keys?[custom(keys)]:round.keys.map(k=>k[1])
  const indexes=definitions.map((def,j)=>def===null?null:'idx_'+j+'_'+def.replace(/[^a-z_]+/g,'_'))
  const plans=[]
  // Each candidate sees the same frozen table. Rollback restores all indexes between trials.
  await db.exec('BEGIN')
  try {
    for (const [j,def] of definitions.entries())
      if(def!==null)await db.exec(`CREATE INDEX ${indexes[j]} ON crossings (${def})`)
    for (const keep of keys?[0]:[0,1,2,i>=6?'all':'none']) {
      await db.exec('SAVEPOINT trial')
      for (const [k,name] of indexes.entries())
        if (name && keep!=='all' && k!==keep) await db.exec('DROP INDEX '+name)
      await db.query(round.sql) // Warm visibility checks before counting buffer visits.
      const result=await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+round.sql)
      const plan=result.rows[0]['QUERY PLAN'][0].Plan
      plans.push({elapsed:result.rows[0]['QUERY PLAN'][0]['Execution Time'],
        pages:plan['Shared Hit Blocks']+plan['Shared Read Blocks'],nodes:nodes(plan),plan})
      await db.exec('ROLLBACK TO trial')
    }
    return plans
  } finally {
    await db.exec('ROLLBACK')
  }
}

