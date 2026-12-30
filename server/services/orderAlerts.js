const db = require('../lib/supabase');
const {sendOrderAlert} = require('./emailService');

// Claim the notification before sending. SMTP failures never cancel a saved order.
async function notifyOrder(order) {
  try {
    const claim = await db.from('purchases').update({alert_status:'sending',alert_attempt_at:new Date().toISOString()})
      .eq('id',order.id).eq('status',order.status).eq('alert_status',order.alert_status)
      .eq('alert_id',order.alert_id).select('id,transfer_ref,total_amount,quantity,status,buyer_name,events(name),seat_categories(name)');
    if (claim.error || !claim.data?.length) return false;
    const enriched = { ...order, ...(claim.data[0] || {}) };
    if(order.alert_status==='pending') await require('./webPush').send().catch(()=>{});
    let status='sent';
    try {
      await sendOrderAlert(enriched);
    } catch { status='failed'; }
    const result = await db.from('purchases').update({alert_status:status})
      .eq('id',order.id).eq('alert_id',order.alert_id);
    return !result.error && status==='sent';
  } catch { return false; }
}

async function retryAlerts() {
  const cutoff=new Date(Date.now()-15*60000).toISOString();
  const active=['under_review','whatsapp_pending'];
  const reset=await db.from('purchases').update({alert_status:'failed'}).in('status',active)
    .eq('alert_status','sending').lt('alert_attempt_at',cutoff);
  if (reset.error) throw reset.error;
  const {data,error}=await db.from('purchases').select('id,transfer_ref,total_amount,quantity,status,buyer_name,alert_id,alert_status,events(name),seat_categories(name)')
    .in('status',active).in('alert_status',['pending','failed']).order('alert_attempt_at',{nullsFirst:true}).limit(20);
  if(error) throw error;
  let failures=0;
  for(const row of data) if(!await notifyOrder(row)) failures++;
  return failures;
}
module.exports={notifyOrder,retryAlerts};
