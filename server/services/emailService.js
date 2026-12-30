const nodemailer = require('nodemailer');

const capturedEmails = [];

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function deliverMail(mailOptions) {
  if (process.env.SIMULATE_EMAIL_FAIL === 'true') {
    throw new Error('Simulated SMTP delivery failure');
  }
  if (process.env.MAIL_CAPTURE === 'true') {
    capturedEmails.push({
      ...mailOptions,
      capturedAt: new Date().toISOString(),
      attachmentCount: (mailOptions.attachments || []).length,
    });
    return { messageId: `captured-${Date.now()}` };
  }
  return transporter.sendMail(mailOptions);
}

function getCapturedEmails() {
  return capturedEmails;
}

function clearCapturedEmails() {
  capturedEmails.length = 0;
}

// ── Brand Identity (Midnight Circuit) ─────────────────────────────────────────
const BRAND_NAME     = 'FAISALABAD TIMES';
const BRAND_SUBTITLE = 'Events &amp; Ticketing';
const BRAND_BG       = '#070b13';
const BRAND_SURFACE  = '#0d1420';
const BRAND_ACCENT   = '#29dcff';
const BRAND_DARK_INK = '#03141a';
const SITE_URL       = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
const LOGO_URL       = `${SITE_URL}/favicon.png`;
const SUPPORT_EMAIL  = process.env.FROM_EMAIL || 'tickets@faisalabadtimes.co';
const FROM           = `Faisalabad Times <${SUPPORT_EMAIL}>`;

const STATUS_TONES = {
  success: { bg: '#ecfdf5', border: '#a7f3d0', text: '#065f46', dot: '#059669' },
  warning: { bg: '#fffbeb', border: '#fde68a', text: '#92400e', dot: '#d97706' },
  danger:  { bg: '#fef2f2', border: '#fecaca', text: '#991b1b', dot: '#dc2626' },
  brand:   { bg: '#ecfeff', border: '#a5f3fc', text: '#155e75', dot: '#0891b2' },
};

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPktDate(dateInput) {
  if (!dateInput) return 'To Be Announced';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'To Be Announced';
  return d.toLocaleDateString('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday:  'long',
    year:     'numeric',
    month:    'long',
    day:      'numeric',
  });
}

function formatPktTime(dateInput) {
  if (!dateInput) return 'TBA';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return d.toLocaleTimeString('en-PK', {
    timeZone: 'Asia/Karachi',
    hour:     'numeric',
    minute:   '2-digit',
    hour12:   true,
  });
}

function formatPktDateTime(dateInput) {
  if (!dateInput) return 'To Be Announced';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'To Be Announced';
  return `${formatPktDate(d)} · ${formatPktTime(d)}`;
}

// ── Reusable Email Components ─────────────────────────────────────────────────
function detailRow(label, value) {
  return `
    <tr>
      <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.7px;width:38%;vertical-align:top;">${escHtml(label)}</td>
      <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:13.5px;font-weight:600;color:#0f172a;vertical-align:top;">${escHtml(value)}</td>
    </tr>`;
}

function detailsTable(title, rowsHtml) {
  return `
    <div style="font-size:11px;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:0.9px;margin:0 0 8px;">${escHtml(title)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin-bottom:20px;">
      ${rowsHtml}
    </table>`;
}

