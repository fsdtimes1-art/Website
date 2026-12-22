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

const BRAND_NAME    = 'Faisalabad Times';
const BRAND_TAGLINE = "Faisalabad's Event & Media Desk";
const BRAND_GOLD    = '#f59e0b';
const BRAND_CYAN    = '#29dcff';
const FROM          = `${BRAND_NAME} <${process.env.FROM_EMAIL || 'tickets@faisalabadtimes.co'}>`;

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPktDateTime(dateInput) {
  if (!dateInput) return 'To Be Announced';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'To Be Announced';
  return d.toLocaleString('en-PK', {
    timeZone: 'Asia/Karachi',
    weekday:  'long',
    year:     'numeric',
    month:    'long',
    day:      'numeric',
    hour:     '2-digit',
    minute:   '2-digit',
    hour12:   true,
  });
}

function wrapEmailLayout({ badgeText, badgeBg = BRAND_GOLD, badgeColor = '#0a0a0a', bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:24px 12px;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e5e7eb;">
    <tr>
      <td style="background:#0a0a0a;padding:30px 28px;text-align:center;border-top:4px solid ${BRAND_GOLD};">
        <div style="font-size:24px;font-weight:800;letter-spacing:3px;color:${BRAND_GOLD};text-transform:uppercase;">${BRAND_NAME}</div>
        <div style="font-size:12px;color:#9ca3af;margin-top:4px;letter-spacing:0.5px;">${BRAND_TAGLINE}</div>
        <div style="display:inline-block;margin-top:16px;padding:6px 16px;border-radius:999px;background:${badgeBg};color:${badgeColor};font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;">
          ${badgeText}
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:30px 28px;">
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="background:#f9fafb;padding:18px 28px;text-align:center;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
        <strong style="color:#111827;">${BRAND_NAME}</strong> &middot; ${BRAND_TAGLINE}<br>
        <span style="font-size:11px;color:#9ca3af;">Faisalabad, Pakistan &middot; Need help? Reply to this email.</span>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function detailRow(label, value) {
  return `
    <tr>
      <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;font-size:11px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:0.8px;width:36%;">${label}</td>
      <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;font-size:14px;font-weight:600;color:#111827;">${value}</td>
    </tr>`;
}

// EMAIL 1 - Payment Confirmation
async function sendPaymentConfirmation({
  buyerEmail,
  buyerName,
  eventName,
  eventDate,
  eventVenue,
  quantity,
  categoryName,
  totalAmount,
  purchaseId
}) {
  const formattedDate = formatPktDateTime(eventDate);
  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">Hello, ${buyerName}!</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 22px;">
      Your booking is confirmed. Your official ticket PDF with scannable QR code(s) is being delivered in a separate email.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:18px;">
      ${detailRow('Event', eventName)}
      ${detailRow('Date & Time', formattedDate)}
      ${detailRow('Venue', eventVenue || 'TBA')}
      ${detailRow('Category', categoryName)}
      ${detailRow('Quantity', `${quantity} ticket${quantity > 1 ? 's' : ''}`)}
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0a0a0a;border-radius:10px;margin-bottom:18px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;font-weight:600;color:#9ca3af;">Total Amount</td>
        <td style="padding:16px 18px;font-size:20px;font-weight:800;color:${BRAND_GOLD};text-align:right;">PKR ${Number(totalAmount || 0).toLocaleString()}</td>
      </tr>
    </table>
    <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:13px 15px;font-size:13px;color:#1e40af;line-height:1.5;">
      Present your QR code at the venue gate for instant entry.
    </div>
    <p style="font-size:11px;color:#9ca3af;margin:16px 0 0;">Order Reference: ${purchaseId}</p>
  `;

  const html = wrapEmailLayout({ badgeText: 'Booking Confirmed', badgeBg: BRAND_CYAN, bodyHtml });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Booking Confirmed — ${eventName}`,
    html,
  });
}

