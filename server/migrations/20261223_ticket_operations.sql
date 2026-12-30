begin;
create table if not exists public.ft_portal(digest text primary key,email text not null,expires_at timestamptz not null);
create table if not exists public.ft_proof_cleanup(path text primary key,retired_at timestamptz not null default now());
alter table public.ft_portal enable row level security;
alter table public.ft_proof_cleanup enable row level security;
revoke all on public.ft_portal,public.ft_proof_cleanup from public,anon,authenticated;
grant select,insert,delete on public.ft_portal,public.ft_proof_cleanup to service_role;
alter table public.physical_tickets add column if not exists activation_price numeric;
alter table public.purchases add column if not exists proof_digest text, add column if not exists proof_removed_at timestamptz;
create unique index if not exists ft_approved_proof on public.purchases(proof_digest) where status='completed' and proof_digest is not null;
alter table public.admin_access_keys add column if not exists event_id uuid references public.events(id) on delete cascade;
create table if not exists public.ft_collections(
 id uuid primary key default gen_random_uuid(),event_id uuid not null references public.events(id) on delete restrict,
 seller text not null check(length(trim(seller))>0),amount integer not null check(amount<>0),
 reference text not null, actor text not null,created_at timestamptz not null default now(),
 unique(event_id,reference)
);
alter table public.ft_collections enable row level security;
revoke all on public.ft_collections from public,anon,authenticated,service_role;
grant select,insert on public.ft_collections to service_role;
alter table public.admin_sessions add column if not exists mfa_verified boolean not null default false,
  add column if not exists session_id uuid default gen_random_uuid() unique,
  add column if not exists key_id uuid references public.admin_access_keys(id) on delete cascade,
  add column if not exists token_version int default 1;
delete from public.admin_sessions where token_version=1;
alter table public.admin_sessions alter column token_version set default 2;
update storage.buckets set public=false where id='payment-proofs';

create or replace function public.ft_failed_login(p_key text) returns integer
language plpgsql set search_path=public as $$
declare n int;
begin
  insert into rate_limits(key,hits,updated_at) values (p_key,'[0]',now()) on conflict do nothing;
  select case when updated_at < now()-interval '15 minutes' or locked_until<=now()
    then 1 else coalesce((hits->>0)::int,0)+1 end into n from rate_limits where key=p_key for update;
  update rate_limits set hits=jsonb_build_array(n),updated_at=now(),
    locked_until=case when n>=5 then now()+interval '15 minutes' end where key=p_key;
  return n;
end $$;

alter table public.purchases add column if not exists pos_session_id uuid,
  add column if not exists alert_id uuid,
  add column if not exists alert_status text,
  add column if not exists alert_attempt_at timestamptz,
  add column if not exists claimed_promo_id uuid,
  add column if not exists managed_checkout boolean not null default false;

