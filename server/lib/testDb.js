// Disposable in-memory Supabase-compatible store for local testing ONLY (TEST_MODE=true).
// Never used in production.

const { v4: uuidv4 } = require('uuid');

const db = {
  events: [],
  seat_categories: [],
  purchases: [],
  tickets: [],
  physical_ticket_batches: [],
  physical_tickets: [],
  portfolio_items: [],
  admin_sessions: [],
  ft_activity: [],
  ft_order_notes: [],
  ft_event_checks: [],
  ft_collections: [],
  ft_portal: [],
  ft_proof_cleanup: [],
  admin_access_keys: [],
  promo_codes: [],
  event_waitlist: [],
  rate_limits: [],
  physical_batch_print_logs: [],
  ft_event_funnel: [],
  ft_pass_scans: [],
  ft_event_sources: [],
  ft_blocklist: [],
};

const storageBuckets = {
  'payment-proofs': new Map(),
  'event-artwork': new Map(),
};

function resetTestDb() {
  Object.keys(db).forEach((k) => { db[k] = []; });
  storageBuckets['payment-proofs'] = new Map();
  storageBuckets['event-artwork'] = new Map();
}

function seedTestDb(seed = {}) {
  resetTestDb();
  Object.entries(seed).forEach(([k, rows]) => {
    if (db[k] && Array.isArray(rows)) {
      db[k] = rows.map((r) => ({ ...r }));
    }
  });
}

function matchOrClause(row, expr) {
  // Supports simple Supabase .or('col.is.null,col.neq.val')
  const parts = expr.split(',');
  return parts.some((part) => {
    const [col, op, ...rest] = part.trim().split('.');
    const val = rest.join('.');
    if (op === 'is' && val === 'null') return row[col] == null;
    if (op === 'neq') return String(row[col] ?? '') !== val;
    if (op === 'eq') return String(row[col] ?? '') === val;
    return false;
  });
}

function enrichRow(table, row, selectStr) {
  const copy = { ...row };
  if (!selectStr) return copy;
  if (selectStr.includes('seat_categories')) {
    if (table === 'events') {
      copy.seat_categories = db.seat_categories.filter((c) => c.event_id === row.id).map((c) => ({ ...c }));
    } else if (row.seat_category_id || row.category_id) {
      const cat = db.seat_categories.find((c) => c.id === (row.seat_category_id || row.category_id));
      copy.seat_categories = cat ? { ...cat } : null;
    }
  }
  if (selectStr.includes('events')) {
    if (row.event_id) {
      const ev = db.events.find((e) => e.id === row.event_id);
      copy.events = ev ? { ...ev } : null;
    }
  }
  if (selectStr.includes('tickets') && table === 'purchases') {
    copy.tickets = db.tickets
      .filter((t) => t.purchase_id === row.id)
      .map((t) => {
        const tc = { ...t };
        if (selectStr.includes('seat_categories')) {
          const cat = db.seat_categories.find((c) => c.id === t.seat_category_id);
          tc.seat_categories = cat ? { ...cat } : null;
        }
        return tc;
      });
  }
  return copy;
}

class QueryBuilder {
  constructor(table) {
    this.table = table;
    this.op = 'select';
    this.selectStr = '*';
    this.selectOpts = {};
    this.filters = [];
    this.orders = [];
    this.limitVal = null;
    this.rangeVal = null;
    this.singleMode = null; // 'single' | 'maybeSingle'
    this.payload = null;
    this.returning = false;
  }

  select(cols = '*', opts = {}) {
    if (this.op === 'insert' || this.op === 'update' || this.op === 'upsert') {
      this.returning = true;
    } else {
      this.op = 'select';
    }
    this.selectStr = cols;
    this.selectOpts = opts;
    return this;
  }

