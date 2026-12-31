begin;
-- Prices are per package. Inventory, QR issuance and purchase quantity stay in people.
alter table public.seat_categories
  add column if not exists people_per_package integer not null default 1 check(people_per_package between 1 and 50),
  add column if not exists service_fee numeric(10,2) not null default 220,
  add column if not exists price_phases jsonb not null default '[]'::jsonb;
alter table public.seat_categories add column if not exists fee_discount integer not null default 0
  check(fee_discount>=0 and fee_discount<=service_fee);
alter table public.purchases
  add column if not exists people_per_package integer not null default 1 check(people_per_package between 1 and 50),
  add column if not exists fee_per_person numeric(10,2) check(fee_per_person>=0);

-- Preserve the existing inventory trigger and its seat-based quota accounting.
create or replace function public.ft_bird_stock() returns trigger language plpgsql set search_path=public as $$
declare ev events%rowtype; c seat_categories%rowtype; units integer:=0; saving numeric:=0; package_price numeric;
begin
 if tg_op='INSERT' then
   if not new.managed_checkout or new.added_by='onspot_physical' then return new; end if;
   select * into strict ev from events where id=new.event_id for share;
   select * into strict c from seat_categories where id=new.category_id and event_id=new.event_id for update;
   if new.people_per_package<>c.people_per_package or mod(new.quantity,c.people_per_package)<>0 then
     raise exception 'Package size changed. Refresh and select complete packages.';
   end if;
   if new.added_by='pr_comp' then return new; end if;
   if coalesce(new.fee_per_person, c.service_fee-c.fee_discount)<>c.service_fee-c.fee_discount then
     raise exception 'Service fee changed. Refresh to check the new price.';
   end if;
   if new.added_by='manual' then return new; end if;
   select (phase->>'price')::numeric into package_price
     from jsonb_array_elements(c.price_phases) phase
     where (phase->>'price')::numeric>=0 and
       (nullif(phase->>'until','') is null or (phase->>'until')::timestamptz>clock_timestamp())
     order by nullif(phase->>'until','')::timestamptz nulls last limit 1;
   package_price:=coalesce(package_price,c.price);
   if ev.early_percent>0 and (ev.early_until is null or ev.early_until>clock_timestamp()) and package_price>0 then
     units:=least(new.quantity,greatest(0,coalesce(ev.early_limit-c.early_used,new.quantity)));
     saving:=case when c.people_per_package=1 then units*round(package_price*ev.early_percent/100,2)
       else round(package_price*ev.early_percent*units/(100*c.people_per_package),2) end;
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
commit;
