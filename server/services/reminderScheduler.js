const cron = require('node-cron');
const { sendEventReminder, sendIncompleteOrderEmail } = require('./emailService');
const { expireUnpaidHolds } = require('./inventoryService');
const supabase = require('../lib/supabase');

const day = ms => new Date(ms + 5 * 3600000).toISOString().slice(0,10);

async function recoverIncompleteOrders(now = Date.now(), eventId = null, options = {}) {
  const { manual = false, includeReminded = false } = options;
  let q = supabase.from('purchases')
    .select('id, event_id, buyer_name, buyer_email, transfer_ref, access_token, total_amount, status, created_at, events(name, venue)')
    .in('status', manual ? ['awaiting_transfer', 'expired', 'whatsapp_pending', 'correction_requested'] : ['awaiting_transfer', 'expired'])
    .order('created_at', { ascending: false })
    .limit(manual ? 500 : 50);

  if (!manual) {
    const minAgeIso = new Date(now - 15 * 60000).toISOString();
    const maxAgeIso = new Date(now - 24 * 3600000).toISOString();
    q = q.is('proof_submitted_at', null).is('recovery_reminded_at', null).lte('created_at', minAgeIso).gte('created_at', maxAgeIso);
  } else if (!includeReminded) {
    q = q.is('recovery_reminded_at', null);
  }
  if (eventId) q = q.eq('event_id', eventId);

  const { data, error } = await q;
  if (error || !data?.length) return { sent: 0, matched: 0 };

  const clientBase = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
  const seen = new Set();
  let sent = 0, failed = 0;
  for (const p of data) {
    const email = String(p.buyer_email || '').trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const slug = String(p.events?.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || p.event_id;
    const resumeUrl = p.access_token
      ? `${clientBase}/events/${slug}#order=${p.id}&token=${p.access_token}`
      : `${clientBase}/events/${slug}`;
    try {
      await sendIncompleteOrderEmail({
        buyerEmail: email,
        buyerName: p.buyer_name,
        eventName: p.events?.name || 'Faisalabad Times Event',
        eventVenue: p.events?.venue || '',
        orderRef: p.transfer_ref || p.id.slice(-8).toUpperCase(),
        totalAmount: p.total_amount,
        resumeUrl,
      });
      await supabase.from('purchases').update({ recovery_reminded_at: new Date(now).toISOString() }).eq('id', p.id);
      sent++;
    } catch {
      failed++;
    }
  }
  return { sent, failed, matched: seen.size };
}

async function maintenance(now=Date.now()) {
  const expired=await expireUnpaidHolds();
  for (const [table,column,cutoff] of [
    ['ft_portal','expires_at',now],
    ['admin_sessions','expires_at',now],
    ['rate_limits','updated_at',now-7*86400000],
  ]) {
    const {error}=await supabase.from(table).delete().lt(column,new Date(cutoff).toISOString());
    if (error) throw error;
  }
  // Free-tier housekeeping: prune old analytics/scan/activity logs safely
  const d90 = new Date(now - 90 * 86400000).toISOString().slice(0, 10);
  const ts90 = new Date(now - 90 * 86400000).toISOString();
  const ts180 = new Date(now - 180 * 86400000).toISOString();
  const ts45 = new Date(now - 45 * 86400000).toISOString();
  await supabase.from('ft_event_funnel').delete().lt('day', d90).then(() => {}).catch(() => {});
  await supabase.from('ft_event_sources').delete().lt('day', d90).then(() => {}).catch(() => {});
  await supabase.from('ft_pass_scans').delete().lt('scanned_at', ts90).then(() => {}).catch(() => {});
  await supabase.from('ft_activity').delete().lt('timestamp', ts180).then(() => {}).catch(() => {});
  await supabase.from('purchases').delete().eq('status', 'expired').is('proof_submitted_at', null).lt('created_at', ts45).then(() => {}).catch(() => {});

  await recoverIncompleteOrders(now).catch(() => {});
  await require('./orderAlerts').retryAlerts();
  await require('./retention').cleanup(now);
  return expired;
}

async function reminders(now=Date.now()) {
  const tomorrow=day(now+86400000);
  const end=day(now+2*86400000);
  let sent=0,failed=0;
  for (let offset=0;;offset+=200) {
    const {data,error}=await supabase.from('purchases')
      .select('id,buyer_name,buyer_email,reminder_day,events!inner(name,date,venue),tickets(voided,seat_categories(name))')
      .eq('status','completed')
      .gte('events.date',tomorrow+'T00:00:00+05:00')
      .lt('events.date',end+'T00:00:00+05:00')
      .order('id').range(offset,offset+199);
    if(error) throw error;
    for (const p of data) {
      const active=(p.tickets || []).filter(t=>!t.voided);
      if (!active.length || !p.buyer_email || p.reminder_day===tomorrow || !p.events?.date) continue;
      // A concurrent job must still see the old marker to claim delivery.
      const claim=supabase.from('purchases').update({reminder_day:tomorrow})
        .eq('id',p.id).eq('status','completed');
      const result=await (p.reminder_day ? claim.eq('reminder_day',p.reminder_day) : claim.is('reminder_day',null)).select('id');
      if (result.error) throw result.error;
      if (!result.data?.length) continue;
      try {
        await sendEventReminder({buyerEmail:p.buyer_email,buyerName:p.buyer_name,
          eventName:p.events.name,eventDate:p.events.date,eventVenue:p.events.venue,
          quantity:active.length,categoryName:active[0].seat_categories?.name || 'General',purchaseId:p.id});
        sent++;
      } catch {
        failed++;
        const reset=await supabase.from('purchases').update({reminder_day:null}).eq('id',p.id).eq('reminder_day',tomorrow);
        if(reset.error) throw reset.error;
      }
    }
    if (data.length<200) return {sent,failed};
  }
}

if (process.env.TEST_MODE!=='true' && !process.env.VERCEL) {
  const options={timezone:'Asia/Karachi'};
  const run = job => () => job().catch(()=>console.error('Scheduled ticket job failed:',job.name));
  cron.schedule('*/5 * * * *',run(expireUnpaidHolds),options);
  cron.schedule('0 3 * * *',run(maintenance),options);
  cron.schedule('0 10 * * *',run(reminders),options);
}
module.exports={maintenance,reminders,recoverIncompleteOrders};
