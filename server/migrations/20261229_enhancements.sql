-- Enhancements: Event Pass scan tracking (prevents pass sharing/replay at gates)
create table if not exists public.ft_pass_scans (
  id uuid primary key default gen_random_uuid(),
  pass_id text not null,
  event_id uuid references public.events(id) on delete cascade,
  pass_name text,
  category text,
  org text,
  role text,
  reentry_allowed boolean not null default false,
  scanned_at timestamptz not null default now(),
  scanned_by text
);

create index if not exists idx_ft_pass_scans_pass_event
  on public.ft_pass_scans(pass_id, event_id);

alter table public.ft_pass_scans enable row level security;
revoke all on public.ft_pass_scans from anon, authenticated;
grant all on public.ft_pass_scans to service_role;
