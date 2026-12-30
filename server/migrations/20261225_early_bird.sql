begin;
alter table public.events add column if not exists event_type text,
 add column if not exists early_percent integer not null default 0 check (early_percent between 0 and 100),
 add column if not exists early_until timestamptz,
 add column if not exists early_limit integer check (early_limit>0);
alter table public.seat_categories add column if not exists early_used integer not null default 0 check (early_used>=0);
alter table public.purchases add column if not exists early_units integer not null default 0,
 add column if not exists early_saving numeric not null default 0;

-- Run before ft_checkout_stock and lock the same category for the entire transaction.
create or replace function public.ft_bird_stock() returns trigger language plpgsql set search_path=public as $$
declare ev events%rowtype; c seat_categories%rowtype; units integer:=0; saving numeric:=0;
begin
 if tg_op='INSERT' then
   if not new.managed_checkout or new.added_by in ('manual','pr_comp','onspot_physical') then return new; end if;
   select * into strict ev from events where id=new.event_id for share;
   select * into strict c from seat_categories where id=new.category_id and event_id=new.event_id for update;
   if ev.early_percent>0 and (ev.early_until is null or ev.early_until>clock_timestamp()) and c.price>0 then
     units:=least(new.quantity,greatest(0,coalesce(ev.early_limit-c.early_used,new.quantity)));
     saving:=units*round(c.price::numeric*ev.early_percent/100,2);
   end if;
   if new.early_units<>units or new.early_saving<>saving then
     raise exception 'Early bird availability changed. Refresh to check the new price.';
   end if;
 elsif tg_op='DELETE' then
   if old.status not in ('rejected','expired') and old.early_units>0 then
     update seat_categories set early_used=early_used-old.early_units where id=old.category_id;
   end if;
   return old;
 elsif old.early_units>0 and old.status<>new.status then
   if new.status in ('expired','rejected') and old.status not in ('expired','rejected') then
     units:=-old.early_units;
   elsif old.status='expired' and new.status='under_review' then
     units:=old.early_units;
     select * into strict ev from events where id=new.event_id for share;
     select * into strict c from seat_categories where id=new.category_id for update;
     if c.early_used+units>ev.early_limit then raise exception 'Early bird quota filled. Contact support.'; end if;
   end if;
 end if;
 if units<>0 then update seat_categories set early_used=early_used+units where id=new.category_id; end if;
 return new;
end $$;
revoke all on function public.ft_bird_stock() from public,anon,authenticated;
drop trigger if exists ft_bird_stock on public.purchases;
create trigger ft_bird_stock before insert or delete or update of status on public.purchases
 for each row execute function public.ft_bird_stock();
commit;