// EMAIL 2 - Ticket with PDF attachment (Enhanced table-based layout, attendee names & PR support)
async function sendTicketEmail({
  buyerEmail,
  buyerName,
  eventName,
  tickets,
  pdfBuffer,
  eventDate,
  eventVenue,
  categoryName,
  isPr = false,
}) {
  const ticketRowsHtml = tickets.map((t) => `
    <tr>
      <td style="padding:12px 14px;border-bottom:1px solid #e5e7eb;font-size:14px;font-weight:700;color:#111827;">${t.seat_number}</td>
      <td style="padding:12px 14px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#374151;">${t.buyer_name || buyerName}</td>
      <td style="padding:12px 14px;border-bottom:1px solid #e5e7eb;font-size:12px;font-weight:700;color:${isPr ? '#d97706' : '#059669'};text-align:right;">
        ${isPr ? 'PR / COMP (PKR 0)' : 'CONFIRMED'}
      </td>
    </tr>
  `).join('');

  const bodyHtml = `
    <p style="font-size:20px;font-weight:800;margin:0 0 8px;color:#111827;text-align:center;">
      Your Ticket${tickets.length > 1 ? 's Are' : ' Is'} Ready!
    </p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 22px;text-align:center;">
      Hi <strong>${buyerName}</strong>, your official PDF pass${tickets.length > 1 ? 'es are' : ' is'} attached to this email for <strong>${eventName}</strong>.
    </p>

    ${(eventDate || eventVenue || categoryName) ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:18px;">
      ${eventDate ? detailRow('Date & Time', formatPktDateTime(eventDate)) : ''}
      ${eventVenue ? detailRow('Venue', eventVenue) : ''}
      ${categoryName ? detailRow('Tier', categoryName) : ''}
    </table>` : ''}

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:20px;">
      <tr style="background:#0a0a0a;">
        <th align="left" style="padding:10px 14px;font-size:11px;font-weight:700;color:${BRAND_GOLD};text-transform:uppercase;letter-spacing:0.8px;">Seat / Pass</th>
        <th align="left" style="padding:10px 14px;font-size:11px;font-weight:700;color:#d1d5db;text-transform:uppercase;letter-spacing:0.8px;">Attendee</th>
        <th align="right" style="padding:10px 14px;font-size:11px;font-weight:700;color:#d1d5db;text-transform:uppercase;letter-spacing:0.8px;">Status</th>
      </tr>
      ${ticketRowsHtml}
    </table>

    <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:14px 16px;font-size:13px;color:#92400e;line-height:1.6;">
      <strong>Entry Instructions:</strong> Download the attached PDF to your phone (or print it) and present the QR code at the venue gate. Each QR code is valid for <strong>one scan only</strong>.
    </div>
  `;

  const html = wrapEmailLayout({
    badgeText: isPr ? 'PR / Guest Pass Issued' : 'E-Ticket Confirmed',
    badgeBg: BRAND_GOLD,
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Your Tickets — ${eventName}`,
    html,
    attachments: [{
      filename:    `tickets-${eventName.replace(/\s+/g, '-').toLowerCase()}.pdf`,
      content:     pdfBuffer,
      contentType: 'application/pdf',
    }],
  });
}

// EMAIL 3 - Event Reminder (1 day before)
async function sendEventReminder({
  buyerEmail,
  buyerName,
  eventName,
  eventDate,
  eventVenue,
  quantity,
  categoryName,
  purchaseId
}) {
  const formattedDate = formatPktDateTime(eventDate);
  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">See you tomorrow, ${buyerName}!</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 20px;">
      This is a friendly reminder that <strong>${eventName}</strong> is happening tomorrow. Please keep your ticket PDF ready.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:18px;">
      ${detailRow('Event', eventName)}
      ${detailRow('Date & Time', formattedDate)}
      ${detailRow('Venue', eventVenue || 'TBA')}
      ${detailRow('Category', categoryName)}
      ${detailRow('Quantity', `${quantity} ticket${quantity > 1 ? 's' : ''}`)}
    </table>
    <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:14px 16px;font-size:13px;color:#166534;line-height:1.7;">
      <strong>Quick Checklist:</strong><br>
      &bull; Save your ticket PDF on your phone before arriving<br>
      &bull; Arrive a little early for smooth gate scanning<br>
      &bull; Keep your screen brightness up when scanning your QR code
    </div>
    <p style="font-size:11px;color:#9ca3af;margin:16px 0 0;">Order Reference: ${purchaseId}</p>
  `;

  const html = wrapEmailLayout({ badgeText: "Tomorrow's The Day", badgeBg: BRAND_GOLD, bodyHtml });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Reminder: ${eventName} is Tomorrow!`,
    html,
  });
}

