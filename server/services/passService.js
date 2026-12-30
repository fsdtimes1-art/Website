const crypto      = require('crypto');
const PDFDocument = require('pdfkit');
const QRCode      = require('qrcode');
const JSZip       = require('jszip');

let warnedPassSecretFallback = false;

function getPassSecret() {
  if (process.env.PASS_HMAC_SECRET) return process.env.PASS_HMAC_SECRET;
  const fallback = process.env.ADMIN_SECRET_KEY;
  if (!fallback && process.env.NODE_ENV === 'production') {
    throw new Error('PASS_HMAC_SECRET or ADMIN_SECRET_KEY must be configured in production');
  }
  if (fallback && process.env.NODE_ENV === 'production' && !warnedPassSecretFallback) {
    warnedPassSecretFallback = true;
    console.warn('⚠️ PASS_HMAC_SECRET is not set; falling back to ADMIN_SECRET_KEY. Set an independent PASS_HMAC_SECRET.');
  }
  return fallback || 'ft-pass-dev-secret';
}

function signPassData(data, secretOverride = null) {
  const canonical = data.eid
    ? JSON.stringify(data.reentry ? [data.eid,data.id,data.cat,data.name,data.org,data.role,data.event,data.phone,true] : [data.eid,data.id,data.cat,data.name,data.org,data.role,data.event,data.phone])
    : `${data.id}|${data.cat}|${data.name}|${data.org}|${data.role}|${data.event}|${data.phone}${data.reentry ? '|reentry' : ''}`;
  return crypto.createHmac('sha256', secretOverride || getPassSecret()).update(canonical).digest('hex').slice(0, 24);
}