function primaryButton(label, url) {
  if (!url) return '';
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;">
      <tr>
        <td align="center">
          <a href="${escHtml(url)}" style="display:inline-block;background:${BRAND_ACCENT};color:${BRAND_DARK_INK};text-decoration:none;font-size:14px;font-weight:800;letter-spacing:0.4px;padding:13px 28px;border-radius:6px;border:1px solid ${BRAND_ACCENT};">
            ${escHtml(label)}
          </a>
        </td>
      </tr>
    </table>`;
}

function wrapEmailLayout({
  previewText = '',
  statusText  = 'BOOKING CONFIRMED',
  statusTone  = 'success',
  heading     = '',
  bodyHtml    = '',
}) {
  const tone = STATUS_TONES[statusTone] || STATUS_TONES.brand;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>${BRAND_NAME}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;">
  ${previewText ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f1f5f9;">${escHtml(previewText)}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0;">
    <!-- Compact Branded Header -->
    <tr>
      <td style="background:${BRAND_BG};padding:20px 28px;border-top:3px solid ${BRAND_ACCENT};">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td valign="middle">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:11px;">
                    <img src="${escHtml(LOGO_URL)}" alt="FT" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:6px;border:1px solid rgba(41,220,255,0.35);background:${BRAND_SURFACE};color:${BRAND_ACCENT};font-size:12px;font-weight:800;text-align:center;line-height:32px;" />
                  </td>
                  <td valign="middle">
                    <div style="font-size:16px;font-weight:800;letter-spacing:2px;color:${BRAND_ACCENT};line-height:1.15;">${BRAND_NAME}</div>
                    <div style="font-size:11px;color:#91a5bb;margin-top:2px;letter-spacing:0.4px;">${BRAND_SUBTITLE}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- Main Content -->
    <tr>
      <td style="padding:28px 28px 24px;">
        <!-- Status Pill -->
        <div style="margin-bottom:14px;">
          <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${tone.bg};border:1px solid ${tone.border};color:${tone.text};font-size:11px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;">
            &#9679;&nbsp;${escHtml(statusText)}
          </span>
        </div>

        ${heading ? `<h1 style="margin:0 0 14px;font-size:22px;font-weight:800;line-height:1.25;color:#070b13;">${escHtml(heading)}</h1>` : ''}

        ${bodyHtml}
      </td>
    </tr>

    <!-- Standardised Branded Footer -->
    <tr>
      <td style="background:#f8fafc;padding:20px 28px;text-align:center;border-top:1px solid #e2e8f0;font-size:12px;color:#475569;line-height:1.6;">
        <div style="font-size:12px;font-weight:800;letter-spacing:1.6px;color:#070b13;">${BRAND_NAME}</div>
        <div style="font-size:12px;color:#475569;">${BRAND_SUBTITLE}</div>
        <div style="font-size:11.5px;color:#64748b;margin-top:4px;">Faisalabad, Pakistan</div>
        <div style="font-size:11.5px;color:#64748b;">Need help? Reply to this email.</div>
        <div style="margin-top:6px;">
          <a href="http://www.faisalabadtimes.co" style="font-size:11.5px;font-weight:600;color:#0e7490;text-decoration:none;">www.faisalabadtimes.co</a>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── EMAIL 1: Booking Confirmation (Summary before / alongside ticket delivery) ─
async function sendPaymentConfirmation({
  buyerEmail,
  buyerName,
  eventName,
  eventDate,
  eventVenue,
  quantity,
  categoryName,
  totalAmount,
  purchaseId,
  orderReference,
}) {
  const ref = orderReference || (purchaseId ? String(purchaseId).slice(-8).toUpperCase() : '—');
  const qty = Number(quantity || 1);

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 18px;">
      Hi ${escHtml(buyerName)},<br><br>
      Your booking for <strong>${escHtml(eventName)}</strong> has been confirmed. Your ticket details and entry instructions are being sent separately.
    </p>

    ${detailsTable('Event Details', `
      ${detailRow('Event', eventName)}
      ${detailRow('Date', formatPktDate(eventDate))}
      ${detailRow('Time', formatPktTime(eventDate))}
      ${detailRow('Venue', eventVenue || 'To Be Announced')}
    `)}

    ${detailsTable('Booking Details', `
      ${detailRow('Booking Reference', ref)}
      ${detailRow('Ticket Type', categoryName)}
      ${detailRow('Number of Tickets', `${qty} ticket${qty > 1 ? 's' : ''}`)}
      ${detailRow('Total Amount', `PKR ${Number(totalAmount || 0).toLocaleString()}`)}
    `)}

    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:13px 15px;font-size:13px;color:#334155;line-height:1.6;">
      Present your unique QR code at the venue entrance for verification. Each ticket is valid for one admission only.
    </div>

    <p style="font-size:13px;line-height:1.6;color:#475569;margin:20px 0 0;">
      Need assistance with your booking? Simply reply to this email.<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: `Your booking for ${eventName} is confirmed.`,
    statusText:  'BOOKING CONFIRMED',
    statusTone:  'success',
    heading:     "You're all set!",
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Booking Confirmed — ${eventName}`,
    html,
  });
}