// EMAIL 4 - On-Spot Event Day Billing Invoice (+ optional E-Ticket PDF)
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
    ? 'Your physical ticket(s) have been handed over to you on the spot. Your official invoice PDF is attached below.'
    : 'Your E-Ticket PDF (with scannable QR code) and official invoice PDF are attached to this email.';

  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">Thank you, ${buyerName}!</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 20px;">${deliveryText}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:18px;">
      ${detailRow('Event', eventName)}
      ${detailRow('Category & Qty', `${categoryName} &times; ${quantity}`)}
      ${detailRow('Payment Method', (paymentMethod || 'Cash').toUpperCase())}
    </table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0a0a0a;border-radius:10px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;font-weight:600;color:#9ca3af;">Total Paid</td>
        <td style="padding:16px 18px;font-size:20px;font-weight:800;color:${BRAND_GOLD};text-align:right;">PKR ${Number(totalAmount || 0).toLocaleString()}</td>
      </tr>
    </table>
  `;

  const html = wrapEmailLayout({ badgeText: `Invoice #${invoiceNumber}`, badgeBg: BRAND_GOLD, bodyHtml });

  const attachments = [
    {
      filename:    `invoice-${invoiceNumber}.pdf`,
      content:     invoicePdfBuffer,
      contentType: 'application/pdf',
    },
  ];

  if (ticketPdfBuffer) {
    attachments.push({
      filename:    `tickets-${invoiceNumber}.pdf`,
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

// EMAIL 5 - Direct Transfer Correction Request (sent when admin requests clearer screenshot / valid TX ref)
async function sendCorrectionRequestEmail({
  buyerEmail,
  buyerName,
  eventName,
  transferRef,
  reason,
  returnUrl,
  totalAmount,
}) {
  const safeName  = escHtml(buyerName);
  const safeEvent = escHtml(eventName);
  const safeRef   = escHtml(transferRef || '—');
  const safeReason = escHtml(reason);
  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">Action Needed, ${safeName}</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 20px;">
      We reviewed your direct transfer submission for <strong>${safeEvent}</strong>, and our team needs a quick update before we can approve and issue your ticket(s).
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:18px;">
      ${detailRow('Order Reference', safeRef)}
      ${detailRow('Amount Expected', `PKR ${Number(totalAmount || 0).toLocaleString()}`)}
    </table>
    <div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:14px 16px;margin-bottom:22px;">
      <div style="font-size:11px;font-weight:800;color:#b45309;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">Reviewer Note</div>
      <div style="font-size:14px;font-weight:600;color:#78350f;line-height:1.5;">${safeReason}</div>
    </div>
    ${returnUrl ? `
    <div style="text-align:center;margin:22px 0;">
      <a href="${returnUrl}" style="display:inline-block;background:${BRAND_GOLD};color:#0a0a0a;text-decoration:none;font-size:14px;font-weight:800;padding:13px 26px;border-radius:8px;">
        Upload Corrected Proof &rarr;
      </a>
    </div>
    <p style="font-size:12px;color:#6b7280;text-align:center;margin:0;">Your reserved seats remain held while you resubmit on the same booking.</p>
    ` : ''}
  `;

  const html = wrapEmailLayout({
    badgeText: 'Proof Correction Requested',
    badgeBg:   BRAND_GOLD,
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Action Needed: Payment Proof Update — ${eventName} (${transferRef || ''})`,
    html,
  });
}

// EMAIL 6 - Direct Transfer Rejection Notice
async function sendTransferRejectionEmail({
  buyerEmail,
  buyerName,
  eventName,
  transferRef,
  reason,
}) {
  const safeName   = escHtml(buyerName);
  const safeEvent  = escHtml(eventName);
  const safeRef    = escHtml(transferRef || 'Order');
  const safeReason = escHtml(reason);
  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">Hello, ${safeName}</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 20px;">
      Unfortunately, your direct transfer verification for <strong>${safeEvent}</strong> (${safeRef}) could not be approved.
    </p>
    <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:14px 16px;margin-bottom:18px;">
      <div style="font-size:11px;font-weight:800;color:#b91c1c;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">Reason</div>
      <div style="font-size:14px;font-weight:600;color:#7f1d1d;line-height:1.5;">${safeReason}</div>
    </div>
    <p style="font-size:13px;color:#4b5563;line-height:1.6;margin:0;">
      If you believe this was a mistake or already sent the payment, please reply to this email or contact our team on WhatsApp with your transaction receipt.
    </p>
  `;

  const html = wrapEmailLayout({
    badgeText:  'Payment Not Approved',
    badgeBg:    '#ef4444',
    badgeColor: '#ffffff',
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      buyerEmail,
    subject: `Payment Verification Update — ${eventName} (${transferRef || ''})`,
    html,
  });
}

// EMAIL 7 - Waitlist Seat Available Notification
async function sendWaitlistAvailableEmail({
  email,
  name,
  eventName,
  categoryName,
  bookUrl,
}) {
  const bodyHtml = `
    <p style="font-size:18px;font-weight:700;margin:0 0 8px;color:#111827;">Good news, ${name}!</p>
    <p style="font-size:14px;line-height:1.6;color:#4b5563;margin:0 0 20px;">
      Tickets for <strong>${categoryName}</strong> at <strong>${eventName}</strong> are now available! Since you joined our waitlist, you can book your spot right now before they sell out again.
    </p>
    <div style="text-align:center;margin:24px 0;">
      <a href="${bookUrl}" style="display:inline-block;background:${BRAND_GOLD};color:#0a0a0a;text-decoration:none;font-size:14px;font-weight:800;padding:13px 26px;border-radius:8px;">
        Book Tickets Now &rarr;
      </a>
    </div>
  `;

  const html = wrapEmailLayout({
    badgeText: 'Tickets Now Available',
    badgeBg:   BRAND_CYAN,
    bodyHtml,
  });

  await deliverMail({
    from:    FROM,
    to:      email,
    subject: `Tickets Available: ${eventName} (${categoryName})`,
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
