const db=require('../lib/supabase');
const origins=new Set(['https://fcm.googleapis.com','https://updates.push.services.mozilla.com','https://web.push.apple.com']);
function publicKey(){
  const {VAPID_PUBLIC_KEY:key,VAPID_PRIVATE_KEY:secret,VAPID_SUBJECT:subject,TEST_MODE}=process.env;
  return TEST_MODE!=='true'&&key&&secret&&subject?key:null;
}
function valid(s){
  try {
    const url=new URL(s.endpoint);
    return origins.has(url.origin)&&!url.username&&!url.password&&url.href.length<=2048 &&
      /^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh)&&/^[A-Za-z0-9_-]{22}$/.test(s.keys.auth);
  }catch{return false}
}
async function send(){
  if(!publicKey())return;
  const mod = await import('web-push');
  const push = mod.default || mod;
  const {data}=await db.from('admin_sessions').select('session_id,push_subscription')
    .eq('role','admin').eq('revoked',false).gte('expires_at',new Date().toISOString());
  const subs=new Map();
  for(const row of data||[]) if(valid(row.push_subscription)) subs.set(row.push_subscription.endpoint,row);
  await Promise.allSettled([...subs.values()].map(async row=>{
    try{
      await push.sendNotification(row.push_subscription,JSON.stringify({title:'Faisalabad Times',body:'New ticket activity. Open orders to review.'}),
        {TTL:300,timeout:4000,vapidDetails:{subject:process.env.VAPID_SUBJECT,publicKey:publicKey(),privateKey:process.env.VAPID_PRIVATE_KEY}});
    }catch(err){
      if([404,410].includes(err.statusCode))await db.from('admin_sessions').update({push_subscription:null}).eq('session_id',row.session_id);
    }
  }));
}
module.exports={valid,send,publicKey};