// ── EMAIL 2: Ticket Confirmation Email (with PDF Attachment) ─────────────────
async function sendTicketEmail({
  buyerEmail,
  buyerName,
  eventName,
  tickets,
  pdfBuffer,
  links = {},
  eventDate,
  eventVenue,
  categoryName,
  orderReference = '',
  viewBookingUrl = '',
  isPr = false,
}) {
  const safeEvent = escHtml(eventName);
  const firstTicket = tickets[0] || {};
  const resolvedRef = orderReference
    || (firstTicket.purchase_id ? String(firstTicket.purchase_id).slice(-8).toUpperCase() : '—');
  const resolvedQty = tickets.length || 1;
  const resolvedType = categoryName || 'General Admission';

  const liveEntry=tickets.some(t=>t.dynamic_qr);
  const portal=new URL('/my-tickets',process.env.CLIENT_URL||'https://www.faisalabadtimes.co').href;
  const attendeeRows = tickets.map((t) => {
    const statusLabel = isPr ? 'PR / GUEST PASS' : 'CONFIRMED';
    const statusColor = isPr ? '#92400e' : '#065f46';
    return `
      <tr>
        <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:700;color:#070b13;">${escHtml(t.seat_number || '—')}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#334155;">${escHtml(t.buyer_name || buyerName)}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;font-size:12.5px;color:#475569;">${escHtml(resolvedType)}</td>
        <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:800;color:${statusColor};text-align:right;white-space:nowrap;">${statusLabel}</td>
      </tr>`;
  }).join('');

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(buyerName)},<br><br>
      Your booking for <strong>${safeEvent}</strong> has been confirmed. Your booking PDF is attached to this email.<br>
      We look forward to seeing you at the event.
    </p>

    ${detailsTable('Event Details', `
      ${detailRow('Event', eventName)}
      ${eventDate ? detailRow('Date', formatPktDate(eventDate)) : ''}
      ${eventDate ? detailRow('Time', formatPktTime(eventDate)) : ''}
      ${eventVenue ? detailRow('Venue', eventVenue) : ''}
    `)}

    ${detailsTable('Booking Details', `
      ${detailRow('Booking Reference', resolvedRef)}
      ${detailRow('Ticket Type', resolvedType)}
      ${detailRow('Number of Tickets', `${resolvedQty} ticket${resolvedQty > 1 ? 's' : ''}`)}
    `)}

    <div style="font-size:11px;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:0.9px;margin:0 0 8px;">Attendees</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin-bottom:20px;">
      <tr style="background:${BRAND_BG};">
        <th align="left" style="padding:10px 12px;font-size:10.5px;font-weight:700;color:${BRAND_ACCENT};text-transform:uppercase;letter-spacing:0.7px;">Pass / Seat Number</th>
        <th align="left" style="padding:10px 12px;font-size:10.5px;font-weight:700;color:#d2deeb;text-transform:uppercase;letter-spacing:0.7px;">Attendee Name</th>
        <th align="left" style="padding:10px 12px;font-size:10.5px;font-weight:700;color:#d2deeb;text-transform:uppercase;letter-spacing:0.7px;">Ticket Type</th>
        <th align="right" style="padding:10px 12px;font-size:10.5px;font-weight:700;color:#d2deeb;text-transform:uppercase;letter-spacing:0.7px;">Status</th>
      </tr>
      ${attendeeRows}
    </table>

    ${primaryButton('Add to Calendar',links.calendar)}
    ${primaryButton('Google Maps',links.maps)}
    ${liveEntry ? primaryButton('Open My Tickets',portal) : primaryButton('View My Booking', viewBookingUrl)}

    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#334155;line-height:1.65;">
      <strong style="color:#070b13;">Entry Instructions</strong><br>
      ${liveEntry ? 'Open My Tickets at the gate using this email address and an internet connection. Show your live QR. The PDF is a receipt only.' : 'Present your unique QR from the PDF on your phone or in print.'}<br>
      Each ticket is valid for one admission only.<br>
      Please keep your QR code private to prevent unauthorised use.
    </div>

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:20px 0 0;">
      Need assistance with your booking? Simply reply to this email.<br>
      See you at the event!<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: 'Your booking is confirmed. Find your e-ticket and event details inside.',
    statusText:  isPr ? 'PR / GUEST PASS' : 'BOOKING CONFIRMED',
    statusTone:  isPr ? 'warning' : 'success',
    heading:     "You're all set!",
    bodyHtml,
  });

  const icsStart = eventDate ? new Date(eventDate) : null;
  const attachments = [{
    filename:    `e-ticket-${String(eventName || 'event').replace(/\s+/g, '-').toLowerCase()}.pdf`,
    content:     pdfBuffer,
    contentType: 'application/pdf',
  }];
  if (icsStart && !Number.isNaN(icsStart.getTime())) {
    const fmtIcs = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const icsEnd = new Date(icsStart.getTime() + 3 * 3600000);
    const clean = (s) => String(s || '').replace(/[\r\n,;]/g, ' ').trim();
    const icsBody = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Faisalabad Times//Ticketing//EN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${String(orderReference || Date.now())}@faisalabadtimes.co`,
      `DTSTAMP:${fmtIcs(new Date())}`,
      `DTSTART:${fmtIcs(icsStart)}`,
      `DTEND:${fmtIcs(icsEnd)}`,
      `SUMMARY:${clean(eventName)}`,
      `LOCATION:${clean(eventVenue || 'Faisalabad, Pakistan')}`,
      `DESCRIPTION:Booking Reference: ${clean(orderReference)} | Present your e-ticket QR at entry.`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    attachments.push({
      filename: 'event-invite.ics',
      content: Buffer.from(icsBody, 'utf8'),
      contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
    });
  }

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Your e-ticket is confirmed — ${eventName}`,
    html,
    attachments,
  });
}

// ── EMAIL 3: Event Reminder (1 day before) ───────────────────────────────────
async function sendEventReminder({
  buyerEmail,
  buyerName,
  eventName,
  eventDate,
  eventVenue,
  quantity,
  categoryName,
  purchaseId,
  orderReference,
}) {
  const ref = orderReference || (purchaseId ? String(purchaseId).slice(-8).toUpperCase() : '—');
  const qty = Number(quantity || 1);

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(buyerName)},<br><br>
      This is a friendly reminder that <strong>${escHtml(eventName)}</strong> is happening tomorrow. Please have your attached e-ticket ready before arriving at the venue.
    </p>

    ${detailsTable('Event Details', `
      ${detailRow('Event', eventName)}
      ${detailRow('Date', formatPktDate(eventDate))}
      ${detailRow('Time', formatPktTime(eventDate))}
      ${detailRow('Venue', eventVenue || 'To Be Announced')}
    `)}

    ${detailsTable('Booking Details', `
      ${detailRow('Booking Reference', ref)}
      ${detailRow('Ticket Type', categoryName || 'General Admission')}
      ${detailRow('Number of Tickets', `${qty} ticket${qty > 1 ? 's' : ''}`)}
    `)}

    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#334155;line-height:1.7;">
      <strong style="color:#070b13;">Quick Checklist</strong><br>
      &bull; Check your PDF for entry instructions. Live QR holders need email and internet at the gate.<br>
      &bull; Arrive a little early for smooth verification at the entrance<br>
      &bull; Increase your screen brightness when presenting your QR code
    </div>

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:20px 0 0;">
      See you at the event!<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: `Reminder: ${eventName} is tomorrow. Keep your e-ticket ready.`,
    statusText:  'EVENT REMINDER',
    statusTone:  'warning',
    heading:     `See you tomorrow at ${eventName}`,
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Reminder: ${eventName} is tomorrow`,
    html,
  });
}

