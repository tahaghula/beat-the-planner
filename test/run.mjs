// Independent steps run side by side. Both browser suites need the finished build.
import {spawn} from 'node:child_process'
const run=file=>new Promise(done=>{
  const child=spawn(process.execPath,[file]);let out='',start=Date.now()
  child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d)
  child.on('close',(code,signal)=>{console.log(`--- ${file}: exit ${code??signal}, ${((Date.now()-start)/1000).toFixed(0)} s\n${out}`);done(code)})
})
for(const step of [['test/facts.mjs','scripts/build.mjs'],['test/game.mjs','test/behaviour.mjs']])
  if((await Promise.all(step.map(run))).some(code=>code!==0))process.exit(1)
