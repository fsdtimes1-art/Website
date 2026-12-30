// Optional test dependency: @electric-sql/pglite. Never connects to Supabase.
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const read = file => require('fs').readFileSync(__dirname+'/../migrations/'+file+'.sql','utf8')
async function main(){
 const db=new PGlite()
 const run=sql=>db.exec(sql)
 const val=async sql=>Object.values((await db.query(sql)).rows[0])[0]
 const uid=()=>"'"+require('crypto').randomUUID()+"'"
 const e=uid(),c=uid(),p=uid(),d=uid(),t=uid(),k=uid()
 await run(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create function uuid_generate_v4() returns uuid language sql as 'select gen_random_uuid()';
 create schema storage; create table storage.buckets(id text primary key,name text,public boolean);
 create table events(id uuid primary key,name text,venue text);
 create table seat_categories(id uuid primary key,name text,price numeric default 750,total_seats int,sold_seats int,event_id uuid);
 create table purchases(id uuid primary key,status text,event_id uuid,total_amount numeric);
 create table tickets(id uuid primary key default gen_random_uuid(),event_id uuid,purchase_id uuid,seat_category_id uuid,seat_number text,qr_code text,buyer_name text,buyer_phone text,buyer_email text,scanned boolean default false,scanned_at timestamptz,voided boolean default false);
 create table physical_ticket_batches(id uuid primary key);
 create table physical_tickets(id uuid primary key,event_id uuid,batch_id uuid,seat_category_id uuid,serial_code text,qr_token text,scanned boolean default false,scanned_at timestamptz,status text,activated_at timestamptz,activated_by text);
 `)
 await run(read('20261222_direct_transfer_checkout'))
 const migration=read('20261223_ticket_operations')+'\n'+read('20261224_live_tickets')+'\n'+read('20261225_early_bird')
 await run(migration)
 await run(migration)
 await run(`
 insert into events(id,name) values(${e},'Demo');
 insert into seat_categories(id,name,total_seats,sold_seats,event_id) values(${c},'VIP',2,0,${e});
 insert into promo_codes(id,event_id,code,discount_type,discount_value,max_uses) values(${d},${e},'SAVE','flat',10,1);
 insert into physical_tickets(id,event_id,seat_category_id,status,serial_code,qr_token) values(${t},${e},${c},'inactive','PT-1','physical');
 `)
 const order=id=>`insert into purchases(id,event_id,category_id,quantity,status,managed_checkout,promo_code,claimed_promo_id) values(${id},${e},${c},1,'awaiting_transfer',true,'SAVE',${d})`
 await run("update events set early_percent=20,early_limit=1")
 const early=id=>order(id).replace('promo_code,claimed_promo_id','early_units,early_saving').replace(/'SAVE',.*$/, '1,150)')
 await assert.rejects(run(order(p)),/Early bird/)
 await run(early(p))
 assert.equal(await val('select early_used from seat_categories'),1)
 await assert.rejects(run(early(k)),/Early bird/)
 await run("update purchases set status='expired'")
 assert.equal(await val('select early_used from seat_categories'),0)
 await run("delete from purchases; update events set early_percent=0,early_limit=null")
 await run(order(p))
 await assert.rejects(run(order(k)),/Promo/)
 const seats=()=>val('select sold_seats from seat_categories')
 assert.equal(await seats(),1)
 await run("update purchases set status='correction_requested'; update purchases set status='expired';")
 assert.equal(await seats(),0)
 assert.equal(await val('select used_count from promo_codes'),0)
 await assert.rejects(run("update purchases set status='under_review'"),/Payment proof required/)
 await run("update purchases set status='under_review',proof_storage_path='fixture',proof_submitted_at=now(),transaction_ref='fixture';update purchases set status='completed';")
 const issue=`select * from ft_issue(${p},'[{"seat_number":"VIP-001","qr_code":"ticket"}]')`
 await run(issue); await run(issue)
 assert.equal(await val('select count(*)::int from tickets'),1)
 const ops=read('20261231_admin_operations')
 await run(ops); await run(ops)
 await run("begin; update purchases set total_amount=750,reviewed_at=now(),added_by='direct_transfer'")
 const undo="select ft_undo_approval(id,'owner','Incorrect credit',reviewed_at) from purchases"
 await run("update tickets set scanned=true")
 assert.equal(await val(undo),false)
 await run("update tickets set scanned=false; update tickets set voided=true")
 assert.equal(await val(undo),false)
 await run("update tickets set voided=false")
 assert.equal(await val(undo),true)
 assert.equal(await val(undo),false)
 assert.equal(await seats(),1)
 assert.equal(await val("select status from purchases"),'under_review')
 assert.equal(await val("select proof_storage_path from purchases"),'fixture')
 assert.equal(await val("select voided and ft_suspended and qr_code<>'ticket' from tickets"),true)
 assert.equal(await val("select count(*)::int from ft_order_notes"),1)
 assert.equal(await val("select has_table_privilege('anon','ft_order_notes','select')"),false)
 assert.equal(await val("select has_function_privilege('authenticated','ft_undo_approval(uuid,text,text,timestamptz)','execute')"),false)
 await run("savepoint recheck; update purchases set status='rejected'")
 assert.equal(await seats(),0)
 await run("rollback to recheck; update purchases set status='completed'")
 assert.equal(await val("select not voided and not ft_suspended and qr_code<>'ticket' from tickets"),true)
 assert.equal(await seats(),1)
 await run('rollback')
 const activate=`select ft_physical_stock(array[${t}::uuid],true,'test',false,'seller')`
 await run(activate)
 await assert.rejects(run(activate),/changed/)
 assert.equal(await seats(),2)
 const scan=code=>val(`select admin_verify_ticket_by_qr('${code}',${e})`)
 await run("update events set dynamic_qr=true")
 assert.equal(await val('select dynamic_qr from tickets'),false)
 await run("insert into tickets(id,purchase_id,event_id,seat_category_id,seat_number,qr_code) select gen_random_uuid(),purchase_id,event_id,seat_category_id,'VIP-002','latent' from tickets")
 assert.equal((await scan('latent')).valid,false)
 await run("update tickets set live_qr_hash=encode(sha256(convert_to('FTL1.demo','UTF8')),'hex'),live_qr_expires_at=now()-interval '1 minute' where dynamic_qr")
 assert.equal((await scan('FTL1.demo')).valid,false)
 await run("update tickets set live_qr_expires_at=now()+interval '1 minute' where dynamic_qr")
 for(const code of ['ticket','physical','FTL1.demo']){
   assert.equal((await scan(code)).valid,true)
   assert.equal((await scan(code)).alreadyScanned,true)
 }
 await assert.rejects(run(`select ft_physical_stock(array[${t}::uuid],false,'test',false,'')`),/scanned/)
 assert.equal(await val("select has_table_privilege('anon','admin_sessions','select')"),false)
 assert.equal(await val("select has_function_privilege('anon','admin_verify_ticket_by_qr(text,uuid)','execute')"),false)
 for(let n=1;n<=5;n++) assert.equal(await val("select ft_failed_login('login:local')"),n)
 assert.equal(await val('select locked_until>now() from rate_limits'),true)
 assert.equal(await val("select count(*)::int from ft_activity"),1)
 assert.match(await val("select action from ft_activity"),/Removed order/)
 await run("update purchases set reviewed_at=now(),reviewed_by='owner'")
 assert.equal(await val("select count(*)::int from ft_activity"),2)
 assert.equal(await val("select ft_delete_order("+p+",'completed',false,'owner')"),false)
 await run("update purchases set added_by='onspot_eticket'")
 assert.equal(await val("select ft_delete_order("+p+",'completed',true,'owner')"),false)
 await assert.rejects(run("update tickets set voided=true,seat_released=true"),/Already scanned/)
 assert.equal(await seats(),2)
 await run("update seat_categories set total_seats=3")
 await run("insert into purchases(id,category_id,event_id,status,quantity,managed_checkout,added_by) values("+k+","+c+","+e+",'completed',1,true,'onspot_eticket')")
 assert.equal(await seats(),3)
 assert.equal(await val("select ft_delete_order("+k+",'completed',true,'owner')"),false)
 assert.equal(await seats(),3)
 assert.equal(await val("select activation_price::int from physical_tickets"),750)
 await run("insert into ft_collections(event_id,seller,amount,reference,actor) values("+e+",'seller',250,'ABC','owner')")
 await assert.rejects(run("insert into ft_collections(event_id,seller,amount,reference,actor) values("+e+",'seller',250,'ABC','owner')"),/duplicate/)
 assert.equal(await val("select has_table_privilege('anon','ft_collections','select')"),false)
 await assert.rejects(run("insert into ft_collections(event_id,seller,amount,reference,actor) values("+e+",'seller',-251,'REV','owner')"),/exceeds/)
 await assert.rejects(run("delete from physical_tickets"),/Retain/)
 await run("update purchases set proof_storage_path='replacement' where id="+p)
 assert.equal(await val("select count(*)::int from ft_proof_cleanup"),1)
 const backup=await db.dumpDataDir()
 const recovered=await PGlite.create({loadDataDir:backup})
 assert.equal((await recovered.query('select sum(amount)::int as received from ft_collections')).rows[0].received,250)
 assert.equal((await recovered.query('select count(*)::int as issued from tickets')).rows[0].issued,2)
 await recovered.close()
 await db.close()
 console.log('PostgreSQL operations tests passed')
}
main().catch(err=>{console.error(err.stack,err.where,err.position);process.exitCode=1})