// ── EMAIL 4: On-Spot Billing Invoice (+ optional E-Ticket PDF) ───────────────
async function sendOnSpotInvoiceEmail({
  buyerEmail,
  buyerName,
  eventName,
  categoryName,
  quantity,
  totalAmount,
  paymentMethod,
  deliveryType,
  invoiceNumber,
  invoicePdfBuffer,
  ticketPdfBuffer = null,
}) {
  const deliveryText = deliveryType === 'physical'
    ? 'Your physical ticket(s) have been issued to you at the venue. Your official invoice PDF is attached below.'
    : 'Your official e-ticket PDF and invoice PDF are attached to this email.';

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(buyerName)},<br><br>
      ${deliveryText}
    </p>

    ${detailsTable('Transaction Details', `
      ${detailRow('Booking Reference', invoiceNumber)}
      ${detailRow('Event', eventName)}
      ${detailRow('Ticket Type', `${categoryName} × ${quantity}`)}
      ${detailRow('Payment Method', (paymentMethod || 'Cash').toUpperCase())}
      ${detailRow('Total Paid', `PKR ${Number(totalAmount || 0).toLocaleString()}`)}
    `)}

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:18px 0 0;">
      Thank you for choosing Faisalabad Times.<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: `Your invoice #${invoiceNumber} for ${eventName} is attached.`,
    statusText:  'BOOKING CONFIRMED',
    statusTone:  'success',
    heading:     `Invoice #${invoiceNumber}`,
    bodyHtml,
  });

  const attachments = [
    {
      filename:    `invoice-${invoiceNumber}.pdf`,
      content:     invoicePdfBuffer,
      contentType: 'application/pdf',
    },
  ];

  if (ticketPdfBuffer) {
    attachments.push({
      filename:    `e-ticket-${invoiceNumber}.pdf`,
      content:     ticketPdfBuffer,
      contentType: 'application/pdf',
    });
  }

  await deliverMail({
    from:        FROM,
    to:          buyerEmail,
    subject:     `Invoice #${invoiceNumber} — ${eventName}`,
    html,
    attachments,
  });
}

