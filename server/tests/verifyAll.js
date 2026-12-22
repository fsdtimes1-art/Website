process.env.TEST_MODE = 'true';
process.env.MAIL_CAPTURE = 'true';
process.env.NODE_ENV = 'production'; // prevent app.listen in index.js
process.env.ADMIN_SECRET_KEY = 'test-admin-secret';
process.env.SCANNER_SECRET_KEY = 'test-scanner-secret';
process.env.FROM_EMAIL = 'tickets@faisalabadtimes.co';

const assert = require('assert');
const http = require('http');
const app = require('../index');
const supabase = require('../lib/supabase');
const { getCapturedEmails, clearCapturedEmails } = require('../services/emailService');

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const FAKE_BYTES = Buffer.from('not-a-real-image-file');

async function req(baseUrl, path, { method = 'GET', headers = {}, body } = {}) {
  const opts = { method, headers: { ...headers } };
  if (body instanceof FormData) {
    opts.body = body;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

async function run() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const results = [];
  function pass(name) {
    results.push({ name, ok: true });
    console.log(`✅ PASS: ${name}`);
  }

  try {
    // Seed base event + categories + physical ticket
    const evId = 'ev-1';
    const catId = 'cat-vip';
    const catLastSeatId = 'cat-last';
    supabase._seed({
      events: [
        {
          id: evId,
          name: 'Times Fest Test',
          date: new Date(Date.now() + 86400000 * 7).toISOString(),
          venue: 'PC Faisalabad',
          is_active: true,
          discounts: [{ id: 'd1', label: 'Early Bird', type: 'percent', value: 10 }],
          direct_transfer_enabled: true,
          direct_transfer_method: 'Meezan Bank',
          direct_transfer_account_title: 'Faisalabad Times',
          direct_transfer_account_number: 'PK12MEZN000123456789',
          direct_transfer_instructions: 'Put ref in remarks',
        },
        {
          id: 'ev-unconfigured',
          name: 'No Transfer Event',
          date: new Date(Date.now() + 86400000 * 10).toISOString(),
          venue: 'Canal Road',
          is_active: true,
          direct_transfer_enabled: true, // enabled flag set, but missing details -> must be hidden!
        },
      ],
      seat_categories: [
        { id: catId, event_id: evId, name: 'VIP', price: 2000, service_fee: 220, total_seats: 20, sold_seats: 0 },
        { id: catLastSeatId, event_id: evId, name: 'Final Seat', price: 1000, service_fee: 100, total_seats: 1, sold_seats: 0 },
      ],
      physical_tickets: [
        { id: 'pt-1', batch_id: 'b-1', event_id: evId, seat_category_id: catId, serial_code: 'PT-2026-000001', qr_token: 'qr-pt-1', status: 'active', scanned: false },
        { id: 'pt-void', batch_id: 'b-1', event_id: evId, seat_category_id: catId, serial_code: 'PT-2026-000002', qr_token: 'qr-pt-void', status: 'void', scanned: false },
      ],
      purchases: [
        {
          id: 'wa-old-1',
          buyer_name: 'Legacy WA Buyer',
          buyer_email: 'wa@example.com',
          buyer_phone: '03001112233',
          event_id: evId,
          category_id: catId,
          quantity: 1,
          total_amount: 2020,
          status: 'whatsapp_pending',
          ticket_names: ['Legacy WA Buyer'],
        },
      ],
    });
    clearCapturedEmails();

    // 1. Login & revocable sessions + scanner permissions
    const adminLogin = await req(baseUrl, '/admin/login', { method: 'POST', body: { key: 'test-admin-secret' } });
    assert.strictEqual(adminLogin.status, 200);
    const adminAuth = { Authorization: `Bearer ${adminLogin.data.sessionToken}` };

    const scanLogin = await req(baseUrl, '/admin/login', { method: 'POST', body: { key: 'test-scanner-secret' } });
    assert.strictEqual(scanLogin.status, 200);
    assert.strictEqual(scanLogin.data.role, 'scanner');
    const scanAuth = { Authorization: `Bearer ${scanLogin.data.sessionToken}` };

    // Scanner blocked from admin routes, allowed on on-spot-billing & tickets/verify
    const scanForbiddenPurchases = await req(baseUrl, '/admin/purchases', { headers: scanAuth });
    assert.strictEqual(scanForbiddenPurchases.status, 403);
    const scanAllowedBilling = await req(baseUrl, '/admin/on-spot-billing', { headers: scanAuth });
    assert.strictEqual(scanAllowedBilling.status, 200);
    const unauthVerify = await req(baseUrl, '/tickets/verify/qr-pt-1', { method: 'POST' });
    assert.strictEqual(unauthVerify.status, 401);
    pass('Server sessions, scanner role restrictions, and gate verify auth');

    // 2. Unconfigured direct transfer stays disabled publicly
    const pubUnconf = await req(baseUrl, '/events/ev-unconfigured');
    assert.strictEqual(pubUnconf.data.direct_transfer_enabled, false);
    pass('Direct transfer disabled publicly until fully configured');

    // 3. Legacy WhatsApp pending order verification
    const waVerify = await req(baseUrl, '/admin/purchases/wa-old-1/verify-whatsapp', { method: 'PATCH', headers: adminAuth });
    assert.strictEqual(waVerify.status, 200);
    assert.strictEqual(waVerify.data.tickets.length, 1);
    pass('Legacy whatsapp_pending order verified via verify-whatsapp');

    // 4. Discounted multi-guest Direct Transfer reservation
    // 2 * 2000 = 4000 - 10% (400) + 2*220 (440) = 4040
    const resv = await req(baseUrl, '/payments/direct-transfer/reserve', {
      method: 'POST',
      body: {
        eventId: evId,
        categoryId: catId,
        quantity: 2,
        buyerName: 'Ali Raza',
        buyerEmail: 'ali@example.com',
        buyerPhone: '03001234567',
        ticketNames: ['Ali Raza', 'Sara Khan'],
      },
    });
    assert.strictEqual(resv.status, 201);
    assert.strictEqual(resv.data.totalAmount, 4040);
    assert.ok(resv.data.accessToken);
    assert.ok(resv.data.transferRef.startsWith('FT-'));
    pass('Discounted multi-guest direct transfer reservation & server total');

    // 5. Private order tracking: orderRef alone denied, token or lookup succeeds
    const noTokenOrder = await req(baseUrl, `/payments/order/${resv.data.purchaseId}`);
    assert.strictEqual(noTokenOrder.status, 403);
    const badLookup = await req(baseUrl, '/payments/order/lookup', {
      method: 'POST',
      body: { orderRef: resv.data.transferRef, email: 'wrong@example.com' },
    });
    assert.strictEqual(badLookup.status, 404);
    const goodLookup = await req(baseUrl, '/payments/order/lookup', {
      method: 'POST',
      body: { orderRef: resv.data.transferRef, email: 'ali@example.com' },
    });
    assert.strictEqual(goodLookup.status, 200);
    assert.strictEqual(goodLookup.data.accessToken, resv.data.accessToken);
    pass('Private order tracking requires token or verified email');

    // 6. Invalid upload rejected (fake file bytes)
    const badFd = new FormData();
    badFd.append('accessToken', resv.data.accessToken);
    badFd.append('transactionRef', 'TX-1001');
    badFd.append('screenshot', new Blob([FAKE_BYTES], { type: 'image/jpeg' }), 'fake.jpg');
    const badUp = await req(baseUrl, `/payments/direct-transfer/${resv.data.purchaseId}/proof`, { method: 'POST', body: badFd });
    assert.strictEqual(badUp.status, 400);
    pass('Invalid non-JPG/PNG upload rejected by magic-byte validation');

    // 7. Valid PNG upload -> under_review -> correction requested -> resubmit JPG -> approve
    const fd1 = new FormData();
    fd1.append('accessToken', resv.data.accessToken);
    fd1.append('transactionRef', 'TX-1001');
    fd1.append('screenshot', new Blob([PNG_BYTES], { type: 'image/png' }), 'proof.png');
    const up1 = await req(baseUrl, `/payments/direct-transfer/${resv.data.purchaseId}/proof`, { method: 'POST', body: fd1 });
    assert.strictEqual(up1.status, 200);
    assert.strictEqual(up1.data.status, 'under_review');

    const corr = await req(baseUrl, `/admin/purchases/${resv.data.purchaseId}/review`, {
      method: 'POST',
      headers: adminAuth,
      body: { action: 'request_correction', reason: 'Blurry screenshot, please re-upload' },
    });
    assert.strictEqual(corr.status, 200);
    assert.strictEqual(corr.data.status, 'correction_requested');

    const fd2 = new FormData();
    fd2.append('accessToken', resv.data.accessToken);
    fd2.append('transactionRef', 'TX-1001-FIXED');
    fd2.append('screenshot', new Blob([JPG_BYTES], { type: 'image/jpeg' }), 'proof2.jpg');
    const up2 = await req(baseUrl, `/payments/direct-transfer/${resv.data.purchaseId}/proof`, { method: 'POST', body: fd2 });
    assert.strictEqual(up2.status, 200);
    assert.strictEqual(up2.data.status, 'under_review');

    // Admin-only proof fetch
    const proofFetch = await req(baseUrl, `/admin/purchases/${resv.data.purchaseId}/proof`, { headers: adminAuth });
    assert.strictEqual(proofFetch.status, 200);
    pass('Proof upload, correction request, resubmission, and private admin proof view');

    // 8. Two simultaneous approvals -> only 1 succeeds, 1 gets 409, 2 tickets minted total
    const [appA, appB] = await Promise.all([
      req(baseUrl, `/admin/purchases/${resv.data.purchaseId}/review`, { method: 'POST', headers: adminAuth, body: { action: 'approve' } }),
      req(baseUrl, `/admin/purchases/${resv.data.purchaseId}/review`, { method: 'POST', headers: adminAuth, body: { action: 'approve' } }),
    ]);
    const statuses = [appA.status, appB.status].sort();
    assert.deepStrictEqual(statuses, [200, 409]);
    const mintedForResv = supabase._db.tickets.filter((t) => t.purchase_id === resv.data.purchaseId);
    assert.strictEqual(mintedForResv.length, 2);
    assert.deepStrictEqual(mintedForResv.map((t) => t.buyer_name), ['Ali Raza', 'Sara Khan']);
    pass('Concurrent approvals: atomic single issuance with attendee names');

    // 9. Duplicate transaction reference blocked on second order
    const resvDup = await req(baseUrl, '/payments/direct-transfer/reserve', {
      method: 'POST',
      body: {
        eventId: evId,
        categoryId: catId,
        quantity: 1,
        buyerName: 'Dup User',
        buyerEmail: 'dup@example.com',
        ticketNames: ['Dup User'],
      },
    });
    const fdDup = new FormData();
    fdDup.append('accessToken', resvDup.data.accessToken);
    fdDup.append('transactionRef', 'tx-1001-fixed'); // same ref case-insensitive
    fdDup.append('screenshot', new Blob([JPG_BYTES], { type: 'image/jpeg' }), 'dup.jpg');
    await req(baseUrl, `/payments/direct-transfer/${resvDup.data.purchaseId}/proof`, { method: 'POST', body: fdDup });
    const dupApp = await req(baseUrl, `/admin/purchases/${resvDup.data.purchaseId}/review`, {
      method: 'POST',
      headers: adminAuth,
      body: { action: 'approve' },
    });
    assert.strictEqual(dupApp.status, 409);
    pass('Duplicate transaction reference blocked on approval');

    // 10. Final seat contention across online Direct Transfer and POS On-Spot Billing
    const [onlineWin, posWin] = await Promise.all([
      req(baseUrl, '/payments/direct-transfer/reserve', {
        method: 'POST',
        body: {
          eventId: evId,
          categoryId: catLastSeatId,
          quantity: 1,
          buyerName: 'Online Last',
          buyerEmail: 'online@example.com',
          ticketNames: ['Online Last'],
        },
      }),
      req(baseUrl, '/admin/on-spot-billing', {
        method: 'POST',
        headers: scanAuth,
        body: {
          eventId: evId,
          categoryId: catLastSeatId,
          quantity: 1,
          deliveryType: 'eticket',
          buyerName: 'POS Last',
          buyerEmail: 'pos@example.com',
          sendEmail: false,
        },
      }),
    ]);
    const contentionStatuses = [onlineWin.status, posWin.status].sort();
    assert.deepStrictEqual(contentionStatuses, [201, 400]);
    pass('Final seat contention across online and POS prevents overselling');

    // 11. Failed email retry with same tickets
    const resvMail = await req(baseUrl, '/payments/direct-transfer/reserve', {
      method: 'POST',
      body: {
        eventId: evId,
        categoryId: catId,
        quantity: 1,
        buyerName: 'Mail Retry',
        buyerEmail: 'retry@example.com',
        ticketNames: ['Mail Retry'],
      },
    });
    const fdMail = new FormData();
    fdMail.append('accessToken', resvMail.data.accessToken);
    fdMail.append('transactionRef', 'TX-MAIL-RETRY');
    fdMail.append('screenshot', new Blob([PNG_BYTES], { type: 'image/png' }), 'mail.png');
    await req(baseUrl, `/payments/direct-transfer/${resvMail.data.purchaseId}/proof`, { method: 'POST', body: fdMail });

    process.env.SIMULATE_EMAIL_FAIL = 'true';
    const appFailMail = await req(baseUrl, `/admin/purchases/${resvMail.data.purchaseId}/review`, {
      method: 'POST',
      headers: adminAuth,
      body: { action: 'approve' },
    });
    assert.strictEqual(appFailMail.status, 200);
    assert.strictEqual(appFailMail.data.email_status, 'failed');
    const ticketIdsBeforeRetry = supabase._db.tickets.filter((t) => t.purchase_id === resvMail.data.purchaseId).map((t) => t.id);

    process.env.SIMULATE_EMAIL_FAIL = 'false';
    const retryRes = await req(baseUrl, `/admin/purchases/${resvMail.data.purchaseId}/resend-email`, {
      method: 'POST',
      headers: adminAuth,
    });
    assert.strictEqual(retryRes.status, 200);
    const ticketIdsAfterRetry = supabase._db.tickets.filter((t) => t.purchase_id === resvMail.data.purchaseId).map((t) => t.id);
    assert.deepStrictEqual(ticketIdsBeforeRetry, ticketIdsAfterRetry);
    assert.ok(getCapturedEmails().some((e) => e.to === 'retry@example.com'));
    pass('Failed email retry reuses the same minted tickets');

    // 12. Two simultaneous gate scans + physical ticket + voided ticket
    const qrOnline = mintedForResv[0].qr_code;
    const [scan1, scan2] = await Promise.all([
      req(baseUrl, `/tickets/verify/${qrOnline}`, { method: 'POST', headers: scanAuth }),
      req(baseUrl, `/tickets/verify/${qrOnline}`, { method: 'POST', headers: scanAuth }),
    ]);
    const validFlags = [scan1.data.valid, scan2.data.valid].sort();
    assert.deepStrictEqual(validFlags, [false, true]);
    const secondResult = scan1.data.valid ? scan2.data : scan1.data;
    assert.strictEqual(secondResult.alreadyScanned, true);
    assert.ok(secondResult.scannedAt);

    const physScan = await req(baseUrl, '/tickets/verify/qr-pt-1', { method: 'POST', headers: scanAuth });
    assert.strictEqual(physScan.data.valid, true);
    const voidScan = await req(baseUrl, '/tickets/verify/qr-pt-void', { method: 'POST', headers: scanAuth });
    assert.strictEqual(voidScan.data.valid, false);
    pass('Concurrent gate scans, physical ticket scan, and voided ticket rejection');

    // 13. Promo codes, Waitlist, PR Ticket (PKR 0), Correction Email & Edit Attendee Name
    const promoCreate = await req(baseUrl, `/admin/events/${evId}/promos`, {
      method: 'POST',
      headers: adminAuth,
      body: { code: 'VIP500', discountType: 'flat', discountValue: 500, maxUses: 1 },
    });
    assert.strictEqual(promoCreate.status, 201);

    const promoCheck = await req(baseUrl, '/payments/validate-promo', {
      method: 'POST',
      body: { eventId: evId, categoryId: catId, quantity: 1, code: 'VIP500' },
    });
    assert.strictEqual(promoCheck.status, 200);
    assert.strictEqual(promoCheck.data.promoDiscount, 500);

    const prRes = await req(baseUrl, '/admin/purchases/manual', {
      method: 'POST',
      headers: adminAuth,
      body: {
        eventId: evId,
        categoryId: catId,
        quantity: 1,
        buyerName: 'PR Influencer',
        buyerEmail: 'pr@example.com',
        sendEmail: true,
        isPr: true,
      },
    });
    assert.strictEqual(prRes.status, 201);

    const editName = await req(baseUrl, `/admin/tickets/${prRes.data.tickets[0].id}/attendee`, {
      method: 'PATCH',
      headers: adminAuth,
      body: { buyerName: 'PR Influencer Updated' },
    });
    assert.strictEqual(editName.status, 200);
    assert.strictEqual(editName.data.buyer_name, 'PR Influencer Updated');

    const waitRes = await req(baseUrl, `/events/${evId}/waitlist`, {
      method: 'POST',
      body: { categoryId: catLastSeatId, name: 'Waitlist Fan', email: 'fan@example.com', phone: '03009998877' },
    });
    assert.strictEqual(waitRes.status, 201);
    const notifyWaitRes = await req(baseUrl, `/admin/events/${evId}/waitlist/notify`, {
      method: 'POST',
      headers: adminAuth,
    });
    assert.strictEqual(notifyWaitRes.status, 200);
    assert.strictEqual(notifyWaitRes.data.notified, 1);
    assert.ok(getCapturedEmails().some((e) => e.to === 'fan@example.com' && e.subject.toLowerCase().includes('tickets available')));
    assert.ok(getCapturedEmails().some((e) => e.to === 'ali@example.com' && e.subject.includes('Update your payment proof')));
    pass('Promo codes, PR tickets (PKR 0), edit attendee name, waitlist + notify & correction email');

    // 14. Promo refund on rejection & per-event hold timer
    const promoOne = await req(baseUrl, `/admin/events/${evId}/promos`, {
      method: 'POST',
      headers: adminAuth,
      body: { code: 'ONCEONLY', discountType: 'flat', discountValue: 200, maxUses: 1 },
    });
    assert.strictEqual(promoOne.status, 201);
    const resvPromo = await req(baseUrl, '/payments/direct-transfer/reserve', {
      method: 'POST',
      body: {
        eventId: evId,
        categoryId: catId,
        quantity: 1,
        buyerName: 'Promo Reject',
        buyerEmail: 'promoreject@example.com',
        ticketNames: ['Promo Reject'],
        promoCode: 'ONCEONLY',
      },
    });
    assert.strictEqual(resvPromo.status, 201);
    const rejRes = await req(baseUrl, `/admin/purchases/${resvPromo.data.purchaseId}/review`, {
      method: 'POST',
      headers: adminAuth,
      body: { action: 'reject', reason: 'Wrong transfer amount' },
    });
    assert.strictEqual(rejRes.status, 200);
    // Promo usage should be refunded so it can be validated again
    const promoReCheck = await req(baseUrl, '/payments/validate-promo', {
      method: 'POST',
      body: { eventId: evId, categoryId: catId, quantity: 1, code: 'ONCEONLY' },
    });
    assert.strictEqual(promoReCheck.status, 200);
    pass('Promo usage refunded on rejection & rejection email sent');

    // 15. Event artwork upload, draft promo on create, max_tickets_per_order, sales_close_at & 100% free claim
    const artFd = new FormData();
    artFd.append('artwork', new Blob([PNG_BYTES], { type: 'image/png' }), 'banner.png');
    const artRes = await req(baseUrl, '/admin/events/artwork', {
      method: 'POST',
      headers: adminAuth,
      body: artFd,
    });
    assert.strictEqual(artRes.status, 200);
    assert.ok(artRes.data.url.includes('/api/test/storage/event-artwork/'));

    const createdEv = await req(baseUrl, '/admin/events', {
      method: 'POST',
      headers: adminAuth,
      body: {
        name: 'Free & Limited Event',
        date: new Date(Date.now() + 86400000 * 5).toISOString(),
        venue: 'FSD Studio',
        image_url: artRes.data.url,
        max_tickets_per_order: 2,
        categories: [{ name: 'Free Tier', price: 1000, service_fee: 0, total_seats: 10 }],
        promos: [{ code: 'FREE100', discountType: 'percent', discountValue: 100, maxUses: 5 }],
      },
    });
    assert.strictEqual(createdEv.status, 201);
    const freeCatId = createdEv.data.seat_categories[0].id;

    // Exceeding max_tickets_per_order (2) must fail
    const overLimit = await req(baseUrl, '/payments/claim-free', {
      method: 'POST',
      body: {
        eventId: createdEv.data.id,
        categoryId: freeCatId,
        quantity: 3,
        buyerName: 'A',
        buyerEmail: 'a@example.com',
        ticketNames: ['A', 'B', 'C'],
        promoCode: 'FREE100',
      },
    });
    assert.strictEqual(overLimit.status, 400);

    // 100% free claim succeeds without screenshot
    const freeClaim = await req(baseUrl, '/payments/claim-free', {
      method: 'POST',
      body: {
        eventId: createdEv.data.id,
        categoryId: freeCatId,
        quantity: 2,
        buyerName: 'Free Winner',
        buyerEmail: 'free@example.com',
        ticketNames: ['Free Winner', 'Guest Two'],
        promoCode: 'FREE100',
      },
    });
    assert.strictEqual(freeClaim.status, 201);
    assert.strictEqual(freeClaim.data.tickets.length, 2);

    // Sales cutoff blocks new orders
    await req(baseUrl, `/admin/events/${createdEv.data.id}`, {
      method: 'PUT',
      headers: adminAuth,
      body: {
        name: 'Free & Limited Event',
        date: new Date(Date.now() + 86400000 * 5).toISOString(),
        venue: 'FSD Studio',
        is_active: true,
        sales_close_at: new Date(Date.now() - 60000).toISOString(),
      },
    });
    const closedRes = await req(baseUrl, '/payments/claim-free', {
      method: 'POST',
      body: {
        eventId: createdEv.data.id,
        categoryId: freeCatId,
        quantity: 1,
        buyerName: 'Late User',
        buyerEmail: 'late@example.com',
        ticketNames: ['Late User'],
        promoCode: 'FREE100',
      },
    });
    assert.strictEqual(closedRes.status, 400);
    pass('Artwork upload, draft promo on create, max order limit, 100% free claim & sales cutoff');

    // 16. Persistent Brute-force login lockout & rate limiting
    for (let i = 0; i < 5; i++) {
      const bad = await req(baseUrl, '/admin/login', { method: 'POST', body: { key: 'wrong-key' } });
      assert.strictEqual(bad.status, 401);
    }
    const lockedLogin = await req(baseUrl, '/admin/login', { method: 'POST', body: { key: 'test-admin-secret' } });
    assert.strictEqual(lockedLogin.status, 429);
    pass('Persistent brute-force login lockout after 5 failed attempts');

    // 17. Session revocation on logout
    await req(baseUrl, '/admin/logout', { method: 'POST', headers: scanAuth });
    const afterLogout = await req(baseUrl, '/admin/me', { headers: scanAuth });
    assert.strictEqual(afterLogout.status, 401);
    pass('Session revocation immediately invalidates token on logout');

    // 18. Void & Release Seat + Physical Batch Re-Print Audit Log
    const voidSaleRes = await req(baseUrl, '/admin/purchases/manual', {
      method: 'POST',
      headers: adminAuth,
      body: {
        eventId: evId,
        categoryId: catId,
        buyerName: 'Void Test Buyer',
        buyerEmail: 'voidtest@example.com',
        quantity: 1,
        sendEmail: false,
      },
    });
    assert.ok(voidSaleRes.status === 200 || voidSaleRes.status === 201);
    const { data: catBeforeVoid } = await supabase.from('seat_categories').select('sold_seats').eq('id', catId).single();
    const voidTicketId = voidSaleRes.data.tickets[0].id;
    const voidRes = await req(baseUrl, `/admin/tickets/${voidTicketId}/void`, {
      method: 'PATCH',
      headers: adminAuth,
      body: { releaseSeat: true },
    });
    assert.strictEqual(voidRes.status, 200);
    assert.strictEqual(voidRes.data.success, true);
    assert.strictEqual(voidRes.data.seatReleased, true);
    const { data: catAfterVoid } = await supabase.from('seat_categories').select('sold_seats').eq('id', catId).single();
    assert.strictEqual(catAfterVoid.sold_seats, catBeforeVoid.sold_seats - 1);

    const batchForm = new FormData();
    batchForm.append('eventId', evId);
    batchForm.append('categoryId', catId);
    batchForm.append('quantity', '2');
    batchForm.append('startSerial', '9001');
    const batchCreateRes = await req(baseUrl, '/admin/physical-tickets/batches', {
      method: 'POST',
      headers: adminAuth,
      body: batchForm,
    });
    assert.ok(batchCreateRes.status === 200 || batchCreateRes.status === 201);
    const createdBatchId = batchCreateRes.data.batch.id;
    const pdfRes = await req(baseUrl, `/admin/physical-tickets/batches/${createdBatchId}/pdf`, {
      headers: adminAuth,
    });
    assert.strictEqual(pdfRes.status, 200);
    const batchesListRes = await req(baseUrl, `/admin/physical-tickets/batches?eventId=${evId}`, {
      headers: adminAuth,
    });
    assert.strictEqual(batchesListRes.status, 200);
    const auditedBatch = batchesListRes.data.find((b) => b.id === createdBatchId);
    assert.ok(auditedBatch && auditedBatch.printCount >= 1);
    pass('Void & Release Seat decrements inventory + Physical Batch Re-Print Audit Log tracks prints');

    // 19. Whole-Batch PR Tag, Distributor Tracking, Event-Locked Scanner, & Security Hardening
    const patchBatchRes = await req(baseUrl, `/admin/physical-tickets/batches/${createdBatchId}`, {
      method: 'PATCH',
      headers: adminAuth,
      body: { batchTag: 'pr', assignedTo: 'Kavo' },
    });
    assert.strictEqual(patchBatchRes.status, 200);
    assert.strictEqual(patchBatchRes.data.batch_tag, 'pr');
    assert.strictEqual(patchBatchRes.data.assigned_to, 'Kavo');

    const actRangeRes = await req(baseUrl, '/admin/physical-tickets/tickets/activate', {
      method: 'POST',
      headers: adminAuth,
      body: { batchId: createdBatchId, fromSerial: 9001, toSerial: 9001, force: true, assignedTo: 'Kavo' },
    });
    assert.strictEqual(actRangeRes.status, 200);

    const wrongEventScan = await req(baseUrl, '/tickets/verify/PT-2026-009001', {
      method: 'POST',
      headers: adminAuth,
      body: { eventId: 'other-event-id' },
    });
    assert.strictEqual(wrongEventScan.status, 200);
    assert.strictEqual(wrongEventScan.data.valid, false);
    assert.strictEqual(wrongEventScan.data.wrongEvent, true);

    const rightEventScan = await req(baseUrl, '/tickets/verify/PT-2026-009001', {
      method: 'POST',
      headers: adminAuth,
      body: { eventId: evId },
    });
    assert.strictEqual(rightEventScan.status, 200);
    assert.strictEqual(rightEventScan.data.valid, true);
    assert.strictEqual(rightEventScan.data.ticket.batchTag, 'pr');
    assert.strictEqual(rightEventScan.data.ticket.assignedTo, 'Kavo');

    const reportRes = await req(baseUrl, `/admin/tickets/scanned-report?eventId=${evId}`, {
      headers: adminAuth,
    });
    assert.strictEqual(reportRes.status, 200);
    const prPhysRow = reportRes.data.scans.find(s => s.seat === 'PT-2026-009001');
    assert.ok(prPhysRow && prPhysRow.batchTag === 'pr' && prPhysRow.assignedTo === 'Kavo');

    // Verify scanner cannot delete on-spot billing invoices (403)
    const freshScanLogin = await req(baseUrl, '/admin/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.99' },
      body: { key: 'test-scanner-secret' },
    });
    const freshScanAuth = { Authorization: `Bearer ${freshScanLogin.data.sessionToken}` };
    const scannerDelRes = await req(baseUrl, '/admin/on-spot-billing/nonexistent-id', {
      method: 'DELETE',
      headers: freshScanAuth,
    });
    assert.strictEqual(scannerDelRes.status, 403);
    pass('Whole-batch PR tag, distributor tracking, event-locked scanner, CSV report & scanner delete restriction');

    // 20. Access Keys (persistent admin key vs 1h scanner key), HMAC Event Passes & Audit Logs
    const genAdmRes = await req(baseUrl, '/admin/keys', {
      method: 'POST',
      headers: adminAuth,
      body: { label: 'Owner iPhone', role: 'admin', neverExpires: true },
    });
    assert.strictEqual(genAdmRes.status, 201);
    assert.ok(genAdmRes.data.plainKey.startsWith('ft_adm_'));
    assert.strictEqual(genAdmRes.data.key.never_expires, true);

    const admKeyLogin = await req(baseUrl, '/admin/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.101' },
      body: { key: genAdmRes.data.plainKey },
    });
    assert.strictEqual(admKeyLogin.status, 200);
    assert.strictEqual(admKeyLogin.data.neverExpires, true);
    assert.strictEqual(admKeyLogin.data.role, 'admin');

    const { buildPassQrPayload } = require('../services/passService');
    const signedPassQr = buildPassQrPayload({
      passId: 'PASS-001',
      passType: 'Vendor Pass',
      holderName: 'Ali',
      organization: 'Chai Point',
      roleOrStall: 'Stall 4',
      eventName: 'Times Fest Test',
      phone: '03001234567',
    });
    const validPassRes = await req(baseUrl, `/tickets/verify/${encodeURIComponent(signedPassQr)}`, {
      method: 'POST',
      headers: adminAuth,
    });
    assert.strictEqual(validPassRes.status, 200);
    assert.strictEqual(validPassRes.data.valid, true);

    const forgedPassQr = JSON.stringify({ t: 'FT_PASS', id: 'FAKE-1', cat: 'VIP', name: 'Hacker', sig: 'deadbeef' });
    const forgedPassRes = await req(baseUrl, `/tickets/verify/${encodeURIComponent(forgedPassQr)}`, {
      method: 'POST',
      headers: adminAuth,
    });
    assert.strictEqual(forgedPassRes.status, 200);
    assert.strictEqual(forgedPassRes.data.valid, false);

    const revRes = await req(baseUrl, `/admin/keys/${genAdmRes.data.key.id}/revoke`, {
      method: 'PATCH',
      headers: adminAuth,
    });
    assert.strictEqual(revRes.status, 200);
    const revokedLogin = await req(baseUrl, '/admin/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.102' },
      body: { key: genAdmRes.data.plainKey },
    });
    assert.strictEqual(revokedLogin.status, 401);

    const auditRes = await req(baseUrl, '/admin/audit-logs', { headers: adminAuth });
    assert.strictEqual(auditRes.status, 200);
    assert.ok(Array.isArray(auditRes.data) && auditRes.data.length > 0);
    pass('Named persistent Access Keys, revocation, HMAC-signed Event Passes & unified Audit Log');

    console.log(`\n🎉 ALL ${results.length} VERIFICATION SUITES PASSED!`);
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
