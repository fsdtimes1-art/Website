begin;

create table if not exists public.ft_event_funnel (
  event_id   uuid not null references public.events(id) on delete cascade,
  day        date not null default current_date,
  views      integer not null default 0,
  selects    integer not null default 0,
  checkouts  integer not null default 0,
  proofs     integer not null default 0,
  primary key (event_id, day)
);

revoke all on table public.ft_event_funnel from public, anon, authenticated;
grant select, insert, update, delete on table public.ft_event_funnel to service_role;

create or replace function public.ft_track_funnel(p_event_id uuid, p_step text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_event_id is null or p_step not in ('views','selects','checkouts','proofs') then
    return;
  end if;

  insert into public.ft_event_funnel(event_id, day, views, selects, checkouts, proofs)
  values (
    p_event_id,
    (now() at time zone 'Asia/Karachi')::date,
    case when p_step = 'views' then 1 else 0 end,
    case when p_step = 'selects' then 1 else 0 end,
    case when p_step = 'checkouts' then 1 else 0 end,
    case when p_step = 'proofs' then 1 else 0 end
  )
  on conflict (event_id, day) do update set
    views     = public.ft_event_funnel.views     + case when p_step = 'views' then 1 else 0 end,
    selects   = public.ft_event_funnel.selects   + case when p_step = 'selects' then 1 else 0 end,
    checkouts = public.ft_event_funnel.checkouts + case when p_step = 'checkouts' then 1 else 0 end,
    proofs    = public.ft_event_funnel.proofs    + case when p_step = 'proofs' then 1 else 0 end;
end $$;

revoke all on function public.ft_track_funnel(uuid, text) from public, anon, authenticated;
grant execute on function public.ft_track_funnel(uuid, text) to service_role;

commit;
