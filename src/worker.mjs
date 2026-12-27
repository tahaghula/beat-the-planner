import {PGlite} from '@electric-sql/pglite'
import {measure} from './engine.mjs'

async function expand(bytes) {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

let db
onmessage=async ({data})=>{
  try {
    if(data.assets) {
      const [wasm,fs,init,seed]=data.assets
      const [pgliteWasmModule,fsBundle,initdbWasmModule]=await Promise.all([
        expand(wasm).then(WebAssembly.compile),expand(fs).then(b=>new Blob([b])),
        expand(init).then(WebAssembly.compile)])
      db=new PGlite({pgliteWasmModule,fsBundle,initdbWasmModule,
        loadDataDir:new File([seed],'seed.tar.gz',{type:'application/x-gzip'})})
      await db.waitReady
      await db.exec("SET timezone='UTC'; SET default_statistics_target=200")
      postMessage({ready:true})
    } else {
      postMessage({plans:await measure(db,data.index,data.keys)})
    }
  } catch (error) {
    console.error(error)
    postMessage({error:true})
  }
}