// ── EMAIL 5: Payment Proof Correction Email ──────────────────────────────────
async function sendCorrectionRequestEmail({
  buyerEmail,
  buyerName,
  eventName,
  transferRef,
  reason,
  returnUrl,
  totalAmount,
  holdExpiresAt = null,
}) {
  const safeReason = escHtml(reason);
  const hasDeadline = Boolean(holdExpiresAt && !Number.isNaN(new Date(holdExpiresAt).getTime()));

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(buyerName)},<br><br>
      We have reviewed your payment submission for <strong>${escHtml(eventName)}</strong>. Before we can confirm your booking and issue your tickets, we need you to update your payment proof.
    </p>

    ${detailsTable('Booking Details', `
      ${detailRow('Booking Reference', transferRef || '—')}
      ${detailRow('Amount Due', `PKR ${Number(totalAmount || 0).toLocaleString()}`)}
      ${hasDeadline ? detailRow('Reservation Expires', formatPktDateTime(holdExpiresAt)) : ''}
    `)}

    <div style="background:#fffbeb;border:1px solid #fde68a;border-left:4px solid #d97706;border-radius:8px;padding:14px 16px;margin-bottom:20px;">
      <div style="font-size:11px;font-weight:800;color:#92400e;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:5px;">What Needs Attention</div>
      <div style="font-size:14px;font-weight:600;color:#78350f;line-height:1.55;">${safeReason}</div>
    </div>

    ${primaryButton('Update Payment Proof', returnUrl)}

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:0 0 16px;">
      Please follow the instructions above and submit the updated payment proof using the button provided.<br>
      You do not need to create a new booking.<br>
      ${hasDeadline ? `Your reserved seats remain held until <strong>${escHtml(formatPktDateTime(holdExpiresAt))}</strong>.<br>` : ''}
      Your tickets will be issued once your payment has been successfully verified.
    </p>

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:16px 0 0;">
      If you need assistance, reply to this email and our team will help you.<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: 'Please update your payment proof to complete your booking.',
    statusText:  'ACTION REQUIRED',
    statusTone:  'warning',
    heading:     'Your payment proof needs an update.',
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Action required: Update your payment proof — ${eventName}`,
    html,
  });
}

// ── EMAIL 6: Payment Verification Unsuccessful Email ───────────────────────────
async function sendTransferRejectionEmail({
  buyerEmail,
  buyerName,
  eventName,
  transferRef,
  reason,
  bookingStatus = 'Not Verified',
}) {
  const safeReason = escHtml(reason);
  const supportSubject = encodeURIComponent(`Support Request: Booking ${transferRef || ''} (${eventName})`);
  const supportUrl = `mailto:${SUPPORT_EMAIL}?subject=${supportSubject}`;

  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(buyerName)},<br><br>
      We have reviewed your payment submission for <strong>${escHtml(eventName)}</strong>. Unfortunately, we were unable to verify your payment based on the information provided.
    </p>

    ${detailsTable('Booking Details', `
      ${detailRow('Booking Reference', transferRef || '—')}
      ${detailRow('Event', eventName)}
      ${detailRow('Booking Status', bookingStatus)}
    `)}

    <div style="background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;border-radius:8px;padding:14px 16px;margin-bottom:20px;">
      <div style="font-size:11px;font-weight:800;color:#991b1b;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:5px;">Reason for Unsuccessful Verification</div>
      <div style="font-size:14px;font-weight:600;color:#7f1d1d;line-height:1.55;">${safeReason}</div>
    </div>

    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#334155;line-height:1.65;margin-bottom:16px;">
      <strong style="color:#070b13;">What Happens Next?</strong><br>
      If you have already completed your payment or believe this decision was made in error, please contact our support team with your transaction receipt and booking reference.<br>
      Please do not make another payment until the issue has been clarified.<br>
      Your tickets have not been issued.
    </div>

    ${primaryButton('Contact Support', supportUrl)}

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:16px 0 0;">
      We're here to help resolve any issues with your booking.<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: 'We were unable to verify your payment. Please review the details inside.',
    statusText:  'PAYMENT NOT VERIFIED',
    statusTone:  'danger',
    heading:     "We couldn't verify your payment.",
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Payment verification unsuccessful — ${eventName}`,
    html,
  });
}

