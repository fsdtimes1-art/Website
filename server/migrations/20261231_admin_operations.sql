begin;
create table if not exists public.ft_order_notes (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  actor text not null,
  body text not null check (char_length(trim(body)) between 1 and 1000),
  kind text not null default 'note' check (kind in ('note','undo')),
  created_at timestamptz not null default now()
);
create index if not exists ft_notes_order on public.ft_order_notes(purchase_id,created_at desc);
create table if not exists public.ft_event_checks (
  id text primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  item text not null,
  done boolean not null,
  actor text not null,
  updated_at timestamptz not null default now(),
  unique(event_id,item)
);
alter table public.ft_order_notes enable row level security;
alter table public.ft_event_checks enable row level security;
revoke all on public.ft_order_notes,public.ft_event_checks from public,anon,authenticated,service_role;
grant select,insert on public.ft_order_notes to service_role;
grant select,insert,update on public.ft_event_checks to service_role;

alter table public.tickets add column if not exists ft_suspended boolean not null default false,
  add column if not exists wallet_digest text;
-- The existing void trigger releases inventory only when seat_released is true.
-- Keep the reserved seats and rotate every credential while holding ticket locks.
create or replace function public.ft_undo_approval(p_id uuid,p_actor text,p_reason text,p_reviewed timestamptz)
returns boolean language plpgsql set search_path=public as $$
declare p purchases%rowtype; e events%rowtype; n integer;
begin
  if coalesce(length(trim(p_reason)),0) not between 5 and 1000 then return false; end if;
  select * into p from purchases where id=p_id for update;
  if not found or p.status is distinct from 'completed' or not coalesce(p.managed_checkout,false)
    or coalesce(p.added_by,'') not in ('','direct_transfer','whatsapp')
    or coalesce(p.total_amount,0)<=0 or p.proof_storage_path is null or p.proof_submitted_at is null
    or p.reviewed_at is null or p.reviewed_at is distinct from p_reviewed
    or coalesce(p.quantity,0)<1 then return false; end if;
  select * into e from events where id=p.event_id for update;
  if not found or coalesce(to_jsonb(e)->>'venue_state','cloud') <> 'cloud' then return false; end if;
  perform id from tickets where purchase_id=p.id order by id for update;
  get diagnostics n = row_count;
  if n<>p.quantity or exists(select 1 from tickets t where t.purchase_id=p.id and
    (t.scanned or t.scanned_at is not null or t.voided or t.seat_released or t.ft_suspended
     or coalesce(to_jsonb(t)->>'refund_status','none') not in ('','none'))) then return false; end if;
  update tickets set ft_suspended=true,voided=true,seat_released=false,
    qr_code=gen_random_uuid()::text,live_qr_hash=null,live_qr_expires_at=null,wallet_digest=null
    where purchase_id=p.id;
  update purchases set status='under_review',reviewed_by=p_actor,reviewed_at=now(),
    review_reason=null,email_status='pending',email_error=null where id=p.id;
  insert into ft_order_notes(purchase_id,actor,body,kind) values(p.id,p_actor,trim(p_reason),'undo');
  return true;
end $$;
revoke all on function public.ft_undo_approval(uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.ft_undo_approval(uuid,text,text,timestamptz) to service_role;

-- Only tickets suspended by undo can be restored. Ordinary voids stay final.
create or replace function public.ft_restore_approval() returns trigger language plpgsql set search_path=public as $$
begin
  if old.status='under_review' and new.status='completed' then
    update tickets set voided=false,ft_suspended=false where purchase_id=new.id and ft_suspended;
  end if;
  return new;
end $$;
revoke all on function public.ft_restore_approval() from public,anon,authenticated;
drop trigger if exists ft_restore_approval on public.purchases;
create trigger ft_restore_approval after update of status on public.purchases
for each row execute function public.ft_restore_approval();
commit;
