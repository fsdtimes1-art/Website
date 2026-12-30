// Local disposable preview server (TEST_MODE=true, MAIL_CAPTURE=true)
// Never touches production Supabase or sends real emails.
process.env.TEST_MODE = 'true';
process.env.MAIL_CAPTURE = 'true';
process.env.NODE_ENV = 'development';
process.env.PORT = process.env.PORT || '5000';
process.env.ADMIN_SECRET_KEY = process.env.ADMIN_SECRET_KEY || 'local-admin-123';
process.env.SCANNER_SECRET_KEY = process.env.SCANNER_SECRET_KEY || 'local-scanner-123';
process.env.FROM_EMAIL = process.env.FROM_EMAIL || 'tickets@faisalabadtimes.co';

process.env.ADMIN_TOTP_SECRETS='';
process.env.SCANNER_EVENT_ID='';
process.env.ADMIN2_SECRET_KEY='';
process.env.ENABLE_LEGACY_GATEWAY='false';
const app = require('../index');
const supabase = require('../lib/supabase');

supabase._seed({
  events: [
    {
      id: 'ev-local-1',
      event_type:'Festival',early_percent:20,early_limit:5,name: 'Times Fest Faisalabad (Preview)',
      description: 'Local preview event with Direct Transfer + WhatsApp checkout enabled.',
      date: new Date(Date.now() + 86400000 * 5).toISOString(),
      venue: 'Pearl Continental, Faisalabad',
      is_active: true,
      is_featured: true,
      discounts: [{ id: 'd1', label: 'Festival discount', type: 'percent', value: 10 }],
      direct_transfer_enabled: true,
      direct_transfer_method: 'Meezan Bank / SadaPay',
      direct_transfer_account_title: 'Faisalabad Times',
      direct_transfer_account_number: 'PK12MEZN0001234567890123',
      direct_transfer_instructions: 'Mention your Transfer Reference in payment remarks and upload screenshot.',
      direct_transfer_hold_minutes: 30,
    },
    {
      id: 'ev-local-2',
      event_type:'Concert',name: 'Sufi Night at Canal (WhatsApp Only)',
      description: 'Local preview event with Direct Transfer disabled (WhatsApp checkout only).',
      date: new Date(Date.now() + 86400000 * 12).toISOString(),
      venue: 'Canal Road Grounds, Faisalabad',
      is_active: true,
      is_featured: false,
      discounts: [],
      direct_transfer_enabled: false,
      whatsapp_enabled: true,
    },
    {
      id: 'ev-local-past',
      name: 'Faisalabad Winter Food & Music Night',
      description: 'Sold-out archive event in Faisalabad.',
      date: new Date(Date.now() - 86400000 * 14).toISOString(),
      venue: 'Rex City Grounds, Faisalabad',
      is_active: true,
      is_featured: false,
      discounts: [],
    },
  ],
  seat_categories: [
    { id: 'cat-1', event_id: 'ev-local-1', name: 'General Pass', price: 1500, service_fee: 220, total_seats: 200, sold_seats: 14, sort_order: 0 },
    { id: 'cat-2', event_id: 'ev-local-1', name: 'VIP Lounge', price: 3500, service_fee: 220, total_seats: 50, sold_seats: 0, sort_order: 1 },
    { id: 'cat-soldout', event_id: 'ev-local-1', name: 'Backstage Meet & Greet', price: 6000, service_fee: 220, total_seats: 10, sold_seats: 10, sort_order: 2 },
    { id: 'cat-3', event_id: 'ev-local-2', name: 'Standard', price: 2000, service_fee: 220, total_seats: 100, sold_seats: 0, sort_order: 0 },
  ],
  promo_codes: [
    { id: 'promo-1', event_id: 'ev-local-1', code: 'FSD10', discount_type: 'percent', discount_value: 10, max_uses: 50, used_count: 0, is_active: true },
  ],
  physical_ticket_batches: [
    {id:'demo-batch',event_id:'ev-local-1',seat_category_id:'cat-1',batch_ref:'DEMO-001',batch_tag:'paid',assigned_to:'City Centre',quantity:12,created_at:new Date().toISOString()},
  ],
  physical_tickets:Array.from({length:12},(_,i)=>({id:'paper-'+i,qr_token:'demo-paper-'+i,serial_code:'PT-2026-'+String(i+1).padStart(6,'0'),batch_id:'demo-batch',event_id:'ev-local-1',seat_category_id:'cat-1',
    status:i<10?'active':'inactive',assigned_to:i<4?'Campus desk':'',activation_price:1500,scanned:i<3})),
  ft_collections:[
    {id:'r1',event_id:'ev-local-1',seller:'City Centre',amount:6000,reference:'DEMO-101',actor:'Preview',created_at:new Date().toISOString()},
    {id:'r2',event_id:'ev-local-1',seller:'Campus desk',amount:6000,reference:'DEMO-102',actor:'Preview',created_at:new Date().toISOString()}
  ],
  tickets:Array.from({length:4},(_,i)=>({id:'demo-'+i,purchase_id:'demo-booking',event_id:'ev-local-1',seat_category_id:'cat-1',dynamic_qr:true,qr_code:'ft-preview-'+i,buyer_name:'Demo Guest',buyer_email:'guest@example.com',seat_number:'GEN-'+(101+i),scanned:i===0,voided:i===3})),
  purchases: [
    {id:'demo-booking',buyer_name:'Demo Guest',buyer_email:'guest@example.com',event_id:'ev-local-1',category_id:'cat-1',quantity:4,total_amount:6280,
      status:'completed',added_by:'direct_transfer',email_status:'sent',transfer_ref:'FT-DEMO',transaction_ref:'BANK001',created_at:new Date().toISOString()},
    {
      id: 'wa-preview-1',
      buyer_name: 'Ahmed Khan',
      buyer_email: 'ahmed@example.com',
      buyer_phone: '03001234567',
      event_id: 'ev-local-1',
      category_id: 'cat-1',
      quantity: 1,
      total_amount: 1570,
      status: 'whatsapp_pending',
      ticket_names: ['Ahmed Khan'],
    },
  ],
  portfolio_items: [],
});

// Note: server/index.js already calls app.listen(PORT) when NODE_ENV !== 'production'
console.log('🧪 Local Preview Keys:');
console.log('   Admin Key:   local-admin-123');
console.log('   Scanner Key: local-scanner-123');
console.log('   Captured Emails API: http://localhost:5000/api/test/captured-emails\n');