-- Hold, discount and order changes commit together. Physical handover uses previously activated inventory.
create or replace function public.ft_checkout_stock() returns trigger
language plpgsql set search_path=public as $$
declare claim boolean:=false; reserve boolean:=false; release boolean:=false; pid uuid;
begin
  if tg_op='UPDATE' then
    if (new.status='under_review' or (new.status='completed' and old.status in ('whatsapp_pending','awaiting_transfer','under_review','expired','correction_requested')))
      and (nullif(trim(new.proof_storage_path),'') is null or new.proof_submitted_at is null or nullif(trim(new.transaction_ref),'') is null)
      then raise exception 'Payment proof required'; end if;
    if new.status='completed' and old.status in ('awaiting_transfer','expired','correction_requested') then
      raise exception 'Review required'; end if;
  end if;
  if tg_op='INSERT' then
    if not new.managed_checkout then return new; end if;
    claim:=true;
    reserve:=new.status<>'whatsapp_pending';
  elsif tg_op='UPDATE' then
    if old.status=new.status then return new; end if;
    if old.status='whatsapp_pending' and new.status='completed' then reserve:=true; end if;
    if old.status='expired' and new.status='under_review' then
      reserve:=true; claim:=true;
    end if;
    release:=new.status in ('expired','rejected') and old.status in ('awaiting_transfer','correction_requested','under_review','whatsapp_pending');
  else
    release:=old.status in ('awaiting_transfer','correction_requested','under_review','whatsapp_pending');
  end if;
  if reserve then
    if new.quantity is null or new.quantity<1 then raise exception 'Invalid ticket quantity'; end if;
    if not exists(select from seat_categories where id=new.category_id and event_id=new.event_id) then raise exception 'Category does not belong to this event'; end if;
    perform * from reserve_event_seats(new.category_id,new.quantity);
    if not found then raise exception 'Not enough seats available'; end if;
  end if;
  if claim and new.promo_code is not null then
    pid:=new.claimed_promo_id;
    if pid is null then
      select id into pid from promo_codes where upper(trim(code))=upper(trim(new.promo_code))
        and (event_id=new.event_id or event_id is null) order by event_id nulls last limit 1;
    end if;
    update promo_codes set used_count=coalesce(used_count,0)+1 where id=pid and is_active
      and (event_id=new.event_id or event_id is null) and upper(trim(code))=upper(trim(new.promo_code))
      and (expires_at is null or expires_at>now()) and (max_uses is null or used_count<max_uses);
    if not found then raise exception 'Promo no longer available'; end if;
    new.claimed_promo_id:=pid;
  end if;
  if release then
    if old.status<>'whatsapp_pending' then perform * from release_event_seats(old.category_id,old.quantity); end if;
    if old.promo_code is not null then
      pid:=old.claimed_promo_id;
      if pid is null then
        select id into pid from promo_codes where upper(trim(code))=upper(trim(old.promo_code))
          and (event_id=old.event_id or event_id is null) order by event_id nulls last limit 1;
      end if;
      update promo_codes set used_count=greatest(0,used_count-1) where id=pid;
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists ft_checkout_stock on public.purchases;
create trigger ft_checkout_stock before insert or delete or update of status on public.purchases
for each row execute function public.ft_checkout_stock();

create or replace function public.ft_ticket_void() returns trigger language plpgsql set search_path=public as $$
begin
  if new.voided and not coalesce(old.voided,false) then
    if old.scanned then raise exception 'Already scanned'; end if;
    if new.seat_released then perform * from release_event_seats(old.seat_category_id,1); end if;
  end if;
  return new;
end $$;
drop trigger if exists ft_ticket_void on public.tickets;
create trigger ft_ticket_void before update of voided on public.tickets for each row execute function public.ft_ticket_void();

create or replace function public.ft_physical_stock(p_ids uuid[],p_activate boolean,p_actor text,p_force boolean,p_seller text)
returns jsonb language plpgsql set search_path=public as $$
declare r record; n int; released int:=0;
begin
  perform id from physical_tickets where id=any(p_ids) and not coalesce(scanned,false)
    and (status='inactive' or (not p_activate and status='active')) order by id for update;
  get diagnostics n=row_count;
  if n<>cardinality(p_ids) then raise exception 'Tickets changed or scanned. Refresh and retry.'; end if;
  for r in select seat_category_id as cat,count(*)::int as qty from physical_tickets
    where id=any(p_ids) and (p_activate or status='active') group by seat_category_id order by seat_category_id loop
    if p_activate then
      update seat_categories set sold_seats=sold_seats+r.qty,
        total_seats=greatest(total_seats,sold_seats+r.qty)
        where id=r.cat and (p_force or sold_seats+r.qty<=total_seats);
      if not found then raise exception 'Activation would exceed total seats. Review capacity before overriding.'; end if;
    else
      perform * from release_event_seats(r.cat,r.qty);
      released:=released+r.qty;
    end if;
  end loop;
  if p_activate then
    update physical_tickets set activation_price=(select price from seat_categories where id=physical_tickets.seat_category_id), status='active', activated_at=now(),activated_by=p_actor,
      assigned_to=coalesce(nullif(p_seller,''),assigned_to) where id=any(p_ids);
    return jsonb_build_object('activated',n);
  end if;
  update physical_tickets set status='void',voided_at=now(),voided_by=p_actor where id=any(p_ids);
  return jsonb_build_object('voided',n,'activeDecrement',released);
end $$;