  insert(rows) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  upsert(rows, opts = {}) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.upsertConflict = opts.onConflict || 'id';
    return this;
  }

  update(patch) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col, val) { this.filters.push((r) => r[col] === val); return this; }
  neq(col, val) { this.filters.push((r) => r[col] !== val); return this; }
  in(col, vals) { this.filters.push((r) => vals.includes(r[col])); return this; }
  gte(col, val) { this.filters.push((r) => r[col] >= val); return this; }
  lte(col, val) { this.filters.push((r) => r[col] <= val); return this; }
  lt(col, val) { this.filters.push((r) => r[col] < val); return this; }
  is(col, val) { this.filters.push((r) => val === null ? r[col] == null : r[col] === val); return this; }
  like(col, pat) {
    const regex = new RegExp('^' + pat.replace(/%/g, '.*') + '$');
    this.filters.push((r) => regex.test(String(r[col] || '')));
    return this;
  }
  or(expr) { this.filters.push((r) => matchOrClause(r, expr)); return this; }

  order(col, { ascending = true } = {}) {
    this.orders.push({ col, ascending });
    return this;
  }

  limit(n) { this.limitVal = n; return this; }
  range(from, to) { this.rangeVal = [from, to]; return this; }
  single() { this.singleMode = 'single'; return this; }
  maybeSingle() { this.singleMode = 'maybeSingle'; return this; }

  _exec() {
    const rows = db[this.table] || [];
    const match = (r) => this.filters.every((fn) => fn(r));

    if (this.op === 'upsert') {
      const col = this.upsertConflict || 'id';
      const out = this.payload.map((item) => {
        const idx = rows.findIndex((r) => r[col] === item[col]);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item };
          return enrichRow(this.table, rows[idx], this.selectStr);
        }
        const row = { id: item.id || uuidv4(), created_at: item.created_at || new Date().toISOString(), ...item };
        rows.push(row);
        return enrichRow(this.table, row, this.selectStr);
      });
      if (this.singleMode === 'single') return { data: out[0], error: null };
      return { data: out, error: null };
    }

    if (this.op === 'insert') {
      if(this.table==='ft_collections' && rows.some(r=>this.payload.some(p=>p.event_id===r.event_id && p.reference===r.reference)))return {error:{code:'23505'}};
      if(this.table==='rate_limits' && this.payload.some(p=>rows.some(r=>r.key===p.key)))
        return {error:{code:'23505'}};
      if(this.table==='purchases' && this.payload.some(row=>{
        const c=db.seat_categories.find(x=>x.id===row.category_id);
        return row.managed_checkout && row.status!=='whatsapp_pending' && c.sold_seats+row.quantity>c.total_seats;
      })) return {error:{code:'P0001',message:'Insufficient seats'}};
      const inserted = this.payload.map((item) => {
        const row = {
          id: item.id || uuidv4(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        };
        if (this.table==='tickets') {
          const purchase=db.purchases.find(p=>p.id===row.purchase_id)
          row.dynamic_qr=!!db.events.find(e=>e.id===row.event_id)?.dynamic_qr && !['manual','pr_comp','onspot_physical','onspot'].includes(purchase?.added_by)
          row.scanned ??= false;
          row.voided ??= false;
          row.ft_suspended ??= false;
        }
        if (this.table==='purchases' && row.managed_checkout) {
          const cat=db.seat_categories.find(c=>c.id===row.category_id);
          const promo=db.promo_codes.find(p=>p.id===row.claimed_promo_id);
          const offer=['manual','pr_comp'].includes(row.added_by)?{units:0}:require('../services/pricing').quote(cat,row.quantity,db.events.find(e=>e.id===row.event_id))
          if(offer.units!==(row.early_units||0))throw Error('Early bird changed')
          cat.early_used=(cat.early_used||0)+offer.units
          if (row.status!=='whatsapp_pending') {
            if (cat.sold_seats+row.quantity>cat.total_seats) throw Error('Insufficient seats');
            cat.sold_seats+=row.quantity;
          }
          if (promo) promo.used_count=(promo.used_count||0)+1;
        }
        if (this.table === 'purchases' && row.status === 'completed' && row.transaction_ref && String(row.transaction_ref).trim()) {
          const norm = String(row.transaction_ref).trim().toLowerCase();
          const dup = rows.find((r) => r.status === 'completed' && String(r.transaction_ref || '').trim().toLowerCase() === norm);
          if (dup) throw new Error('Duplicate transaction_ref on completed purchase');
        }
        rows.push(row);
        return enrichRow(this.table, row, this.selectStr);
      });
      if (this.singleMode === 'single') return { data: inserted[0], error: null };
      return { data: inserted, error: null };
    }

    if (this.op === 'update') {
      const updated = [];
      for (let i = 0; i < rows.length; i++) {
        if (match(rows[i])) {
          const next = { ...rows[i], ...this.payload };
          if(this.table==='purchases' && next.status==='completed' && next.proof_digest && rows.some(r=>r.id!==next.id && r.status==='completed' && r.proof_digest===next.proof_digest))return {error:{code:'23505',message:'duplicate receipt'}};
          if (this.table === 'purchases' && next.status === 'completed' && next.transaction_ref && String(next.transaction_ref).trim()) {
            const norm = String(next.transaction_ref).trim().toLowerCase();
            const dup = rows.find((r) => r.id !== next.id && r.status === 'completed' && String(r.transaction_ref || '').trim().toLowerCase() === norm);
            if (dup) throw new Error('duplicate key value violates unique constraint "idx_unique_completed_tx_ref"');
          }
          if (this.table==='purchases' && ['rejected','expired'].includes(next.status) && ['awaiting_transfer','correction_requested','under_review'].includes(rows[i].status)) {
            const cat=db.seat_categories.find(c=>c.id===next.category_id);
            if(cat){cat.sold_seats-=next.quantity;cat.early_used=(cat.early_used||0)-(next.early_units||0)}
            const promo=db.promo_codes.find(p=>p.id===next.claimed_promo_id);
            if (promo) promo.used_count--;
          }
          if(this.table==='purchases' && rows[i].status==='whatsapp_pending' && next.status==='completed')
            db.seat_categories.find(c=>c.id===next.category_id).sold_seats+=next.quantity;
          if (this.table==='tickets' && !rows[i].voided && next.voided && next.seat_released)
            db.seat_categories.find(c=>c.id===next.seat_category_id).sold_seats--;
          if(this.table==='purchases' && rows[i].status==='under_review' && next.status==='completed'){
            for(const t of db.tickets.filter(t=>t.purchase_id===next.id && t.ft_suspended))
              Object.assign(t,{ft_suspended:false,voided:false})
          }
          rows[i] = next;
          updated.push(enrichRow(this.table, next, this.selectStr));
        }
      }
      if (this.singleMode === 'single') {
        if (updated.length === 0) return { data: null, error: { message: 'Row not found' } };
        return { data: updated[0], error: null };
      }
      if (this.singleMode === 'maybeSingle') {
        return { data: updated[0] || null, error: null };
      }
      return { data: updated, error: null };
    }

    if (this.op === 'delete') {
      const remaining = [];
      const deleted = [];
      rows.forEach((r) => (match(r) ? deleted.push(r) : remaining.push(r)));
      db[this.table] = remaining;
      return { data: deleted, error: null };
    }

    // select
    let result = rows.filter(match).map((r) => enrichRow(this.table, r, this.selectStr));
    for (const o of this.orders) {
      result.sort((a, b) => {
        const av = a[o.col] ?? '';
        const bv = b[o.col] ?? '';
        if (av < bv) return o.ascending ? -1 : 1;
        if (av > bv) return o.ascending ? 1 : -1;
        return 0;
      });
    }
    const count = result.length;
    if (this.rangeVal) {
      result = result.slice(this.rangeVal[0], this.rangeVal[1] + 1);
    }
    if (this.limitVal != null) {
      result = result.slice(0, this.limitVal);
    }
    if (this.selectOpts?.head) {
      return { data: null, count, error: null };
    }
    if (this.singleMode === 'single') {
      if (result.length === 0) return { data: null, error: { message: 'Not found' } };
      return { data: result[0], count, error: null };
    }
    if (this.singleMode === 'maybeSingle') {
      return { data: result[0] || null, count, error: null };
    }
    return { data: result, count, error: null };
  }

  then(resolve, reject) {
    try {
      resolve(this._exec());
    } catch (err) {
      if (reject) reject(err);
      else resolve({ data: null, error: { message: err.message } });
    }
  }
}