// ── EMAIL 7: Waitlist Tickets Available Notification ─────────────────────────
async function sendWaitlistAvailableEmail({
  email,
  name,
  eventName,
  categoryName,
  bookUrl,
}) {
  const bodyHtml = `
    <p style="font-size:14.5px;line-height:1.65;color:#334155;margin:0 0 20px;">
      Hi ${escHtml(name)},<br><br>
      Tickets for <strong>${escHtml(categoryName)}</strong> at <strong>${escHtml(eventName)}</strong> are now available. Since you joined the waitlist, you can complete your booking below before capacity fills up again.
    </p>

    ${detailsTable('Availability Details', `
      ${detailRow('Event', eventName)}
      ${detailRow('Ticket Type', categoryName)}
    `)}

    ${primaryButton('Book Tickets Now', bookUrl)}

    <p style="font-size:13px;line-height:1.65;color:#475569;margin:16px 0 0;">
      Need assistance? Reply to this email and our team will help you.<br>
      <strong>Team Faisalabad Times</strong>
    </p>
  `;

  const html = wrapEmailLayout({
    previewText: `Tickets for ${eventName} (${categoryName}) are now available.`,
    statusText:  'TICKETS AVAILABLE',
    statusTone:  'success',
    heading:     'Tickets are now available',
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      email,
    subject: `Tickets available — ${eventName} (${categoryName})`,
    html,
  });
}

async function sendOrderLink(to,url) {
  return deliverMail({from:process.env.FROM_EMAIL || process.env.SMTP_USER,to,
    subject:'Your private Faisalabad Times booking link',
    text:'Open your booking here: '+url+'\nKeep this link private. Anyone with it can access your order. If you did not request it, ignore this email.'});
}

async function sendOrderAlert(order) {
  const to=process.env.ORDER_ALERT_EMAIL || process.env.SMTP_USER;
  if(!to) throw new Error('Order alert inbox not configured');
  const wa=order.status==='whatsapp_pending';
  const title=wa ? 'WhatsApp order - awaiting payment' : 'Payment screenshot ready for review';
  const ref=order.transfer_ref || order.id.slice(-10).toUpperCase();
  const eventName=order.event_name || order.events?.name || 'Event';
  const categoryName=order.category_name || order.seat_categories?.name || '';
  const panel=process.env.ADMIN_URL ? new URL('/purchases?view='+(wa?'whatsapp':'review'),process.env.ADMIN_URL).href : 'Open Admin > Purchases';
  await deliverMail({from:process.env.FROM_EMAIL || process.env.SMTP_USER,to,
    subject:`Faisalabad Times | ${title} | ${eventName} | ${ref}`,
    text:[
      title,
      `Event: ${eventName}`,
      categoryName ? `Ticket Type: ${categoryName}` : null,
      order.buyer_name ? `Buyer: ${order.buyer_name}` : null,
      `Order: ${ref}`,
      `Tickets: ${order.quantity}`,
      `Expected: PKR ${Number(order.total_amount).toLocaleString('en-PK')}`,
      'Confirm the transfer in the receiving account before releasing tickets.',
      panel,
    ].filter(Boolean).join('\n')});
}

function sendPortalLink(to,url){
  return deliverMail({to,from:process.env.FROM_EMAIL||process.env.SMTP_USER,subject:'Faisalabad Times | My tickets',
    text:'Your private booking link expires in 15 minutes. Do not forward it.\n'+url});
}

