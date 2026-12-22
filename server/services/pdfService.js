const fs          = require('fs');
const path        = require('path');
const PDFDocument = require('pdfkit');
const QRCode      = require('qrcode');
const JSZip       = require('jszip');

const LOGO_PATH = path.resolve(__dirname, '../assets/logo.png');
const HAS_LOGO  = fs.existsSync(LOGO_PATH);

function formatTicketDateParts(dateInput) {
  const dt = new Date(dateInput);
  if (Number.isNaN(dt.getTime())) {
    return { day: 'TBA', date: 'To Be Announced', time: 'TBA' };
  }
  const day = dt.toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', weekday: 'long' });
  const date = dt.toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', month: 'short', day: 'numeric', year: 'numeric' });
  const time = dt.toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: 'numeric', minute: '2-digit', hour12: true });
  return { day, date, time };
}

/**
 * Generates a PDF buffer containing one page per ticket.
 * Clean horizontal admission pass with Midnight Circuit branding,
 * black-on-white QR code, and print-friendly layout.
 *
 * @param {Array}  tickets  - array of ticket rows from DB
 * @param {Object} event    - event row
 * @param {Object} category - seat_category row
 * @param {Object} options  - { isPr, orderReference }
 * @returns {Promise<Buffer>}
 */
async function generateTicketPDF(tickets, event, category, options = {}) {
  const isPr = Boolean(options.isPr);
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size:    [600, 290],
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });

      const chunks = [];
      doc.on('data',  chunk => chunks.push(chunk));
      doc.on('end',   ()    => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const { day, date, time } = formatTicketDateParts(event?.date);
      const timeRange = event?.end_time
        ? `${time} – ${formatTicketDateParts(event.end_time).time}`
        : time;
      const seatLabel = (event?.has_assigned_seating || category?.has_assigned_seating)
        ? 'SEAT NUMBER'
        : 'PASS NUMBER';

      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i];
        if (i > 0) doc.addPage();

        const orderRef = options.orderReference
          || (ticket.purchase_id ? String(ticket.purchase_id).slice(-8).toUpperCase() : '—');
        const priceText = isPr
          ? 'PKR 0 (PR)'
          : `PKR ${Number(category?.price || 0).toLocaleString()}`;

        // Outer white print-friendly pass surface
        doc.rect(0, 0, 600, 290).fill('#ffffff');

        // Compact branded Midnight Circuit header
        doc.rect(0, 0, 600, 52).fill('#070b13');
        doc.rect(0, 0, 600, 3).fill('#29dcff');

        if (HAS_LOGO) {
          try {
            doc.image(LOGO_PATH, 20, 12, { width: 28, height: 28 });
          } catch (_) {}
        }

        const brandX = HAS_LOGO ? 56 : 22;
        doc
          .fillColor('#29dcff')
          .font('Helvetica-Bold')
          .fontSize(13)
          .text('FAISALABAD TIMES', brandX, 14, { width: 240, lineBreak: false });
        doc
          .fillColor('#91a5bb')
          .font('Helvetica')
          .fontSize(7.5)
          .text('OFFICIAL E-TICKET', brandX, 31, { width: 240, lineBreak: false });

        // Status pill (right side of header)
        const statusLabel = isPr ? 'PR / GUEST PASS' : 'CONFIRMED';
        const statusBg    = isPr ? '#fffbeb' : '#ecfdf5';
        const statusFg    = isPr ? '#b45309' : '#059669';
        doc.roundedRect(466, 15, 114, 22, 11).fill(statusBg);
        doc
          .fillColor(statusFg)
          .font('Helvetica-Bold')
          .fontSize(8)
          .text(`Status: ${statusLabel}`, 466, 22, { width: 114, align: 'center' });

        // ── Left Event & Attendee Information ──────────────────
        const leftX = 22;
        const leftW = 376;

        // Event Name (most prominent text after brand identity)
        doc
          .fillColor('#070b13')
          .font('Helvetica-Bold')
          .fontSize(17.5)
          .text(String(event?.name || 'Faisalabad Times Event'), leftX, 66, {
            width: leftW,
            height: 44,
            ellipsis: true,
            lineGap: 1.5,
          });

        // Date, Time & Venue
        doc
          .fillColor('#334155')
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .text(`${day}, ${date} · ${timeRange}`, leftX, 113, { width: leftW, ellipsis: true });
        doc
          .fillColor('#64748b')
          .font('Helvetica')
          .fontSize(9)
          .text(String(event?.venue || 'Venue To Be Announced'), leftX, 128, { width: leftW, ellipsis: true });

        // Subtle rule
        doc.moveTo(leftX, 147).lineTo(398, 147).strokeColor('#e2e8f0').lineWidth(0.75).stroke();

        // Structured 2-row metadata grid (no heavy boxes)
        const drawField = (label, value, x, y, w) => {
          doc
            .fillColor('#64748b')
            .font('Helvetica-Bold')
            .fontSize(7)
            .text(label, x, y, { width: w, lineBreak: false });
          doc
            .fillColor('#070b13')
            .font('Helvetica-Bold')
            .fontSize(10.5)
            .text(String(value || '—'), x, y + 11, { width: w, height: 16, ellipsis: true });
        };

        drawField('TICKET HOLDER', ticket.buyer_name || 'Guest', leftX, 158, 210);
        drawField('TICKET TYPE',   category?.name || 'General',  244,   158, 154);

        drawField(seatLabel,           ticket.seat_number || '—', leftX, 198, 122);
        drawField('TICKET PRICE',      priceText,                 154,   198, 114);
        drawField('BOOKING REFERENCE', orderRef,                  278,   198, 120);

        // Discreet Footer
        doc.moveTo(leftX, 240).lineTo(398, 240).strokeColor('#e2e8f0').lineWidth(0.75).stroke();
        doc
          .fillColor('#64748b')
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .text('Issued via Faisalabad Times', leftX, 249, { width: 260, lineBreak: false });
        doc
          .fillColor('#64748b')
          .font('Helvetica')
          .fontSize(7.2)
          .text('Keep this ticket accessible on your phone or bring a printed copy. Do not share your QR code with others.', leftX, 260, {
            width: 300,
            lineGap: 1,
          });
        doc
          .fillColor('#94a3b8')
          .font('Helvetica')
          .fontSize(6.5)
          .text(`ID: ${String(ticket.id || '').slice(0, 8).toUpperCase()}`, 328, 269, { width: 70, align: 'right' });

        // ── Subtle Perforated Divider ───────────────────────────
        doc.save();
        doc
          .moveTo(416, 56)
          .lineTo(416, 286)
          .dash(4, { space: 4 })
          .strokeColor('#cbd5e1')
          .lineWidth(1)
          .stroke();
        doc.restore();

        // Perforation notches
        doc.circle(416, 52, 5).fill('#f1f5f9');
        doc.circle(416, 290, 5).fill('#f1f5f9');

        // ── Right QR Code Stub ──────────────────────────────────
        const stubX = 432;
        const stubW = 148;

        doc
          .fillColor('#070b13')
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .text('SCAN FOR ENTRY', stubX, 66, { width: stubW, align: 'center' });

        const qrDataUrl = await QRCode.toDataURL(ticket.qr_code, {
          width:  240,
          margin: 2,
          color: {
            dark:  '#000000',
            light: '#ffffff',
          },
        });
        const qrBase64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
        const qrBuffer = Buffer.from(qrBase64, 'base64');

        // White QR frame with clear border
        doc.roundedRect(444, 82, 124, 124, 6).fillAndStroke('#ffffff', '#cbd5e1');
        doc.image(qrBuffer, 449, 87, { width: 114, height: 114 });

        doc
          .fillColor('#475569')
          .font('Helvetica')
          .fontSize(7.5)
          .text('Present this QR code at the venue entrance.', stubX, 214, { width: stubW, align: 'center' });
        doc
          .fillColor('#64748b')
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .text('Valid for one admission only.', stubX, 234, { width: stubW, align: 'center' });

        if (tickets.length > 1) {
          doc
            .fillColor('#108fb5')
            .font('Helvetica-Bold')
            .fontSize(8)
            .text(`Ticket ${i + 1} of ${tickets.length}`, stubX, 256, { width: stubW, align: 'center' });
        }
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Generates a ZIP buffer containing one separate PDF file per ticket.
 * Batched in chunks of 25 so 500+ tickets generate quickly.
 *
 * @param {Array}  tickets  - array of ticket rows from DB
 * @param {Object} event    - event row
 * @param {Object} category - seat_category row
 * @returns {Promise<Buffer>}
 */