create or replace function public.ft_issue(p_purchase uuid,p_rows jsonb) returns setof public.tickets
language plpgsql set search_path=public as $$
declare p purchases%rowtype; n integer; prefix text; t tickets%rowtype;
begin
  select * into strict p from purchases where id=p_purchase for update;
  if p.status<>'completed' or p.added_by='onspot_physical' or jsonb_array_length(p_rows)<>p.quantity then raise exception 'Invalid issuance'; end if;
  return query select * from tickets where purchase_id=p_purchase order by seat_number;
  if found then return; end if;
  perform id from seat_categories where id=p.category_id for update;
  select coalesce(max(substring(seat_number from '-([0-9]+)$')::integer),0) into n from tickets where seat_category_id=p.category_id;
  for t in select * from jsonb_populate_recordset(null::tickets,p_rows) loop
    n:=n+1;
    prefix:=regexp_replace(t.seat_number,'-[0-9]+$','');
    return query insert into tickets(purchase_id,event_id,seat_category_id,seat_number,buyer_name,buyer_email,buyer_phone,qr_code)
      values(p.id,p.event_id,p.category_id,prefix||'-'||lpad(n::text,greatest(3,length(n::text)),'0'),t.buyer_name,t.buyer_email,t.buyer_phone,t.qr_code)
      returning *;
  end loop;