async function sendPostEventRecapEmail({ buyerEmail, buyerName, eventName, upcomingEvents = [] }) {
  const safeName = escapeHtml(buyerName || 'Guest');
  const safeEvent = escapeHtml(eventName || 'our event');
  const baseUrl = (process.env.CLIENT_URL || 'https://www.faisalabadtimes.co').replace(/\/$/, '');
  const upcomingHtml = upcomingEvents.length
    ? `<div style="margin:20px 0;padding:14px 16px;background:#161616;border:1px solid rgba(255,255,255,0.08);border-radius:10px;">
         <p style="margin:0 0 10px;color:#f59e0b;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Upcoming on Faisalabad Times</p>
         ${upcomingEvents.slice(0, 3).map(ev => `<p style="margin:6px 0;color:#e5e7eb;font-size:13px;">• <strong>${escapeHtml(ev.name)}</strong>${ev.venue ? ` — ${escapeHtml(ev.venue)}` : ''}</p>`).join('')}
       </div>`
    : '';
  const bodyHtml = `
    <p style="margin:0 0 16px;color:#e5e7eb;font-size:15px;line-height:1.65;">Hi ${safeName},</p>
    <p style="margin:0 0 16px;color:#d1d5db;font-size:14px;line-height:1.65;">
      Thank you for joining us at <strong>${safeEvent}</strong>! We hope you had an unforgettable time.
    </p>
    ${upcomingHtml}
    <div style="margin:24px 0;text-align:center;">
      <a href="${baseUrl}" style="display:inline-block;background:#f59e0b;color:#0a0a0a;font-weight:700;font-size:14px;text-decoration:none;padding:12px 26px;border-radius:8px;">Explore Upcoming Events →</a>
    </div>
    <p style="margin:0;color:#9ca3af;font-size:13px;line-height:1.6;">See you at the next one!<br><strong>Team Faisalabad Times</strong></p>
  `;
  const html = wrapEmailLayout({
    previewText: `Thank you for attending ${eventName}!`,
    statusText:  'THANK YOU',
    statusTone:  'success',
    heading:     `Thanks for attending ${eventName}!`,
    bodyHtml,
  });
  await deliverMail({
    from: FROM,
    to: buyerEmail,
    subject: `Thank you for attending ${eventName} — Faisalabad Times`,
    html,
  });
}
async function sendIncompleteOrderEmail({ buyerEmail, buyerName, eventName, eventVenue, orderRef, totalAmount, resumeUrl, customSubject, customMessage, promoCode }) {
  const safeName = escapeHtml(buyerName || 'Guest');
  const safeEvent = escapeHtml(eventName || 'your event');
  const safeRef = escapeHtml(orderRef || '');
  const safeNote = customMessage ? `<p style="margin:0 0 16px;padding:12px 14px;background:rgba(245,158,11,0.1);border-left:3px solid #f59e0b;border-radius:6px;color:#fde68a;font-size:13px;line-height:1.6;">${escapeHtml(customMessage)}</p>` : '';
  const safePromo = promoCode ? `<p style="margin:8px 0 0;color:#4ade80;font-size:12px;font-weight:700;">Use Promo Code: ${escapeHtml(promoCode)}</p>` : '';
  const bodyHtml = `
    <p style="margin:0 0 16px;color:#e5e7eb;font-size:15px;line-height:1.65;">Hi ${safeName},</p>
    <p style="margin:0 0 16px;color:#d1d5db;font-size:14px;line-height:1.65;">
      You started a ticket booking for <strong>${safeEvent}</strong>${eventVenue ? ` at ${escapeHtml(eventVenue)}` : ''}, but we haven't received your payment proof yet.
    </p>
    ${safeNote}
    <div style="margin:18px 0;padding:14px 16px;background:#161616;border:1px solid rgba(245,158,11,0.3);border-radius:10px;">
      <p style="margin:0 0 6px;color:#f59e0b;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Booking Reference: ${safeRef}</p>
      <p style="margin:0;color:#ffffff;font-size:15px;font-weight:700;">Amount Due: PKR ${Number(totalAmount || 0).toLocaleString('en-PK')}</p>
      ${safePromo}
    </div>
    <p style="margin:0 0 18px;color:#d1d5db;font-size:14px;line-height:1.65;">
      Seats are limited — tap below to complete your booking and get your e-tickets before they sell out.
    </p>
    <div style="margin:24px 0;text-align:center;">
      <a href="${escapeHtml(resumeUrl)}" style="display:inline-block;background:#f59e0b;color:#0a0a0a;font-weight:700;font-size:14px;text-decoration:none;padding:13px 26px;border-radius:8px;">Complete My Booking →</a>
    </div>
    <p style="margin:0;color:#9ca3af;font-size:13px;">Need help? Simply reply to this email.<br><strong>Team Faisalabad Times</strong></p>
  `;
  const html = wrapEmailLayout({
    previewText: `Complete your booking for ${eventName} (${orderRef})`,
    statusText:  'COMPLETE YOUR BOOKING',
    statusTone:  'warning',
    heading:     'Your tickets are waiting!',
    bodyHtml,
  });
  await deliverMail({
    from: FROM,
    to: buyerEmail,
    subject: customSubject ? String(customSubject).trim() : `Complete your booking — ${eventName} (${orderRef})`,
    html,
  });
}