const testSupabase = {
  from(table) {
    return new QueryBuilder(table);
  },
  async rpc(fnName, params = {}) {
    if(fnName==='ft_undo_approval'){
      const p=db.purchases.find(x=>x.id===params.p_id)
      const tickets=db.tickets.filter(t=>t.purchase_id===p?.id)
      const event=db.events.find(e=>e.id===p?.event_id)
      if(!p || !event || (event.venue_state||'cloud')!=='cloud' || !p.managed_checkout || p.status!=='completed' ||
        !['','direct_transfer','whatsapp'].includes(p.added_by||'') || !p.proof_storage_path || !p.proof_submitted_at ||
        !p.transaction_ref || !p.reviewed_at || p.reviewed_at!==params.p_reviewed || !(p.total_amount>0) ||
        !tickets.length || tickets.length!==p.quantity || tickets.some(t=>t.scanned||t.scanned_at||t.voided||t.seat_released||t.ft_suspended||(t.refund_status&&t.refund_status!=='none')))return {data:false}
      for(const t of tickets) Object.assign(t,{voided:true,ft_suspended:true,qr_code:uuidv4(),live_qr_hash:null,live_qr_expires_at:null,wallet_digest:null})
      const now=new Date().toISOString()
      Object.assign(p,{status:'under_review',reviewed_at:now,reviewed_by:params.p_actor,review_reason:null,email_status:'pending',email_error:null})
      db.ft_order_notes.push({id:uuidv4(),purchase_id:p.id,actor:params.p_actor,body:params.p_reason,kind:'undo',created_at:now})
      return {data:true}
    }
    if(fnName==='ft_delete_order') {
      const p=db.purchases.find(x=>x.id===params.p_id && x.status===params.p_status);
      const tickets=db.tickets.filter(t=>t.purchase_id===p?.id);
      if(!p || tickets.some(t=>t.scanned)) return {data:false};
      if(p.early_units&&!['rejected','expired'].includes(p.status))db.seat_categories.find(c=>c.id===p.category_id).early_used-=p.early_units
      if (p.added_by==='onspot_eticket' || ['awaiting_transfer','under_review','correction_requested'].includes(p.status))
        db.seat_categories.find(c=>c.id===p.category_id).sold_seats-=p.quantity-tickets.filter(t=>t.seat_released).length;
      db.tickets=db.tickets.filter(t=>t.purchase_id!==p.id);
      db.purchases=db.purchases.filter(x=>x!==p);
      return {data:true};
    }
    if(fnName==='ft_issue') {
      const existing=db.tickets.filter(t=>t.purchase_id===params.p_purchase);
      if(existing.length) return {data:existing,error:null};
      return this.from('tickets').insert(params.p_rows).select();
    }
    if(fnName==='ft_physical_stock') {
      const rows=db.physical_tickets.filter(t=>params.p_ids.includes(t.id));
      const activeDecrement=rows.filter(t=>t.status==='active').length;
      for(const t of rows) {
        const c=db.seat_categories.find(x=>x.id===t.seat_category_id);
        if(params.p_activate) {
          if(!params.p_force && c.sold_seats>=c.total_seats) return {error:{message:'Activation would exceed total seats'}};
          c.sold_seats++;
          c.total_seats=Math.max(c.total_seats,c.sold_seats);
          t.status='active'; t.assigned_to=params.p_seller||t.assigned_to;
        } else {
          if(t.status==='active') c.sold_seats--;
          t.status='void'; t.voided_by=params.p_actor; t.voided_at=new Date().toISOString();
        }
      }
      return {data:params.p_activate?{activated:rows.length}:{voided:rows.length,activeDecrement},error:null};
    }
    if (fnName === 'ft_failed_login') {
      let row = db.rate_limits.find(r=>r.key===params.p_key);
      if (!row) db.rate_limits.push(row={key:params.p_key,hits:[0]});
      if (Date.parse(row.locked_until)<=Date.now()) row.hits=[0];
      if (++row.hits[0]>=5) row.locked_until=new Date(Date.now()+900000).toISOString();
      return {data:row.hits[0],error:null};
    }
    if (fnName === 'reserve_event_seats') {
      const cat = db.seat_categories.find((c) => c.id === params.p_category_id);
      if (!cat) return { data: [], error: null };
      const qty = Number(params.p_qty || 0);
      if (Number(cat.sold_seats || 0) + qty > Number(cat.total_seats || 0)) {
        return { data: [], error: null };
      }
      cat.sold_seats = Number(cat.sold_seats || 0) + qty;
      return {
        data: [{ id: cat.id, total_seats: cat.total_seats, sold_seats: cat.sold_seats, remaining: cat.total_seats - cat.sold_seats }],
        error: null,
      };
    }

    if (fnName === 'release_event_seats') {
      const cat = db.seat_categories.find((c) => c.id === params.p_category_id);
      if (!cat) return { data: [], error: null };
      const qty = Number(params.p_qty || 0);
      cat.sold_seats = Math.max(0, Number(cat.sold_seats || 0) - qty);
      return {
        data: [{ id: cat.id, total_seats: cat.total_seats, sold_seats: cat.sold_seats }],
        error: null,
      };
    }

    if (fnName === 'claim_promo_code') {
      const pc = db.promo_codes.find((p) => p.id === params.p_promo_id);
      if (!pc || !pc.is_active) return { data: [], error: null };
      if (pc.expires_at && new Date(pc.expires_at).getTime() <= Date.now()) return { data: [], error: null };
      if (pc.max_uses != null && Number(pc.used_count || 0) >= Number(pc.max_uses)) return { data: [], error: null };
      pc.used_count = Number(pc.used_count || 0) + 1;
      return { data: [{ id: pc.id, used_count: pc.used_count, max_uses: pc.max_uses }], error: null };
    }

    if (fnName === 'release_promo_code') {
      const code = String(params.p_code || '').trim().toUpperCase();
      const pc = db.promo_codes.find(
        (p) => String(p.code || '').trim().toUpperCase() === code && (!p.event_id || p.event_id === params.p_event_id)
      );
      if (pc) pc.used_count = Math.max(0, Number(pc.used_count || 0) - 1);
      return { data: null, error: null };
    }

    if (fnName === 'admin_verify_ticket_by_qr') {
      const qr = String(params.p_qr || '').trim();
      const expectedEventId = params.p_expected_event_id ? String(params.p_expected_event_id).trim() : null;
      const ticket = db.tickets.find((t) => t.dynamic_qr ? t.live_qr_hash===require("crypto").createHash("sha256").update(qr).digest("hex") && Date.parse(t.live_qr_expires_at)>Date.now() : t.qr_code === qr);
      if (ticket) {
        const ev = db.events.find((e) => e.id === ticket.event_id);
        const cat = db.seat_categories.find((c) => c.id === ticket.seat_category_id);
        const purchase = db.purchases.find((p) => p.id === ticket.purchase_id);
        const batchTag = (purchase && (Number(purchase.total_amount) === 0 || purchase.added_by === 'pr')) ? 'pr' : 'paid';
        if (expectedEventId && ticket.event_id !== expectedEventId) {
          return { data: { valid: false, wrongEvent: true, ticketType: 'eticket', message: '❌ Wrong Event — ticket belongs to a different event' }, error: null };
        }
        if (ev && ev.is_active === false) {
          return { data: { valid: false, message: 'Event is inactive' }, error: null };
        }
        if (ticket.voided) {
          return {
            data: {
              valid: false,
              ticketType: 'eticket',
              message: 'Ticket has been voided',
              ticket: { buyerName: ticket.buyer_name, seat: ticket.seat_number, category: cat?.name, event: ev?.name, eventId: ticket.event_id, batchTag },
            },
            error: null,
          };
        }
        if (ticket.scanned) {
          return {
            data: {
              valid: false,
              alreadyScanned: true,
              scannedAt: ticket.scanned_at,
              ticketType: 'eticket',
              message: `Already scanned at ${ticket.scanned_at}`,
              ticket: { buyerName: ticket.buyer_name, seat: ticket.seat_number, category: cat?.name, event: ev?.name, eventId: ticket.event_id, batchTag },
            },
            error: null,
          };
        }
        ticket.scanned = true;
        ticket.scanned_at = new Date().toISOString();
        return {
          data: {
            valid: true,
            ticketType: 'eticket',
            message: 'Ticket valid — admitted',
            ticket: { buyerName: ticket.buyer_name, seat: ticket.seat_number, category: cat?.name, event: ev?.name, eventId: ticket.event_id, batchTag },
          },
          error: null,
        };
      }

      const pt = db.physical_tickets.find((t) => t.qr_token === qr || t.serial_code === qr);
      if (pt) {
        const ev = db.events.find((e) => e.id === pt.event_id);
        const cat = db.seat_categories.find((c) => c.id === pt.seat_category_id);
        const batch = db.physical_ticket_batches.find((b) => b.id === pt.batch_id);
        const batchTag = batch?.batch_tag || 'paid';
        const assignedTo = pt.assigned_to || batch?.assigned_to || '';
        if (expectedEventId && pt.event_id !== expectedEventId) {
          return { data: { valid: false, wrongEvent: true, ticketType: 'physical', message: '❌ Wrong Event — ticket belongs to a different event' }, error: null };
        }
        if (ev && ev.is_active === false) {
          return { data: { valid: false, message: 'Event is inactive' }, error: null };
        }
        if (pt.status !== 'active') {
          return {
            data: {
              valid: false,
              ticketType: 'physical',
              message: pt.status === 'void' ? 'Physical ticket is voided' : 'Physical ticket is not activated',
              ticket: { buyerName: 'Physical Holder', seat: pt.serial_code, category: cat?.name, event: ev?.name, eventId: pt.event_id, batchTag, assignedTo },
            },
            error: null,
          };
        }
        if (pt.scanned) {
          return {
            data: {
              valid: false,
              alreadyScanned: true,
              scannedAt: pt.scanned_at,
              ticketType: 'physical',
              message: `Already scanned at ${pt.scanned_at}`,
              ticket: { buyerName: 'Physical Holder', seat: pt.serial_code, category: cat?.name, event: ev?.name, eventId: pt.event_id, batchTag, assignedTo },
            },
            error: null,
          };
        }
        pt.scanned = true;
        pt.scanned_at = new Date().toISOString();
        return {
          data: {
            valid: true,
            ticketType: 'physical',
            message: 'Physical ticket valid — admitted',
            ticket: { buyerName: 'Physical Holder', seat: pt.serial_code, category: cat?.name, event: ev?.name, eventId: pt.event_id, batchTag, assignedTo },
          },
          error: null,
        };
      }

      return { data: { valid: false, message: 'Invalid or unknown QR code' }, error: null };
    }

    if (fnName === 'ft_track_funnel') {
      const evId = params.p_event_id;
      const step = params.p_step;
      const day = new Date().toISOString().slice(0, 10);
      let row = db.ft_event_funnel.find((r) => r.event_id === evId && r.day === day);
      if (!row) {
        row = { event_id: evId, day, views: 0, selects: 0, checkouts: 0, proofs: 0 };
        db.ft_event_funnel.push(row);
      }
      if (['views', 'selects', 'checkouts', 'proofs'].includes(step)) {
        row[step] = (row[step] || 0) + 1;
      }
      return { data: null, error: null };
    }

    if (fnName === 'ft_track_source') {
      const evId = args.p_event_id;
      const src = String(args.p_source || 'direct').trim().toLowerCase().slice(0, 40) || 'direct';
      const step = args.p_step;
      const day = new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
      let row = db.ft_event_sources.find(r => r.event_id === evId && r.day === day && r.source === src);
      if (!row) {
        row = { event_id: evId, day, source: src, views: 0, selects: 0, checkouts: 0, proofs: 0 };
        db.ft_event_sources.push(row);
      }
      if (['views', 'selects', 'checkouts', 'proofs'].includes(step)) {
        row[step] = (row[step] || 0) + 1;
      }
      return { data: null, error: null };
    }

    return { data: null, error: { message: `Unknown RPC: ${fnName}` } };
  },
  storage: {
    from(bucket) {
      if (!storageBuckets[bucket]) storageBuckets[bucket] = new Map();
      const store = storageBuckets[bucket];
      return {
        async remove(paths){paths.forEach(p=>store.delete(p));return {error:null}},
        async upload(path, buffer, opts = {}) {
          store.set(path, { buffer: Buffer.from(buffer), contentType: opts.contentType || 'application/octet-stream' });
          return { data: { path }, error: null };
        },
        async download(path) {
          const item = store.get(path);
          if (!item) return { data: null, error: { message: 'File not found' } };
          return { data: new Blob([item.buffer], { type: item.contentType }), error: null };
        },
        getPublicUrl(path) {
          return { data: { publicUrl: `http://localhost:5000/api/test/storage/${bucket}/${path}` } };
        },
      };
    },
  },
  _db: db,
  _storage: storageBuckets,
  _reset: resetTestDb,
  _seed: seedTestDb,
};

module.exports = testSupabase;
