import {gunzipSync} from 'node:zlib'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
// Serve only these versioned package assets, never payment data.
function offlineOcr(){
  const assets={
    'ocr/eng.traineddata':'@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
    'ocr/worker.min.js':'tesseract.js/dist/worker.min.js',
    'ocr/tesseract-core-lstm.wasm.js':'tesseract.js-core/tesseract-core-lstm.wasm.js'
  }
  const read=name=>{
    const bytes=readFileSync(resolve('node_modules',assets[name]))
    return name.endsWith('.traineddata')?gunzipSync(bytes):bytes
  }
  return {name:'offline-ocr',
    configureServer(server){
      server.middlewares.use((req,res,next)=>{
        const name=req.url.slice(1)
        if(!Object.hasOwn(assets,name))return next()
        res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':'application/octet-stream')
        res.end(read(name))
      })
    },
    generateBundle(){
      for(const fileName of Object.keys(assets))this.emitFile({type:'asset',fileName,source:read(fileName)})
    }
  }
}
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react(),offlineOcr()],
  server: {
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true
      }
    }
  }
})