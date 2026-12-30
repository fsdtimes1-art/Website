begin;

alter table public.events
  add column if not exists offline_wallet boolean not null default false,
  add column if not exists venue_run uuid,
  add column if not exists venue_fingerprint text,
  add column if not exists venue_state text not null default 'cloud',
  add column if not exists venue_started_at timestamptz,
  add column if not exists venue_synced_at timestamptz,
  add column if not exists venue_started_by text;

alter table public.tickets
  add column if not exists wallet_digest text;

alter table public.purchases
  add column if not exists venue_pass_digest text;

create table if not exists public.ft_venue_runs (
  run_id           uuid primary key default gen_random_uuid(),
  event_id         uuid not null references public.events(id) on delete cascade,
  fingerprint_hash text not null,
  started_by       text,
  state            text not null default 'active',
  total_rows       integer not null default 0,
  admitted_count   integer not null default 0,
  started_at       timestamptz not null default now(),
  synced_at        timestamptz
);

create index if not exists idx_ft_venue_runs_event on public.ft_venue_runs(event_id, started_at desc);
create index if not exists idx_ft_venue_runs_fp on public.ft_venue_runs(fingerprint_hash) where state = 'active';

create table if not exists public.ft_venue_roster (
  run_id             uuid not null references public.ft_venue_runs(run_id) on delete cascade,
  pos                integer not null,
  ticket_id          uuid,
  physical_ticket_id uuid,
  digest             text not null,
  kind               text not null,
  label              text not null default '',
  category           text not null default 'General',
  already_used       boolean not null default false,
  scanned_at         timestamptz,
  station            text,
  primary key (run_id, pos)
);

create table if not exists public.ft_venue_staged (
  run_id     uuid not null references public.ft_venue_runs(run_id) on delete cascade,
  pos        integer not null,
  scanned_at timestamptz not null,
  station    text,
  primary key (run_id, pos)
);

revoke all on table public.ft_venue_runs, public.ft_venue_roster, public.ft_venue_staged from public, anon, authenticated;
grant select, insert, update, delete on table public.ft_venue_runs, public.ft_venue_roster, public.ft_venue_staged to service_role;

-- ── Guard triggers while an event is actively handed over to Venue Gate ───────
create or replace function public.ft_venue_guard_event()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_event_id uuid;
  v_state text;
begin
  if current_setting('ft.venue_sync', true) = 'on' then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'physical_tickets' then
    v_event_id := coalesce(new.event_id, old.event_id);
  elsif tg_table_name = 'tickets' then
    v_event_id := coalesce(new.event_id, old.event_id);
  elsif tg_table_name = 'purchases' then
    v_event_id := coalesce(new.event_id, old.event_id);
  end if;

  if v_event_id is not null then
    select venue_state into v_state from public.events where id = v_event_id;
    if v_state = 'active' then
      raise exception 'Venue gate active: cloud changes are locked until the venue hub closes and syncs.';
    end if;
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.ft_venue_guard_event() from public, anon, authenticated;

drop trigger if exists ft_venue_guard_phys on public.physical_tickets;
create trigger ft_venue_guard_phys
  before insert or update or delete on public.physical_tickets
  for each row execute function public.ft_venue_guard_event();

drop trigger if exists ft_venue_guard_tickets on public.tickets;
create trigger ft_venue_guard_tickets
  before insert or update or delete on public.tickets
  for each row execute function public.ft_venue_guard_event();

drop trigger if exists ft_venue_guard_purchases on public.purchases;
create trigger ft_venue_guard_purchases
  before insert or update or delete on public.purchases
  for each row execute function public.ft_venue_guard_event();

