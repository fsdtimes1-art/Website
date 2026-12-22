const { v4: uuidv4 }          = require('uuid');
const supabase                 = require('../lib/supabase');
const { generateTicketPDF }    = require('./pdfService');
const { sendTicketEmail } = require('./emailService');

/**
 * Full ticket generation flow:
 * 1. Generate unique QR token + seat number per ticket
 * 2. Insert ticket rows into DB
 * 3. Build PDF with all tickets
 * 4. Send ticket PDF email
 */
async function generateTicketsAndSendEmails({
  purchaseId,
  eventId,
  categoryId,
  quantity,
  buyerName,
  buyerEmail,
  buyerPhone,
  totalAmount,
  ticketNames,
  sendEmail = true,
  isPr = false,
}) {
  // ── Fetch event and category ────────────────────────────────
  const { data: category, error: catError } = await supabase
    .from('seat_categories')
    .select('*, events(*)')
    .eq('id', categoryId)
    .single();

  if (catError || !category) {
    throw new Error(`Category not found: ${categoryId}`);
  }

  const event = category.events;

  // ── Idempotency guard: if tickets already minted for this purchase, reuse them ──
  const { data: existingTickets } = await supabase
    .from('tickets')
    .select('*')
    .eq('purchase_id', purchaseId)
    .order('seat_number', { ascending: true });

  let tickets = existingTickets && existingTickets.length > 0 ? existingTickets : null;

  if (!tickets) {
    // ── Work out next seat number ─────────────────────────────
    const { count } = await supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('seat_category_id', categoryId);

    const prefix  = category.name.toUpperCase().replace(/\s+/g, '').substring(0, 4);
    let   nextNum = (count || 0) + 1;

    // ── Create ticket rows ────────────────────────────────────
    const ticketRows = [];

    for (let i = 0; i < quantity; i++) {
      ticketRows.push({
        purchase_id:      purchaseId,
        event_id:         eventId,
        seat_category_id: categoryId,
        seat_number:      `${prefix}-${String(nextNum + i).padStart(3, '0')}`,
        buyer_name:       (ticketNames && ticketNames[i] && ticketNames[i].trim()) || buyerName,
        buyer_email:      buyerEmail,
        buyer_phone:      buyerPhone || null,
        qr_code:          uuidv4()
      });
    }

    const { data: inserted, error: ticketError } = await supabase
      .from('tickets')
      .insert(ticketRows)
      .select();

    if (ticketError) throw ticketError;
    tickets = inserted;
  }

  if (sendEmail && buyerEmail) {
    try {
      const { data: purchaseRow } = await supabase
        .from('purchases')
        .select('id, transfer_ref, access_token')
        .eq('id', purchaseId)
        .maybeSingle();

      const orderReference = purchaseRow?.transfer_ref || String(purchaseId).slice(-8).toUpperCase();
      const clientBase = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
      const eventSlug = String(event?.name || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || eventId;
      const viewBookingUrl = purchaseRow?.access_token
        ? `${clientBase}/events/${eventSlug}?order=${purchaseId}&token=${purchaseRow.access_token}`
        : `${clientBase}/events/${eventSlug}`;

      const pdfBuffer = await generateTicketPDF(tickets, event, category, { isPr, orderReference });
      await sendTicketEmail({
        buyerEmail,
        buyerName,
        eventName: event.name,
        eventDate: event.date,
        eventVenue: event.venue,
        categoryName: category.name,
        orderReference,
        viewBookingUrl,
        isPr,
        tickets,
        pdfBuffer
      });
      await supabase
        .from('purchases')
        .update({ email_status: 'sent', email_error: null })
        .eq('id', purchaseId);
      console.log(`✅ ${tickets.length} ticket(s) generated and emailed to ${buyerEmail}`);
    } catch (emailErr) {
      await supabase
        .from('purchases')
        .update({ email_status: 'failed', email_error: emailErr.message })
        .eq('id', purchaseId);
      console.error(`⚠️ Tickets minted for ${purchaseId}, but email failed:`, emailErr.message);
    }
  } else {
    console.log(`✅ ${tickets.length} ticket(s) generated (email skipped)`);
  }
  return tickets;
}

module.exports = { generateTicketsAndSendEmails };