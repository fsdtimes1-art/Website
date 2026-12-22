-- ============================================================
-- Additive Migration: Direct Transfer Checkout, Payment Review,
-- Atomic Inventory, Server Sessions & Ticket Verification
-- ============================================================

-- 1. Events: Checkout Method Controls (WhatsApp & Direct Transfer)
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS whatsapp_enabled BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS direct_transfer_enabled BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS direct_transfer_method TEXT,
  ADD COLUMN IF NOT EXISTS direct_transfer_account_title TEXT,
  ADD COLUMN IF NOT EXISTS direct_transfer_account_number TEXT,
  ADD COLUMN IF NOT EXISTS direct_transfer_instructions TEXT,
  ADD COLUMN IF NOT EXISTS direct_transfer_hold_minutes INTEGER DEFAULT 30,
  ADD COLUMN IF NOT EXISTS max_tickets_per_order INTEGER DEFAULT 10,
  ADD COLUMN IF NOT EXISTS sales_close_at TIMESTAMPTZ;

-- 2. Purchases: Direct Transfer, Proof Review, Private Token & Email Status
ALTER TABLE purchases
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES seat_categories(id),
  ADD COLUMN IF NOT EXISTS quantity INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS ticket_names JSONB,
  ADD COLUMN IF NOT EXISTS added_by TEXT,
  ADD COLUMN IF NOT EXISTS lemon_order_id TEXT,
  ADD COLUMN IF NOT EXISTS access_token TEXT,
  ADD COLUMN IF NOT EXISTS transfer_ref TEXT,
  ADD COLUMN IF NOT EXISTS transaction_ref TEXT,
  ADD COLUMN IF NOT EXISTS proof_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS proof_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS proof_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS transfer_instructions_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS review_reason TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS late_submission BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_status TEXT DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS email_error TEXT;

CREATE INDEX IF NOT EXISTS idx_purchases_access_token ON purchases(access_token);
CREATE INDEX IF NOT EXISTS idx_purchases_transaction_ref ON purchases(transaction_ref);
CREATE INDEX IF NOT EXISTS idx_purchases_status_hold ON purchases(status, hold_expires_at);

-- Ensure one approved/completed use per provider transaction_ref (partial unique index)
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_completed_tx_ref
  ON purchases (LOWER(TRIM(transaction_ref)))
  WHERE status = 'completed' AND transaction_ref IS NOT NULL AND TRIM(transaction_ref) <> '';

-- 3. Revocable Short-Lived Server Sessions
CREATE TABLE IF NOT EXISTS admin_sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  admin_account TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);

-- 4. Private Storage Bucket for Payment Proofs (never public)
INSERT INTO storage.buckets (id, name, public)
VALUES ('payment-proofs', 'payment-proofs', false)
ON CONFLICT (id) DO NOTHING;

-- 5. Atomic Seat Reservation & Release RPCs
CREATE OR REPLACE FUNCTION reserve_event_seats(p_category_id UUID, p_qty INTEGER)
RETURNS TABLE (id UUID, total_seats INTEGER, sold_seats INTEGER, remaining INTEGER)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  UPDATE seat_categories sc
  SET sold_seats = sc.sold_seats + p_qty
  WHERE sc.id = p_category_id
    AND sc.sold_seats + p_qty <= sc.total_seats
  RETURNING sc.id, sc.total_seats, sc.sold_seats, (sc.total_seats - sc.sold_seats) AS remaining;
END;
$$;

CREATE OR REPLACE FUNCTION release_event_seats(p_category_id UUID, p_qty INTEGER)
RETURNS TABLE (id UUID, total_seats INTEGER, sold_seats INTEGER)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  UPDATE seat_categories sc
  SET sold_seats = GREATEST(0, sc.sold_seats - p_qty)
  WHERE sc.id = p_category_id
  RETURNING sc.id, sc.total_seats, sc.sold_seats;
END;
$$;

-- 6. Category ordering
ALTER TABLE seat_categories
  ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0;

-- 7. Promo / Coupon Codes
CREATE TABLE IF NOT EXISTS promo_codes (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'flat')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value > 0),
  max_uses INTEGER,
  used_count INTEGER DEFAULT 0,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_codes_event_code
  ON promo_codes (COALESCE(event_id, '00000000-0000-0000-0000-000000000000'::uuid), UPPER(TRIM(code)));

ALTER TABLE purchases
  ADD COLUMN IF NOT EXISTS promo_code TEXT,
  ADD COLUMN IF NOT EXISTS promo_discount NUMERIC(10,2) DEFAULT 0;

CREATE OR REPLACE FUNCTION claim_promo_code(p_promo_id UUID)
RETURNS TABLE (id UUID, used_count INTEGER, max_uses INTEGER)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  UPDATE promo_codes pc
  SET used_count = pc.used_count + 1
  WHERE pc.id = p_promo_id
    AND pc.is_active = true
    AND (pc.expires_at IS NULL OR pc.expires_at > NOW())
    AND (pc.max_uses IS NULL OR pc.used_count < pc.max_uses)
  RETURNING pc.id, pc.used_count, pc.max_uses;
END;
$$;

CREATE OR REPLACE FUNCTION release_promo_code(p_event_id UUID, p_code TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE promo_codes pc
  SET used_count = GREATEST(0, pc.used_count - 1)
  WHERE UPPER(TRIM(pc.code)) = UPPER(TRIM(p_code))
    AND (pc.event_id IS NULL OR pc.event_id = p_event_id);
END;
$$;

-- 8. Sold-out Waitlist / Notify Me
CREATE TABLE IF NOT EXISTS event_waitlist (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  event_id UUID REFERENCES events(id) ON DELETE CASCADE,
  category_id UUID REFERENCES seat_categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  notified BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_event ON event_waitlist(event_id);

-- 9. Public Event Artwork Storage Bucket & Persistent Serverless Rate Limits
INSERT INTO storage.buckets (id, name, public)
VALUES ('event-artwork', 'event-artwork', true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  hits JSONB DEFAULT '[]'::jsonb,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Physical Batch Re-Print Audit Log & Void Seat Release Tracking
CREATE TABLE IF NOT EXISTS physical_batch_print_logs (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  batch_id UUID REFERENCES physical_ticket_batches(id) ON DELETE CASCADE,
  batch_ref TEXT,
  printed_by TEXT NOT NULL,
  printed_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_print_logs_batch ON physical_batch_print_logs(batch_id);

ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by TEXT,
  ADD COLUMN IF NOT EXISTS seat_released BOOLEAN DEFAULT false;

-- 11. Physical Batch Tag (Paid/PR/Complimentary/Sponsor), Distributor Consignment & Void Audit
ALTER TABLE physical_ticket_batches
  ADD COLUMN IF NOT EXISTS batch_tag TEXT NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS assigned_to TEXT DEFAULT '';

ALTER TABLE physical_tickets
  ADD COLUMN IF NOT EXISTS assigned_to TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by TEXT;

DROP FUNCTION IF EXISTS public.admin_verify_ticket_by_qr(TEXT);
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

-- 12. Named Admin & Scanner Access Keys (with optional persistent no-timer mode for admin devices)
CREATE TABLE IF NOT EXISTS admin_access_keys (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  label         TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'scanner')),
  key_hash      TEXT NOT NULL UNIQUE,
  key_prefix    TEXT NOT NULL,
  never_expires BOOLEAN NOT NULL DEFAULT false,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_by    TEXT DEFAULT 'admin',
  last_used_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_access_keys_hash ON admin_access_keys(key_hash);