end $$;
CREATE OR REPLACE FUNCTION public.admin_verify_ticket_by_qr(p_qr TEXT, p_expected_event_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phys        public.physical_tickets%ROWTYPE;
  v_ticket      public.tickets%ROWTYPE;
  v_event_name  TEXT;
  v_venue       TEXT;
  v_cat_name    TEXT;
  v_batch_tag   TEXT;
  v_assigned_to TEXT;
  v_is_pr       BOOLEAN;
BEGIN
  -- ── Case A: Physical Ticket ──
  SELECT pt.* INTO v_phys
  FROM public.physical_tickets pt
  WHERE pt.qr_token = p_qr
  FOR UPDATE;

  IF FOUND THEN
    IF p_expected_event_id IS NOT NULL AND v_phys.event_id <> p_expected_event_id THEN
      RETURN jsonb_build_object('valid', false, 'wrongEvent', true, 'ticketType', 'physical', 'message', '❌ Wrong Event — ticket belongs to a different event');
    END IF;
    IF v_phys.status = 'inactive' THEN
      RETURN jsonb_build_object('valid', false, 'ticketType', 'physical', 'message', '❌ Ticket not yet activated / sold');
    END IF;
    IF v_phys.status = 'void' THEN
      RETURN jsonb_build_object('valid', false, 'ticketType', 'physical', 'message', '❌ Ticket has been cancelled / void');
    END IF;

    SELECT COALESCE(b.batch_tag, 'paid'), COALESCE(NULLIF(v_phys.assigned_to, ''), b.assigned_to, '')
      INTO v_batch_tag, v_assigned_to
      FROM public.physical_ticket_batches b WHERE b.id = v_phys.batch_id;

    IF v_phys.scanned THEN
      RETURN jsonb_build_object(
        'valid', false, 'alreadyScanned', true, 'ticketType', 'physical',
        'message', '❌ Already scanned at ' || to_char(v_phys.scanned_at AT TIME ZONE 'Asia/Karachi', 'DD Mon YYYY HH12:MI AM'),
        'ticket', jsonb_build_object(
          'buyerName', 'Physical Ticket',
          'event', (SELECT name FROM public.events WHERE id = v_phys.event_id),
          'eventId', v_phys.event_id,
          'seat', v_phys.serial_code,
          'category', (SELECT name FROM public.seat_categories WHERE id = v_phys.seat_category_id),
          'batchTag', COALESCE(v_batch_tag, 'paid'),
          'assignedTo', COALESCE(v_assigned_to, '')
        )
      );
    END IF;

    UPDATE public.physical_tickets SET scanned = true, scanned_at = NOW() WHERE id = v_phys.id;
    SELECT e.name, e.venue INTO v_event_name, v_venue FROM public.events e WHERE e.id = v_phys.event_id;
    SELECT sc.name INTO v_cat_name FROM public.seat_categories sc WHERE sc.id = v_phys.seat_category_id;

    RETURN jsonb_build_object(
      'valid', true, 'ticketType', 'physical',
      'message', '✅ Ticket verified — Physical Ticket ' || v_phys.serial_code,
      'ticket', jsonb_build_object(
        'buyerName', 'Physical Ticket', 'event', v_event_name, 'eventId', v_phys.event_id,
        'venue', v_venue, 'seat', v_phys.serial_code, 'category', v_cat_name,
        'batchTag', COALESCE(v_batch_tag, 'paid'), 'assignedTo', COALESCE(v_assigned_to, '')
      )
    );
  END IF;

  -- ── Case B: Online E-Ticket ──
  SELECT t.* INTO v_ticket FROM public.tickets t WHERE t.qr_code = p_qr FOR UPDATE;
  IF FOUND THEN
    IF p_expected_event_id IS NOT NULL AND v_ticket.event_id <> p_expected_event_id THEN
      RETURN jsonb_build_object('valid', false, 'wrongEvent', true, 'ticketType', 'eticket', 'message', '❌ Wrong Event — ticket belongs to a different event');
    END IF;

    SELECT (COALESCE(p.total_amount, 0) = 0 OR p.added_by = 'pr') INTO v_is_pr
      FROM public.purchases p WHERE p.id = v_ticket.purchase_id;

    IF v_ticket.voided THEN
      RETURN jsonb_build_object(
        'valid', false, 'ticketType', 'eticket',
        'message', '❌ Ticket has been voided — entry not permitted',
        'ticket', jsonb_build_object(
          'buyerName', v_ticket.buyer_name,
          'event', (SELECT name FROM public.events WHERE id = v_ticket.event_id),
          'eventId', v_ticket.event_id,
          'seat', v_ticket.seat_number,
          'category', (SELECT name FROM public.seat_categories WHERE id = v_ticket.seat_category_id),
          'batchTag', CASE WHEN COALESCE(v_is_pr, false) THEN 'pr' ELSE 'paid' END
        )
      );
    END IF;

    IF v_ticket.scanned THEN
      RETURN jsonb_build_object(
        'valid', false, 'alreadyScanned', true, 'ticketType', 'eticket',
        'message', '❌ Already scanned at ' || to_char(v_ticket.scanned_at AT TIME ZONE 'Asia/Karachi', 'DD Mon YYYY HH12:MI AM'),
        'ticket', jsonb_build_object(
          'buyerName', v_ticket.buyer_name,
          'event', (SELECT name FROM public.events WHERE id = v_ticket.event_id),
          'eventId', v_ticket.event_id,
          'seat', v_ticket.seat_number,
          'category', (SELECT name FROM public.seat_categories WHERE id = v_ticket.seat_category_id),
          'batchTag', CASE WHEN COALESCE(v_is_pr, false) THEN 'pr' ELSE 'paid' END
        )
      );
    END IF;

    UPDATE public.tickets SET scanned = true, scanned_at = NOW() WHERE id = v_ticket.id;
    SELECT e.name, e.venue INTO v_event_name, v_venue FROM public.events e WHERE e.id = v_ticket.event_id;
    SELECT sc.name INTO v_cat_name FROM public.seat_categories sc WHERE sc.id = v_ticket.seat_category_id;

    RETURN jsonb_build_object(
      'valid', true, 'ticketType', 'eticket',
      'message', '✅ Ticket verified — Welcome ' || v_ticket.buyer_name || '!',
      'ticket', jsonb_build_object(
        'buyerName', v_ticket.buyer_name, 'event', v_event_name, 'eventId', v_ticket.event_id,
        'venue', v_venue, 'seat', v_ticket.seat_number, 'category', v_cat_name,
        'batchTag', CASE WHEN COALESCE(v_is_pr, false) THEN 'pr' ELSE 'paid' END
      )
    );
  END IF;

  RETURN jsonb_build_object('valid', false, 'message', '❌ Invalid ticket — QR code not recognized');
END;
$$;

alter table public.admin_access_keys add column if not exists revoked_by text;
alter table public.purchases add column if not exists reminder_day date;
create table if not exists public.ft_activity(
 id uuid primary key default gen_random_uuid(), type text, actor text, action text, detail text,
 "timestamp" timestamptz not null default now()
);
alter table public.ft_activity enable row level security;
revoke all on public.ft_activity from public,anon,authenticated,service_role;
grant select,insert on public.ft_activity to service_role;

create or replace function public.ft_record_change() returns trigger language plpgsql set search_path=public as $$
begin
 if tg_table_name='admin_access_keys' then
   if old.is_active and not new.is_active then
     insert into ft_activity(type,actor,action,detail) values('access_key',new.revoked_by,'Revoked '||new.role||' key',new.label);
   end if;
 elsif tg_op='DELETE' then
   insert into ft_activity(type,actor,action,detail) values('order_review',coalesce(current_setting('ft.actor',true),'system'),'Removed order '||old.id,old.status||' / PKR '||old.total_amount);
 elsif new.reviewed_at is distinct from old.reviewed_at then
   insert into ft_activity(type,actor,action,detail) values('order_review',new.reviewed_by,'Order '||new.id||' / '||new.status,'PKR '||new.total_amount);
 end if;
 return null;
end $$;
drop trigger if exists ft_log_order on public.purchases;
create trigger ft_log_order after update of reviewed_at or delete on public.purchases for each row execute function public.ft_record_change();
drop trigger if exists ft_log_key on public.admin_access_keys;
create trigger ft_log_key after update of is_active on public.admin_access_keys for each row execute function public.ft_record_change();

create or replace function public.ft_delete_order(p_id uuid,p_status text,p_pos boolean,p_actor text)
returns boolean language plpgsql set search_path=public as $$
declare p purchases%rowtype; n integer;
begin
 select * into p from purchases where id=p_id and status=p_status for update;
 if not found then return false; end if;
 if p_pos or p.status='completed' or exists(select from tickets where purchase_id=p.id) then return false;
 end if;
 perform set_config('ft.actor',p_actor,true);
 delete from purchases where id=p.id;
 return true;
end $$;
alter table public.admin_sessions add column if not exists push_subscription jsonb;
create or replace function public.ft_check_receipt() returns trigger language plpgsql set search_path=public as $$
declare received numeric;
begin
 perform id from events where id=new.event_id for update;
 if new.amount<0 then
   select coalesce(sum(amount),0) into received from ft_collections where event_id=new.event_id and seller=new.seller;
   if received+new.amount<0 then raise exception 'Reversal exceeds collections'; end if;
 end if;
 return new;
end $$;
drop trigger if exists ft_check_receipt on public.ft_collections;
create trigger ft_check_receipt before insert on public.ft_collections for each row execute function public.ft_check_receipt();
create or replace function public.ft_retire_proof() returns trigger language plpgsql set search_path=public as $$
begin
 if old.proof_storage_path is not null and (tg_op='DELETE' or (new.proof_storage_path is not null and old.proof_storage_path<>new.proof_storage_path)) then
   insert into ft_proof_cleanup(path) values(old.proof_storage_path) on conflict do nothing;
 end if;
 return null;
end $$;
drop trigger if exists ft_retire_proof on public.purchases;
create trigger ft_retire_proof after update of proof_storage_path or delete on public.purchases for each row execute function public.ft_retire_proof();
create or replace function public.ft_protect_stock() returns trigger language plpgsql set search_path=public as $$
begin
 if old.status<>'inactive' or old.scanned then raise exception 'Retain activated or voided stock'; end if;
 return old;
end $$;
drop trigger if exists ft_protect_stock on public.physical_tickets;
create trigger ft_protect_stock before delete on public.physical_tickets for each row execute function public.ft_protect_stock();
do $$
declare t text; f regprocedure;
begin
  foreach t in array array['admin_access_keys','admin_sessions','rate_limits','promo_codes','event_waitlist','physical_batch_print_logs','purchases','tickets','physical_tickets'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to service_role',t);
  end loop;
  for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
    ('ft_check_receipt','ft_retire_proof','ft_protect_stock','ft_record_change','ft_delete_order','ft_failed_login','ft_ticket_void','ft_physical_stock','ft_issue','ft_checkout_stock','admin_verify_ticket_by_qr',
    'claim_promo_code','release_promo_code','reserve_event_seats','release_event_seats') loop
    execute format('revoke execute on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
commit;
