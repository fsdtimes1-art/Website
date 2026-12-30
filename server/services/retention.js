const db=require('../lib/supabase');
async function cleanup(now=Date.now()){
  const days=Number(process.env.PROOF_RETENTION_DAYS);
  if(!Number.isInteger(days)||days<1) return 0;
  const cutoff=new Date(now-days*86400000).toISOString();
  const bucket=db.storage.from('payment-proofs');
  const {data,error}=await db.from('purchases').select('id,status,proof_storage_path,proof_submitted_at,reviewed_at,events(date,end_time)')
    .in('status',['completed','rejected']).lt('proof_submitted_at',cutoff)
    .is('proof_removed_at',null).order('proof_submitted_at').limit(500);
  if(error)throw error;
  let count=0;
  for(const row of data){
    const evEnd = Date.parse(row.events?.end_time || row.events?.date);
    if(!row.proof_storage_path?.startsWith('proofs/')||!Number.isFinite(evEnd)||(evEnd + 86400000 > now)||
      !(evEnd < Date.parse(cutoff))||!(Date.parse(row.reviewed_at)<Date.parse(cutoff)))continue;
    const result=await bucket.remove([row.proof_storage_path]);
    if(result.error) throw result.error;
    const updated=await db.from('purchases').update({proof_removed_at:new Date(now).toISOString(),proof_storage_path:null})
      .eq('id',row.id).eq('status',row.status).eq('proof_storage_path',row.proof_storage_path);
    if(updated.error) throw updated.error;
    if(++count>=50)break;
  }
  const retired=await db.from('ft_proof_cleanup').select('path').lt('retired_at',cutoff).limit(50);
  if(retired.error)throw retired.error;
  for(const {path} of retired.data){
    if(!path.startsWith('proofs/'))continue;
    const result=await bucket.remove([path]);
    if(result.error) throw result.error;
    await db.from('ft_proof_cleanup').delete().eq('path',path);
    count++;
  }
  return count;
}
module.exports={cleanup};
