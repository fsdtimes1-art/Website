begin;
alter table public.events add column if not exists dynamic_qr boolean not null default false;
alter table public.tickets add column if not exists dynamic_qr boolean not null default false,
 add column if not exists live_qr_hash text, add column if not exists live_qr_expires_at timestamptz;
create unique index if not exists ft_live_hash on public.tickets(live_qr_hash) where dynamic_qr;

-- Freeze mode on issuance so editing an event cannot invalidate previously sent PDFs.
create or replace function public.ft_ticket_mode() returns trigger language plpgsql set search_path=public as $$
begin
 new.dynamic_qr := exists(select 1 from purchases p join events e on e.id=p.event_id
   where p.id=new.purchase_id and e.dynamic_qr and p.status='completed'
   and coalesce(p.added_by,'') not in ('manual','pr_comp','onspot_physical','onspot'));
 return new;
end $$;
revoke all on function public.ft_ticket_mode() from public,anon,authenticated;
drop trigger if exists ft_mode on public.tickets;
create trigger ft_mode before insert on public.tickets for each row execute function public.ft_ticket_mode();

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
  SELECT t.* INTO v_ticket FROM public.tickets t WHERE
    (NOT t.dynamic_qr AND t.qr_code = p_qr) OR
    (t.dynamic_qr AND t.live_qr_hash = encode(sha256(convert_to(p_qr,'UTF8')),'hex'))
    FOR UPDATE;
  IF FOUND AND v_ticket.dynamic_qr AND (v_ticket.live_qr_expires_at IS NULL OR v_ticket.live_qr_expires_at <= clock_timestamp()) THEN
    RETURN jsonb_build_object('valid',false,'message','Expired QR. Refresh My Tickets and scan again.');
  END IF;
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

revoke all on function public.admin_verify_ticket_by_qr(text,uuid) from public,anon,authenticated;
grant execute on function public.admin_verify_ticket_by_qr(text,uuid) to service_role;
commit;