-- ── Start Venue Handover for a Single Event ───────────────────────────────────
create or replace function public.ft_venue_start(
  p_event_id    uuid,
  p_fingerprint text,
  p_started_by  text default 'admin'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ev     public.events%rowtype;
  v_fp     text := lower(trim(coalesce(p_fingerprint, '')));
  v_run_id uuid := gen_random_uuid();
  v_missing int := 0;
  v_total   int := 0;
begin
  if v_fp !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid venue hub fingerprint (expected 64-char hex)';
  end if;

  select * into strict v_ev from public.events where id = p_event_id for update;
  if v_ev.venue_state = 'active' then
    raise exception 'Venue gate is already active for this event';
  end if;

  if exists (select 1 from public.ft_venue_runs where fingerprint_hash = v_fp and state = 'active') then
    raise exception 'This venue hub fingerprint is already active for another event';
  end if;

  select count(*) into v_missing
  from public.tickets
  where event_id = p_event_id
    and coalesce(voided, false) = false
    and dynamic_qr = true
    and (wallet_digest is null or wallet_digest = '');

  if v_missing > 0 then
    raise exception 'Cannot start venue handover: % online live tickets lack offline wallet registration', v_missing;
  end if;

  insert into public.ft_venue_runs(run_id, event_id, fingerprint_hash, started_by, state)
  values (v_run_id, p_event_id, v_fp, coalesce(p_started_by, 'admin'), 'active');

  -- Snapshot Electronic / Dynamic tickets, Physical active tickets, and Event Staff passes
  with combined as (
    select
      t.id as ticket_id,
      null::uuid as physical_ticket_id,
      case
        when t.dynamic_qr then t.wallet_digest
        else encode(sha256(convert_to(t.qr_code, 'utf8')), 'hex')
      end as digest,
      case when t.dynamic_qr then 'Dynamic' else 'Electronic' end as kind,
      coalesce(t.seat_number, '') as label,
      coalesce(sc.name, 'General') as category,
      coalesce(t.scanned, false) as already_used
    from public.tickets t
    left join public.seat_categories sc on sc.id = t.seat_category_id
    where t.event_id = p_event_id
      and coalesce(t.voided, false) = false
      and (t.dynamic_qr or coalesce(t.qr_code, '') <> '')

    union all

    select
      null::uuid as ticket_id,
      pt.id as physical_ticket_id,
      encode(sha256(convert_to(pt.qr_token, 'utf8')), 'hex') as digest,
      'Physical' as kind,
      coalesce(pt.serial_code, '') as label,
      coalesce(sc.name, 'General') as category,
      coalesce(pt.scanned, false) as already_used
    from public.physical_tickets pt
    left join public.seat_categories sc on sc.id = pt.seat_category_id
    where pt.event_id = p_event_id
      and pt.status = 'active'
      and coalesce(pt.qr_token, '') <> ''

    union all

    select
      null::uuid as ticket_id,
      null::uuid as physical_ticket_id,
      p.venue_pass_digest as digest,
      'Staff' as kind,
      coalesce(p.added_by, 'Staff') as label,
      coalesce(p.added_by, 'Staff') as category,
      false as already_used
    from public.purchases p
    where p.event_id = p_event_id
      and p.status = 'event_pass'
      and coalesce(p.venue_pass_digest, '') ~ '^[a-f0-9]{64}$'
  ),
  numbered as (
    select row_number() over (order by kind, label, digest) as pos, *
    from combined
  )
  insert into public.ft_venue_roster(run_id, pos, ticket_id, physical_ticket_id, digest, kind, label, category, already_used)
  select v_run_id, pos, ticket_id, physical_ticket_id, digest, kind, label, category, already_used
  from numbered;

  get diagnostics v_total = row_count;
  if v_total = 0 then
    raise exception 'No scannable tickets or passes found for this event';
  end if;

  update public.ft_venue_runs set total_rows = v_total where run_id = v_run_id;

  update public.events
  set venue_state = 'active',
      venue_run = v_run_id,
      venue_fingerprint = v_fp,
      venue_started_at = now(),
      venue_started_by = coalesce(p_started_by, 'admin')
  where id = p_event_id;

  return jsonb_build_object('run', v_run_id, 'event', v_ev.name, 'total', v_total);
end $$;

revoke all on function public.ft_venue_start(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ft_venue_start(uuid, text, text) to service_role;

-- ── Venue Hub Exchange RPC (read roster, stage scans, finish & sync) ──────────
create or replace function public.ft_venue_exchange(
  p_secret_hash text,
  p_action      text,
  p_args        jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run        public.ft_venue_runs%rowtype;
  v_ev_name    text;
  v_after      int := coalesce((p_args->>'after')::int, 0);
  v_arg_run    uuid;
  v_count      int;
  v_staged_cnt int;
  v_rows       jsonb;
  v_entry      jsonb;
begin
  select * into v_run
  from public.ft_venue_runs
  where fingerprint_hash = lower(trim(coalesce(p_secret_hash, '')))
    and (state = 'active' or (p_action = 'finish' and state = 'synced'))
  order by started_at desc
  limit 1
  for update;

  if not found then
    raise exception 'Unauthorized or inactive venue hub';
  end if;

  if p_action = 'finish' and v_run.state = 'synced' then
    v_arg_run := nullif(p_args->>'run', '')::uuid;
    v_count := coalesce((p_args->>'count')::int, -1);
    if v_arg_run = v_run.run_id and v_count = v_run.admitted_count then
      return jsonb_build_object('finished', true, 'run', v_run.run_id, 'admitted', v_run.admitted_count);
    end if;
    raise exception 'Venue run already synced with different parameters';
  end if;

  select name into v_ev_name from public.events where id = v_run.event_id;

  if p_action = 'read' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'pos', r.pos,
      'digest', r.digest,
      'kind', r.kind,
      'label', r.label,
      'category', r.category,
      'already_used', r.already_used
    ) order by r.pos), '[]'::jsonb)
    into v_rows
    from (
      select pos, digest, kind, label, category, already_used
      from public.ft_venue_roster
      where run_id = v_run.run_id and pos > v_after
      order by pos
      limit 500
    ) r;

    return jsonb_build_object(
      'run', v_run.run_id,
      'event', coalesce(v_ev_name, 'Event'),
      'total', v_run.total_rows,
      'rows', v_rows
    );
  end if;

  if p_action = 'stage' then
    v_arg_run := nullif(p_args->>'run', '')::uuid;
    if v_arg_run is distinct from v_run.run_id then
      raise exception 'Run ID mismatch';
    end if;

    for v_entry in select * from jsonb_array_elements(coalesce(p_args->'entries', '[]'::jsonb))
    loop
      insert into public.ft_venue_staged(run_id, pos, scanned_at, station)
      values (
        v_run.run_id,
        (v_entry->>'pos')::int,
        (v_entry->>'time')::timestamptz,
        nullif(v_entry->>'station', '')
      )
      on conflict (run_id, pos) do update
        set scanned_at = excluded.scanned_at,
            station    = excluded.station;
    end loop;

    return jsonb_build_object('staged', true);
  end if;

  if p_action = 'finish' then
    v_arg_run := nullif(p_args->>'run', '')::uuid;
    if v_arg_run is distinct from v_run.run_id then
      raise exception 'Run ID mismatch';
    end if;

    v_count := coalesce((p_args->>'count')::int, -1);
    select count(*) into v_staged_cnt from public.ft_venue_staged where run_id = v_run.run_id;
    if v_count <> v_staged_cnt then
      raise exception 'Staged count mismatch (expected %, got %)', v_count, v_staged_cnt;
    end if;

    perform set_config('ft.venue_sync', 'on', true);

    update public.ft_venue_roster r
    set scanned_at = s.scanned_at,
        station    = s.station
    from public.ft_venue_staged s
    where s.run_id = v_run.run_id
      and r.run_id = s.run_id
      and r.pos = s.pos;

    update public.tickets t
    set scanned    = true,
        scanned_at = coalesce(t.scanned_at, s.scanned_at)
    from public.ft_venue_staged s
    join public.ft_venue_roster r on r.run_id = s.run_id and r.pos = s.pos
    where s.run_id = v_run.run_id
      and r.ticket_id is not null
      and t.id = r.ticket_id;

    update public.physical_tickets pt
    set scanned    = true,
        scanned_at = coalesce(pt.scanned_at, s.scanned_at)
    from public.ft_venue_staged s
    join public.ft_venue_roster r on r.run_id = s.run_id and r.pos = s.pos
    where s.run_id = v_run.run_id
      and r.physical_ticket_id is not null
      and pt.id = r.physical_ticket_id;

    update public.ft_venue_runs
    set state          = 'synced',
        admitted_count = v_staged_cnt,
        synced_at      = now()
    where run_id = v_run.run_id;

    update public.events
    set venue_state     = 'synced',
        venue_synced_at = now()
    where id = v_run.event_id;

    return jsonb_build_object('finished', true, 'run', v_run.run_id, 'admitted', v_staged_cnt);
  end if;

  raise exception 'Unknown venue action: %', p_action;