async function generateSeparateTicketPDFsZip(tickets, event, category, options = {}) {
  const zip = new JSZip();
  const BATCH_SIZE = 25;

  for (let i = 0; i < tickets.length; i += BATCH_SIZE) {
    const chunk = tickets.slice(i, i + BATCH_SIZE);
    const buffers = await Promise.all(
      chunk.map((t) => generateTicketPDF([t], event, category, options))
    );
    chunk.forEach((t, idx) => {
      const safeName = (t.seat_number || t.id || `ticket-${i + idx + 1}`)
        .replace(/[^a-zA-Z0-9_-]/g, '_');
      zip.file(`${safeName}.pdf`, buffers[idx]);
    });
  }

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 3 },
  });
}

/**
 * Generates a clean A4 Invoice PDF for On-Spot Event Day Billing.
 *
 * @param {Object} inv
 * @returns {Promise<Buffer>}
 */
async function generateInvoicePDF(inv) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size:    'A4',
        margins: { top: 40, bottom: 40, left: 45, right: 45 },
      });

      const chunks = [];
      doc.on('data',  (c) => chunks.push(c));
      doc.on('end',   ()  => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Header band
      doc.rect(0, 0, 595.28, 105).fill('#0a0a0a');
      doc.rect(0, 0, 595.28, 5).fill('#f59e0b');

      doc
        .fillColor('#f59e0b')
        .font('Helvetica-Bold')
        .fontSize(22)
        .text('FAISALABAD TIMES', 45, 28);

      doc
        .fillColor('#9ca3af')
        .font('Helvetica')
        .fontSize(10)
        .text('ON-SPOT EVENT BILLING INVOICE', 45, 56);

      doc
        .fillColor('#ffffff')
        .font('Helvetica-Bold')
        .fontSize(12)
        .text(`INVOICE #${inv.invoiceNumber}`, 340, 32, { width: 210, align: 'right' });

      const dateStr = new Date(inv.createdAt || Date.now()).toLocaleString('en-PK', {
        timeZone: 'Asia/Karachi',
        year:     'numeric',
        month:    'short',
        day:      '2-digit',
        hour:     '2-digit',
        minute:   '2-digit',
        hour12:   true,
      });

      doc
        .fillColor('#9ca3af')
        .font('Helvetica')
        .fontSize(9.5)
        .text(dateStr, 340, 52, { width: 210, align: 'right' });

      doc
        .fillColor('#4ade80')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('PAID • ON-SPOT', 340, 70, { width: 210, align: 'right' });

      // Customer & Event Info
      let y = 130;
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(11).text('BILLED TO', 45, y);
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(11).text('EVENT DETAILS', 310, y);

      y += 18;
      doc.fillColor('#374151').font('Helvetica-Bold').fontSize(11).text(inv.buyerName || 'Walk-in Customer', 45, y);
      doc.fillColor('#374151').font('Helvetica-Bold').fontSize(11).text(inv.eventName || 'Event', 310, y, { width: 240 });

      y += 16;
      doc.fillColor('#6b7280').font('Helvetica').fontSize(9.5);
      if (inv.buyerPhone) doc.text(`Phone: ${inv.buyerPhone}`, 45, y);
      if (inv.eventVenue) doc.text(`Venue: ${inv.eventVenue}`, 310, y, { width: 240 });

      y += 15;
      if (inv.buyerEmail && !inv.buyerEmail.startsWith('walkin@')) {
        doc.text(`Email: ${inv.buyerEmail}`, 45, y);
      }
      if (inv.eventDate) {
        const evDate = new Date(inv.eventDate).toLocaleDateString('en-PK', {
          timeZone: 'Asia/Karachi', year: 'numeric', month: 'short', day: 'numeric',
        });
        doc.text(`Date: ${evDate}`, 310, y);
      }

      // Line Items Table
      y += 35;
      doc.rect(45, y, 505, 28).fill('#111827');
      doc.fillColor('#f59e0b').font('Helvetica-Bold').fontSize(9);
      doc.text('DESCRIPTION', 55, y + 9);
      doc.text('QTY', 320, y + 9, { width: 45, align: 'center' });
      doc.text('UNIT PRICE', 370, y + 9, { width: 85, align: 'right' });
      doc.text('AMOUNT', 460, y + 9, { width: 80, align: 'right' });

      y += 28;
      doc.rect(45, y, 505, 42).fill('#f9fafb');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10.5);
      doc.text(`${inv.categoryName || 'Ticket'} — ${inv.eventName || ''}`, 55, y + 10, { width: 255 });
      doc.font('Helvetica').fontSize(10);
      doc.text(String(inv.quantity), 320, y + 14, { width: 45, align: 'center' });
      doc.text(`PKR ${Number(inv.unitPrice || 0).toLocaleString()}`, 370, y + 14, { width: 85, align: 'right' });
      const subtotal = Number(inv.unitPrice || 0) * Number(inv.quantity || 1);
      doc.font('Helvetica-Bold').text(`PKR ${subtotal.toLocaleString()}`, 460, y + 14, { width: 80, align: 'right' });

      y += 50;

      if (Number(inv.discount || 0) > 0) {
        doc.fillColor('#6b7280').font('Helvetica').fontSize(10);
        doc.text('Discount:', 350, y, { width: 105, align: 'right' });
        doc.fillColor('#dc2626').text(`- PKR ${Number(inv.discount).toLocaleString()}`, 460, y, { width: 80, align: 'right' });
        y += 20;
      }

      // Total Box
      doc.rect(320, y, 230, 36).fill('#0a0a0a');
      doc.fillColor('#9ca3af').font('Helvetica-Bold').fontSize(10).text('TOTAL PAID', 334, y + 12);
      doc.fillColor('#f59e0b').font('Helvetica-Bold').fontSize(14)
        .text(`PKR ${Number(inv.totalAmount || 0).toLocaleString()}`, 420, y + 10, { width: 118, align: 'right' });

      y += 56;
      doc.rect(45, y, 505, 68).fill('#f3f4f6');
      doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9.5).text('DELIVERY & PAYMENT INFO', 58, y + 12);
      doc.fillColor('#374151').font('Helvetica').fontSize(9.5);
      const deliveryLabel = inv.deliveryType === 'physical'
        ? 'Physical Ticket Handed Over on the Spot'
        : 'E-Ticket Issued & Sent via Email';
      doc.text(`Delivery Method: ${deliveryLabel}`, 58, y + 29);
      doc.text(`Payment Method: ${(inv.paymentMethod || 'Cash').toUpperCase()}`, 58, y + 44);

      if (inv.seatNumbers && inv.seatNumbers.length > 0) {
        y += 82;
        doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9.5).text('ISSUED TICKET SEATS:', 45, y);
        doc.fillColor('#4b5563').font('Helvetica').fontSize(9.5).text(inv.seatNumbers.join(', '), 45, y + 15, { width: 505 });
      }

      doc
        .fillColor('#9ca3af')
        .font('Helvetica')
        .fontSize(8.5)
        .text('Thank you for choosing Faisalabad Times. Keep this invoice for your records.', 45, 760, {
          width: 505, align: 'center',
        });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generateTicketPDF, generateSeparateTicketPDFsZip, generateInvoicePDF };