async function sendEventPromoEmail({ buyerEmail, buyerName, eventName, eventDate, eventVenue, startingPrice, eventUrl, customSubject, customMessage, promoCode }) {
  const safeName = escapeHtml(buyerName || 'Friend');
  const safeEvent = escapeHtml(eventName || 'New Event');
  const dateStr = eventDate ? formatEventDate(eventDate) : '';
  const safeNote = customMessage ? `<p style="margin:0 0 16px;padding:12px 14px;background:rgba(245,158,11,0.1);border-left:3px solid #f59e0b;border-radius:6px;color:#fde68a;font-size:13px;line-height:1.6;">${escapeHtml(customMessage)}</p>` : '';
  const safePromo = promoCode ? `<p style="margin:8px 0 0;color:#4ade80;font-size:13px;font-weight:700;">Special Promo Code: ${escapeHtml(promoCode)} (auto-applied via button below)</p>` : '';
  const bodyHtml = `
    <p style="margin:0 0 16px;color:#e5e7eb;font-size:15px;line-height:1.65;">Hi ${safeName},</p>
    <p style="margin:0 0 16px;color:#d1d5db;font-size:14px;line-height:1.65;">
      As a valued Faisalabad Times guest, you're invited to our upcoming event: <strong>${safeEvent}</strong>!
    </p>
    ${safeNote}
    <div style="margin:18px 0;padding:16px;background:#161616;border:1px solid rgba(245,158,11,0.3);border-radius:10px;">
      ${dateStr ? `<p style="margin:0 0 6px;color:#e5e7eb;font-size:13px;"><strong>Date:</strong> ${escapeHtml(dateStr)}</p>` : ''}
      ${eventVenue ? `<p style="margin:0 0 6px;color:#e5e7eb;font-size:13px;"><strong>Venue:</strong> ${escapeHtml(eventVenue)}</p>` : ''}
      ${startingPrice != null ? `<p style="margin:0;color:#f59e0b;font-size:14px;font-weight:700;">Tickets starting from PKR ${Number(startingPrice).toLocaleString('en-PK')}</p>` : ''}
      ${safePromo}
    </div>
    <div style="margin:24px 0;text-align:center;">
      <a href="${escapeHtml(eventUrl)}" style="display:inline-block;background:#f59e0b;color:#0a0a0a;font-weight:700;font-size:14px;text-decoration:none;padding:13px 28px;border-radius:8px;">Book Tickets Now →</a>
    </div>
    <p style="margin:0;color:#9ca3af;font-size:13px;">See you there!<br><strong>Team Faisalabad Times</strong></p>
  `;
  const html = wrapEmailLayout({
    previewText: `New on Faisalabad Times: ${eventName}`,
    statusText:  'UPCOMING EVENT',
    statusTone:  'info',
    heading:     eventName,
    bodyHtml,
  });
  await deliverMail({
    from: FROM,
    to: buyerEmail,
    subject: customSubject ? String(customSubject).trim() : `You're invited: ${eventName} — Faisalabad Times`,
    html,
  });
}

module.exports = {
  sendPortalLink,
  sendOrderAlert,
  sendOrderLink,
  sendPaymentConfirmation,
  sendTicketEmail,
  sendEventReminder,
  sendOnSpotInvoiceEmail,
  sendCorrectionRequestEmail,
  sendTransferRejectionEmail,
  sendWaitlistAvailableEmail,
  sendPostEventRecapEmail,
  sendIncompleteOrderEmail,
  sendEventPromoEmail,
  getCapturedEmails,
  clearCapturedEmails,
};
