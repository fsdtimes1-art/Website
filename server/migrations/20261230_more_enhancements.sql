-- 1. UTM / Promoter source funnel tracking
create table if not exists public.ft_event_sources (
  event_id uuid not null references public.events(id) on delete cascade,
  day date not null default ((now() at time zone 'Asia/Karachi')::date),
  source text not null,
  views integer not null default 0,
  selects integer not null default 0,
  checkouts integer not null default 0,
  proofs integer not null default 0,
  primary key (event_id, day, source)
);

alter table public.ft_event_sources enable row level security;
revoke all on public.ft_event_sources from anon, authenticated;
grant all on public.ft_event_sources to service_role;

create or replace function public.ft_track_source(p_event_id uuid, p_source text, p_step text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Asia/Karachi')::date;
  v_src text := coalesce(nullif(left(lower(trim(p_source)), 40), ''), 'direct');
begin
  if p_step not in ('views', 'selects', 'checkouts', 'proofs') then
    raise exception 'Invalid funnel step';
  end if;
  insert into public.ft_event_sources (event_id, day, source, views, selects, checkouts, proofs)
  values (
    p_event_id,
    v_day,
    v_src,
    case when p_step = 'views' then 1 else 0 end,
    case when p_step = 'selects' then 1 else 0 end,
    case when p_step = 'checkouts' then 1 else 0 end,
    case when p_step = 'proofs' then 1 else 0 end
  )
  on conflict (event_id, day, source) do update set
    views     = ft_event_sources.views     + case when p_step = 'views' then 1 else 0 end,
    selects   = ft_event_sources.selects   + case when p_step = 'selects' then 1 else 0 end,
    checkouts = ft_event_sources.checkouts + case when p_step = 'checkouts' then 1 else 0 end,
    proofs    = ft_event_sources.proofs    + case when p_step = 'proofs' then 1 else 0 end;
end;
$$;

revoke all on function public.ft_track_source(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ft_track_source(uuid, text, text) to service_role;

-- 2. Minimum quantity rule on promo codes
alter table public.promo_codes
  add column if not exists min_quantity integer not null default 1;

-- 3. Hidden / invite-only ticket tiers
alter table public.seat_categories
  add column if not exists is_hidden boolean not null default false,
  add column if not exists unlock_code text;

-- 4. Refund tracking on voided tickets
alter table public.tickets
  add column if not exists refund_status text not null default 'none',
  add column if not exists refund_ref text;

-- 5. Promoter / UTM attribution & incomplete order recovery tracking
alter table public.purchases
  add column if not exists utm_source text,
  add column if not exists recovery_reminded_at timestamptz;

-- 6. Tiered / scheduled price phases per category
alter table public.seat_categories
  add column if not exists price_phases jsonb not null default '[]'::jsonb;

-- 7. Group / Bundle auto-discount per event
alter table public.events
  add column if not exists group_min_qty integer not null default 0,
  add column if not exists group_discount_percent integer not null default 0;

-- 8. Blocklist for repeat fake proof submitters
create table if not exists public.ft_blocklist (
  id uuid primary key default gen_random_uuid(),
  identifier text not null unique,
  reason text,
  blocked_by text,
  created_at timestamptz not null default now()
);

alter table public.ft_blocklist enable row level security;
revoke all on public.ft_blocklist from anon, authenticated;
grant all on public.ft_blocklist to service_role;