end $$;

revoke all on function public.ft_venue_exchange(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.ft_venue_exchange(text, text, jsonb) to service_role;

-- ── Block online gate scan while Venue Gate is active for that event ──────────
drop function if exists public.admin_verify_ticket_by_qr(text);
create or replace function public.admin_verify_ticket_by_qr(p_qr text, p_expected_event_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phys        public.physical_tickets%rowtype;
  v_ticket      public.tickets%rowtype;
  v_event_name  text;
  v_venue       text;
  v_venue_state text;
  v_cat_name    text;
  v_batch_tag   text;
  v_assigned_to text;
  v_is_pr       boolean;
  v_qr_hash     text := encode(sha256(convert_to(coalesce(p_qr, ''), 'utf8')), 'hex');
begin
  -- Case A: Physical Ticket
  select pt.* into v_phys
  from public.physical_tickets pt
  where pt.qr_token = p_qr
  for update;

  if found then
    select name, venue, venue_state into v_event_name, v_venue, v_venue_state
      from public.events where id = v_phys.event_id;
    if v_venue_state = 'active' then
      raise exception 'Venue gate active for this event';
    end if;
    if p_expected_event_id is not null and v_phys.event_id <> p_expected_event_id then
      return jsonb_build_object('valid', false, 'wrongEvent', true, 'ticketType', 'physical', 'message', '❌ Wrong Event — ticket belongs to a different event');
    end if;
    if v_phys.status = 'inactive' then
      return jsonb_build_object('valid', false, 'ticketType', 'physical', 'message', '❌ Ticket not yet activated / sold');
    end if;
    if v_phys.status = 'void' then
      return jsonb_build_object('valid', false, 'ticketType', 'physical', 'message', '❌ Ticket has been cancelled / void');
    end if;

    select coalesce(b.batch_tag, 'paid'), coalesce(nullif(v_phys.assigned_to, ''), b.assigned_to, '')
      into v_batch_tag, v_assigned_to
      from public.physical_ticket_batches b where b.id = v_phys.batch_id;

    if v_phys.scanned then
      return jsonb_build_object(
        'valid', false, 'alreadyScanned', true, 'ticketType', 'physical',
        'message', '❌ Already scanned at ' || to_char(v_phys.scanned_at at time zone 'Asia/Karachi', 'DD Mon YYYY HH12:MI AM'),
        'ticket', jsonb_build_object(
          'buyerName', 'Physical Ticket',
          'event', v_event_name, 'eventId', v_phys.event_id,
          'seat', v_phys.serial_code,
          'category', (select name from public.seat_categories where id = v_phys.seat_category_id),
          'batchTag', coalesce(v_batch_tag, 'paid'), 'assignedTo', coalesce(v_assigned_to, '')
        )
      );
    end if;

    update public.physical_tickets set scanned = true, scanned_at = now() where id = v_phys.id;
    select sc.name into v_cat_name from public.seat_categories sc where sc.id = v_phys.seat_category_id;

    return jsonb_build_object(
      'valid', true, 'ticketType', 'physical',
      'message', '✅ Ticket verified — Physical Ticket ' || v_phys.serial_code,
      'ticket', jsonb_build_object(
        'buyerName', 'Physical Ticket', 'event', v_event_name, 'eventId', v_phys.event_id,
        'venue', v_venue, 'seat', v_phys.serial_code, 'category', v_cat_name,
        'batchTag', coalesce(v_batch_tag, 'paid'), 'assignedTo', coalesce(v_assigned_to, '')
      )
    );
  end if;

  -- Case B: Online E-Ticket (static or live dynamic)
  select t.* into v_ticket
  from public.tickets t
  where (t.dynamic_qr = false and t.qr_code = p_qr)
     or (t.dynamic_qr = true and t.live_qr_hash = v_qr_hash and t.live_qr_expires_at > now())
  for update;

  if found then
    select name, venue, venue_state into v_event_name, v_venue, v_venue_state
      from public.events where id = v_ticket.event_id;
    if v_venue_state = 'active' then
      raise exception 'Venue gate active for this event';
    end if;
    if p_expected_event_id is not null and v_ticket.event_id <> p_expected_event_id then
      return jsonb_build_object('valid', false, 'wrongEvent', true, 'ticketType', 'eticket', 'message', '❌ Wrong Event — ticket belongs to a different event');
    end if;

    select (coalesce(p.total_amount, 0) = 0 or p.added_by = 'pr_comp') into v_is_pr
      from public.purchases p where p.id = v_ticket.purchase_id;

    if v_ticket.voided then
      return jsonb_build_object(
        'valid', false, 'ticketType', 'eticket',
        'message', '❌ Ticket has been voided — entry not permitted',
        'ticket', jsonb_build_object(
          'buyerName', v_ticket.buyer_name, 'event', v_event_name, 'eventId', v_ticket.event_id,
          'seat', v_ticket.seat_number,
          'category', (select name from public.seat_categories where id = v_ticket.seat_category_id),
          'batchTag', case when coalesce(v_is_pr, false) then 'pr' else 'paid' end
        )
      );
    end if;

    if v_ticket.scanned then
      return jsonb_build_object(
        'valid', false, 'alreadyScanned', true, 'ticketType', 'eticket',
        'message', '❌ Already scanned at ' || to_char(v_ticket.scanned_at at time zone 'Asia/Karachi', 'DD Mon YYYY HH12:MI AM'),
        'ticket', jsonb_build_object(
          'buyerName', v_ticket.buyer_name, 'event', v_event_name, 'eventId', v_ticket.event_id,
          'seat', v_ticket.seat_number,
          'category', (select name from public.seat_categories where id = v_ticket.seat_category_id),
          'batchTag', case when coalesce(v_is_pr, false) then 'pr' else 'paid' end
        )
      );
    end if;

    update public.tickets set scanned = true, scanned_at = now() where id = v_ticket.id;
    select sc.name into v_cat_name from public.seat_categories sc where sc.id = v_ticket.seat_category_id;

    return jsonb_build_object(
      'valid', true, 'ticketType', 'eticket',
      'message', '✅ Ticket verified — Welcome ' || v_ticket.buyer_name || '!',
      'ticket', jsonb_build_object(
        'buyerName', v_ticket.buyer_name, 'event', v_event_name, 'eventId', v_ticket.event_id,
        'venue', v_venue, 'seat', v_ticket.seat_number, 'category', v_cat_name,
        'batchTag', case when coalesce(v_is_pr, false) then 'pr' else 'paid' end
      )
    );
  end if;

  return jsonb_build_object('valid', false, 'message', '❌ Invalid ticket — QR code not recognized');
end $$;

revoke all on function public.admin_verify_ticket_by_qr(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_verify_ticket_by_qr(text, uuid) to service_role;

commit;