function verifyPassSignature(parsed) {
  if (!parsed || parsed.t !== 'FT_PASS' || !parsed.sig) return false;
  const payload = {
    eid:     parsed.eid,
    id:      parsed.id    || '',
    cat:     parsed.cat   || 'Event Pass',
    name:    parsed.name  || '',
    org:     parsed.org   || '',
    role:    parsed.role  || '',
    event:   parsed.event || '',
    phone:   parsed.phone || '',
    reentry: Boolean(parsed.reentry) || undefined,
  };
  const secrets = [getPassSecret()];
  if (process.env.PASS_HMAC_SECRET_PREVIOUS) secrets.push(process.env.PASS_HMAC_SECRET_PREVIOUS);
  if (process.env.PASS_HMAC_SECRET && process.env.ADMIN_SECRET_KEY && process.env.PASS_HMAC_SECRET !== process.env.ADMIN_SECRET_KEY) {
    secrets.push(process.env.ADMIN_SECRET_KEY);
  }
  const a = Buffer.from(String(parsed.sig), 'utf8');
  return secrets.some((sec) => {
    const b = Buffer.from(signPassData(payload, sec), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

/**
 * Builds the signed JSON payload embedded inside an Event Pass QR code.
 * Compact keys keep the QR clean and scannable while holding full pass info + HMAC sig.
 */
function buildPassQrPayload(pass) {
  const data = {
    t:     'FT_PASS',
    eid:   pass.eventId || undefined,
    id:    pass.passId,
    cat:   pass.passType || 'Event Pass',
    name:  pass.holderName || '',
    org:   pass.organization || '',
    role:  pass.roleOrStall || '',
    event: pass.eventName || '',
    phone: pass.phone || '',
    ...(pass.reentryAllowed ? { reentry: true } : {}),
  };
  data.sig = signPassData(data);
  return JSON.stringify(data);
}

/**
 * Renders a PDF buffer for one or more Event Passes.
 *
 * @param {Array}       passes         - array of pass objects
 * @param {Buffer|null} templateBuffer - optional PNG/JPG pass background artwork
 * @param {Object}      layout         - { passW, passH, qrX, qrY, qrSize, showInfoOverlay, infoX, infoY, textColor }
 * @returns {Promise<Buffer>}
 */
async function generateEventPassPDF(passes, templateBuffer = null, layout = {}) {
  const {
    passW           = 90,
    passH           = 130,
    qrX             = 28,
    qrY             = 56,
    qrSize          = 36,
    showInfoOverlay = true,
    infoX           = 8,
    infoY           = 12,
    textColor       = '#ffffff',
  } = layout;

  const MM   = 2.8346;
  const pW   = Number(passW) * MM;
  const pH   = Number(passH) * MM;
  const qrPx = (Number(qrX) / 100) * pW;
  const qrPy = (Number(qrY) / 100) * pH;
  const qrPs = Number(qrSize) * MM;

  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size:    [pW, pH],
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });

      const chunks = [];
      doc.on('data',  (c) => chunks.push(c));
      doc.on('end',   ()  => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      for (let i = 0; i < passes.length; i++) {
        const pass = passes[i];
        if (i > 0) doc.addPage({ size: [pW, pH], margins: { top: 0, bottom: 0, left: 0, right: 0 } });

        // 1. Background / Template Artwork
        if (templateBuffer) {
          doc.image(templateBuffer, 0, 0, { width: pW, height: pH });
        } else {
          // Default sleek Faisalabad Times Event Pass design
          doc.rect(0, 0, pW, pH).fill('#0a0a0a');
          doc.rect(0, 0, pW, 6).fill('#f59e0b');
          doc.rect(0, pH - 6, pW, 6).fill('#f59e0b');

          // Top brand bar
          doc.rect(0, 6, pW, 38).fill('#111111');
          doc
            .fillColor('#f59e0b')
            .font('Helvetica-Bold')
            .fontSize(11)
            .text('FAISALABAD TIMES', 14, 17, { width: pW - 28, align: 'center' });
        }

        // 2. Pass Info Overlay (always drawn on default design, optional on custom template)
        if (!templateBuffer || showInfoOverlay) {
          const ix = templateBuffer ? (Number(infoX) / 100) * pW : 16;
          const iy = templateBuffer ? (Number(infoY) / 100) * pH : 56;
          const iw = Math.max(80, pW - ix * 2);

          // Pass Type badge
          const badgeText = (pass.passType || 'EVENT PASS').toUpperCase();
          doc.roundedRect(ix, iy, Math.min(iw, 160), 20, 4).fill('#f59e0b');
          doc
            .fillColor('#000000')
            .font('Helvetica-Bold')
            .fontSize(9)
            .text(badgeText, ix + 8, iy + 5.5, { width: Math.min(iw, 160) - 16, align: 'center' });

          let curY = iy + 28;

          if (pass.holderName) {
            doc
              .fillColor(textColor)
              .font('Helvetica-Bold')
              .fontSize(15)
              .text(pass.holderName, ix, curY, { width: iw });
            curY += 20;
          }

          if (pass.organization) {
            doc
              .fillColor('#f59e0b')
              .font('Helvetica-Bold')
              .fontSize(10.5)
              .text(pass.organization, ix, curY, { width: iw });
            curY += 15;
          }

          if (pass.roleOrStall) {
            doc
              .fillColor(templateBuffer ? textColor : '#d1d5db')
              .font('Helvetica')
              .fontSize(9)
              .text(pass.roleOrStall, ix, curY, { width: iw });
            curY += 13;
          }

          if (pass.eventName) {
            doc
              .fillColor(templateBuffer ? textColor : '#9ca3af')
              .font('Helvetica')
              .fontSize(8.5)
              .text(pass.eventName, ix, curY, { width: iw });
          }
        }

        // 3. QR Code with embedded pass info
        const qrPayload = buildPassQrPayload(pass);
        const qrDataUrl = await QRCode.toDataURL(qrPayload, {
          width:  240,
          margin: 1,
          color:  { dark: '#000000', light: '#ffffff' },
        });
        const qrBuffer = Buffer.from(qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');

        // Crisp white quiet-zone card behind QR
        doc.roundedRect(qrPx - 3, qrPy - 3, qrPs + 6, qrPs + 6, 4).fill('#ffffff');
        doc.image(qrBuffer, qrPx, qrPy, { width: qrPs, height: qrPs });

        // Pass Serial ID under QR
        doc
          .fillColor(templateBuffer ? textColor : '#9ca3af')
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .text(pass.passId, qrPx - 10, qrPy + qrPs + 6, { width: qrPs + 20, align: 'center' });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Generates a ZIP containing one separate PDF per Event Pass.
 */
async function generateEventPassZip(passes, templateBuffer = null, layout = {}) {
  const zip = new JSZip();
  const BATCH_SIZE = 20;

  for (let i = 0; i < passes.length; i += BATCH_SIZE) {
    const chunk = passes.slice(i, i + BATCH_SIZE);
    const buffers = await Promise.all(
      chunk.map((p) => generateEventPassPDF([p], templateBuffer, layout))
    );
    chunk.forEach((p, idx) => {
      const safeName = `${p.passId}_${p.holderName || 'pass'}`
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

module.exports = {
  buildPassQrPayload,
  verifyPassSignature,
  generateEventPassPDF,
  generateEventPassZip,
};
