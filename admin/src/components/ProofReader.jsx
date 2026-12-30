import {useEffect,useState} from 'react'
import {extractProof} from '../lib/proofText.mjs'

export default function ProofReader({src,order}){
  const [result,setResult]=useState(null),[status,setStatus]=useState('Reading screenshot…')
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    let stopped=false,worker
    const stop=()=>{stopped=true;worker?.terminate()}
    const failed=()=>{if(!stopped)setStatus('Could not read this image. Check the original manually.');stop()}
    const timeout=setTimeout(failed,60000)
    async function read(){
      setStatus('Reading screenshot…')
      const {createWorker}=await import('tesseract.js')
      if(stopped)return
      worker=await createWorker('eng',1,{gzip:false,cacheMethod:'none',workerPath:'/ocr/worker.min.js',workerBlobURL:false,
        corePath:'/ocr/tesseract-core-lstm.wasm.js',langPath:'/ocr',errorHandler:failed})
      if(stopped)return worker.terminate()
      const {data}=await worker.recognize(src)
      if(!stopped){setResult(extractProof(data.text));setStatus('')}
    }
    read().catch(failed).finally(()=>{clearTimeout(timeout);stop()})
    return ()=>{clearTimeout(timeout);stop()}
  },[src,retry])
  return <div style={{padding:14,background:'#151c26',borderRadius:10,marginTop:12,lineHeight:1.7,fontSize:13}}>
    <strong>Screenshot check</strong>
    {status&&<p role="status">{status} {status.startsWith('Could')&&<button type="button" className="btn-secondary" onClick={()=>setRetry(n=>n+1)}>Retry</button>}</p>}
    {result&&[['Amount',result.amount,Number(order.total_amount)],['Transaction ID',result.ref,order.transaction_ref?.trim().toUpperCase()]].map(([key,value,expected])=>
      <p key={key} style={{overflowWrap:'anywhere',color:value==null?'#cbd5e1':value===expected?'#7ce4bd':'#ffb15b'}}>{key} · {value==null?'Unclear':(key==='Amount'?'PKR ':'')+value+(value===expected?' · Matches order':' · Check mismatch')}</p>)}
    <small>Read on this device. Verify the credit in the bank account before approving.</small>
  </div>
}
