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

// One phone-sized pass per page. Live tickets never embed a static credential.
async function generateTicketPDF(tickets, event, category, options = {}) {
  const doc = new PDFDocument({size:[380,680], autoFirstPage:false, margin:0})
  const chunks=[]
  const result=new Promise((resolve,reject)=>{
    doc.on('data',part=>chunks.push(part))
    doc.on('end',()=>resolve(Buffer.concat(chunks)))
    doc.on('error',reject)
  })
  const obsidian='#0A0A0A', surface='#141416', ink='#111827', muted='#6B7280', gold='#F59E0B', goldDark='#B45309', lineCol='#E5E7EB'
  const {day,date,time}=formatTicketDateParts(event?.date)
  const end=event?.end_time?' - '+formatTicketDateParts(event.end_time).time:''
  const line=(value,x,y,width,size,color=ink,bold=false,align='left',height=size*1.32)=>{
    const str=String(value||'-').replace(/\s+/g,' ').trim()
    doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size)
    while(size>8.5 && doc.heightOfString(str,{width})>height)doc.fontSize(--size)
    doc.fillColor(color).text(str,x,y,{width,height,align,ellipsis:true})
  }
  const field=(label,value,x,y,w,valColor=ink)=>{
    line(label,x,y,w,8.5,muted,true)
    line(value,x,y+13,w,13.5,valColor,true)
  }
  for(const t of tickets){
    doc.addPage()
    doc.rect(0,0,380,680).fill('#FFFFFF')
    doc.rect(6,6,368,668).lineWidth(1).stroke('#E5E7EB')
    // Top obsidian header + gold trim
    doc.rect(0,0,380,162).fill(obsidian)
    doc.rect(0,0,380,6).fill(gold)
    if (HAS_LOGO) {
      try { doc.image(LOGO_PATH,24,18, {height:28}) } catch {
        doc.roundedRect(24,20,26,26,5).fill(gold)
        line('FT',24,26,26,12,obsidian,true,'center')
      }
    } else {
      doc.roundedRect(24,20,26,26,5).fill(gold)
      line('FT',24,26,26,12,obsidian,true,'center')
    }
    line('FAISALABAD TIMES',58,26,170,10,'#FFFFFF',true)
    doc.roundedRect(256,22,100,20,10).fill(surface).stroke('#374151')
    line(t.dynamic_qr?'BOOKING RECEIPT':(options.isPr?'PR / GUEST PASS':'OFFICIAL E-TICKET'),256,27,100,8.5,gold,true,'center')

    line(event?.name||'Faisalabad Times Event',24,62,332,26,'#FFFFFF',true,'left',64)
    line(event?.venue||'Venue To Be Announced',24,132,332,10.5,'#D1D5DB',false,'left',18)
    doc.rect(0,162,380,4).fill(gold)

    // Date & Time strip
    doc.roundedRect(22,176,336,52,8).fill('#F8FAFC').stroke(lineCol)
    field(day.toUpperCase(),date,34,186,154)
    doc.moveTo(194,184).lineTo(194,220).lineWidth(0.8).stroke(lineCol)
    field('TIME (PKT)',time+end,206,186,142)

    // Attendee & Pass details grid
    field('TICKET HOLDER',t.buyer_name||'Guest',24,244,200)
    field(event?.has_assigned_seating||category?.has_assigned_seating?'SEAT NUMBER':'PASS NUMBER',t.seat_number,236,244,120,goldDark)
    doc.moveTo(24,286).lineTo(356,286).lineWidth(0.7).stroke(lineCol)

    field(options.isPr?'TICKET TYPE (PR)':'TICKET TYPE',category?.name||'General',24,298,200)
    field('BOOKING REFERENCE',options.orderReference||String(t.purchase_id||'').slice(-8).toUpperCase(),236,298,120)
    doc.moveTo(24,340).lineTo(356,340).lineWidth(0.7).stroke(lineCol)

    const priceText = options.isPr ? 'PKR 0 (COMPLIMENTARY)' : (category?.price != null ? `PKR ${Number(category.price).toLocaleString('en-PK')}` : 'CONFIRMED')
    field(category?.people_per_package>1 && !options.isPr?'PACKAGE PRICE ('+category.people_per_package+' PEOPLE)':'TICKET PRICE',priceText,24,352,200)
    doc.roundedRect(244,354,112,24,12).fill('#ECFDF5').stroke('#A7F3D0')
    line('CONFIRMED',244,361,112,9.5,'#047857',true,'center')

    // Perforated tear-off divider with side notches
    doc.save().dash(5,{space:4}).moveTo(16,400).lineTo(364,400).stroke('#9CA3AF').restore()
    doc.circle(0,400,11).fill('#E5E7EB')
    doc.circle(380,400,11).fill('#E5E7EB')

    if(t.dynamic_qr){
      doc.roundedRect(24,424,332,206,12).fill('#F8FAFC').stroke(lineCol)
      line('LIVE QR REQUIRED',42,448,296,10.5,goldDark,true,'center')
      line('Open My Tickets at entry',42,474,296,19,ink,true,'center')
      line('Use your booking email and internet access to display your rotating entry QR. This receipt cannot be scanned.',50,512,280,12,muted,false,'center',54)
      const portal=new URL('/my-tickets',process.env.CLIENT_URL||'https://www.faisalabadtimes.co').href
      doc.roundedRect(89,576,202,34,7).fill(obsidian)
      line('Open My Tickets',89,587,202,12,gold,true,'center')
      doc.link(89,576,202,34,portal)
    }else{
      doc.roundedRect(78,414,224,204,10).fill('#FFFFFF').stroke('#D1D5DB')
      // Gold corner brackets around QR card
      doc.rect(78,414,18,3).fill(gold); doc.rect(78,414,3,18).fill(gold)
      doc.rect(284,414,18,3).fill(gold); doc.rect(299,414,3,18).fill(gold)
      doc.rect(78,615,18,3).fill(gold); doc.rect(78,600,3,18).fill(gold)
      doc.rect(284,615,18,3).fill(gold); doc.rect(299,600,3,18).fill(gold)
      const {modules}=QRCode.create(t.qr_code,{errorCorrectionLevel:'M'})
      const step=184/(modules.size+8)
      for(let y=0;y<modules.size;y++){
        for(let x=0;x<modules.size;x++){
          if(modules.get(y,x))doc.rect(98+(x+4)*step,422+(y+4)*step,step+.03,step+.03)
        }
      }
      doc.fill('#000000')
      line('SCAN FOR ENTRY',24,625,332,10.5,ink,true,'center')
    }
    line('Issued via Faisalabad Times  ·  Valid for one admission only  ·  Keep QR private',20,648,340,9,muted,false,'center')
  }
  doc.end()
  return result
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
