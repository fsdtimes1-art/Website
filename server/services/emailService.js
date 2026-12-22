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
      Your booking for <strong>${escHtml(eventName)}</strong> has been confirmed. Your official e-ticket PDF with scannable QR code(s) is being sent separately.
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
      Your booking for <strong>${safeEvent}</strong> has been confirmed. Your official e-ticket is attached to this email.<br>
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

    ${primaryButton('View My Booking', viewBookingUrl)}

    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;font-size:13px;color:#334155;line-height:1.65;">
      <strong style="color:#070b13;">Entry Instructions</strong><br>
      Download your attached e-ticket or bring a printed copy. Present your unique QR code at the venue entrance for verification.<br>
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

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Your e-ticket is confirmed — ${eventName}`,
    html,
    attachments: [{
      filename:    `e-ticket-${String(eventName || 'event').replace(/\s+/g, '-').toLowerCase()}.pdf`,
      content:     pdfBuffer,
      contentType: 'application/pdf',
    }],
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
      &bull; Download your e-ticket PDF to your phone before arriving<br>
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

module.exports = {
  sendPaymentConfirmation,
  sendTicketEmail,
  sendEventReminder,
  sendOnSpotInvoiceEmail,
  sendCorrectionRequestEmail,
  sendTransferRejectionEmail,
  sendWaitlistAvailableEmail,
  getCapturedEmails,
  clearCapturedEmails,
};
