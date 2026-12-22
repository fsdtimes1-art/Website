const PDFDocument = require('pdfkit');
const QRCode      = require('qrcode');
const JSZip       = require('jszip');

/**
 * Generates a PDF buffer containing one page per ticket.
 * Each page has event info, buyer details, seat number, and a QR code.
 *
 * @param {Array}  tickets  - array of ticket rows from DB
 * @param {Object} event    - event row
 * @param {Object} category - seat_category row
 * @returns {Promise<Buffer>}
 */
async function generateTicketPDF(tickets, event, category, options = {}) {
  const isPr = Boolean(options.isPr);
  return new Promise(async (resolve, reject) => {
    try {
      // Ticket size: standard boarding-pass proportions
      const doc = new PDFDocument({
        size:    [595, 280],
        margins: { top: 0, bottom: 0, left: 0, right: 0 }
      });

      const chunks = [];
      doc.on('data',  chunk => chunks.push(chunk));
      doc.on('end',   ()    => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i];

        if (i > 0) doc.addPage();

        // Ticket background
        doc.rect(0, 0, 595, 280).fill('#0a0a0a');

        // Faisalabad Times accent bar
        doc.rect(0, 0, 6, 280).fill('#29dcff');

        // Top header band
        doc.rect(6, 0, 589, 58).fill('#111111');

        // Company name
        doc
          .fillColor('#29dcff')
          .font('Helvetica-Bold')
          .fontSize(18)
          .text('FAISALABAD TIMES', 22, 19);

        // Confirmed badge (top right)
        doc.roundedRect(418, 10, 160, 36, 4).fill('#29dcff');
        doc
          .fillColor('#000000')
          .font('Helvetica-Bold')
          .fontSize(10)
          .text('TICKET CONFIRMED', 426, 22);

        // Event name
        doc
          .fillColor('#ffffff')
          .font('Helvetica-Bold')
          .fontSize(20)
          .text(event.name, 22, 72, { width: 350 });

        // Date and venue — MUST use toLocaleString (not toLocaleDateString)
        // so hours are included. timeZone: 'Asia/Karachi' is required; without
        // it Node.js renders the UTC time (e.g. 11:00am UTC instead of 4:00pm PKT).
        const dateStr = new Date(event.date).toLocaleString('en-PK', {
          timeZone: 'Asia/Karachi',
          weekday:  'long',
          year:     'numeric',
          month:    'long',
          day:      'numeric',
          hour:     '2-digit',
          minute:   '2-digit',
          hour12:   true,
        });

        doc
          .fillColor('#9ca3af')
          .font('Helvetica')
          .fontSize(9.5);

        doc.text(`  ${dateStr}`,  22, 128);
        doc.text(`  ${event.venue}`, 22, 144);

        // Ticket detail boxes
        const boxY  = 170;
        const boxes = [
          { label: 'PASSENGER',  value: ticket.buyer_name },
          { label: 'CATEGORY',   value: category.name },
          { label: 'SEAT NO.',   value: ticket.seat_number },
          { label: 'PRICE',      value: isPr ? 'PKR 0 (PR)' : `PKR ${Number(category.price).toLocaleString()}` }
        ];

        boxes.forEach((box, idx) => {
          const x = 22 + idx * 103;

          // Box background
          doc.rect(x, boxY, 97, 54).fill('#1a1a1a');

          // Label
          doc
            .fillColor('#29dcff')
            .font('Helvetica-Bold')
            .fontSize(7)
            .text(box.label, x + 8, boxY + 8);

          // Value
          doc
            .fillColor('#ffffff')
            .font('Helvetica-Bold')
            .fontSize(11)
            .text(box.value, x + 8, boxY + 22, { width: 82 });
        });

        // Divider before QR section
        doc
          .moveTo(444, 62)
          .lineTo(444, 262)
          .strokeColor('#2a2a2a')
          .lineWidth(1)
          .stroke();

        // QR code
        const qrDataUrl = await QRCode.toDataURL(ticket.qr_code, {
          width:  140,
          margin: 1,
          color: {
            dark:  '#ffffff',
            light: '#0a0a0a'
          }
        });

        // Strip data URL prefix to get raw base64
        const qrBase64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
        const qrBuffer = Buffer.from(qrBase64, 'base64');

        doc.image(qrBuffer, 452, 66, { width: 124, height: 124 });

        // Scan label under QR
        doc
          .fillColor('#6b7280')
          .font('Helvetica')
          .fontSize(7)
          .text('SCAN AT ENTRY', 452, 196, { width: 124, align: 'center' });

        // Ticket index for multiple tickets
        if (tickets.length > 1) {
          doc
            .fillColor('#29dcff')
            .font('Helvetica-Bold')
            .fontSize(8)
            .text(`${i + 1} of ${tickets.length}`, 452, 212, { width: 124, align: 'center' });
        }

        // Ticket ID footer
        doc
          .fillColor('#374151')
          .font('Helvetica')
          .fontSize(7)
          .text(`Ticket ID: ${ticket.id}`, 22, 248)
          .text(`Order:     ${ticket.purchase_id}`, 22, 258);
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
