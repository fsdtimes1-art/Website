export default function EventLinks({links}){
  if(!links)return null
  return <div style={{display:'flex',gap:10,flexWrap:'wrap',margin:'14px 0'}}>
    {[['calendar','Add to Calendar'],['maps','Google Maps']].map(([key,label])=>links[key]&&<a key={key} href={links[key]} target="_blank" rel="noopener noreferrer" style={{padding:'12px 14px',fontWeight:600,fontSize:13,color:'#83eafb',background:'#0b1b2b',border:'1px solid #296275',borderRadius:9}}>{label} ↗</a>)}
  </div>
}
