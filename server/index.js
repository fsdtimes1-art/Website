require('dotenv').config();
const {maintenance,reminders}=require('./services/reminderScheduler');
const express = require('express');
const cors    = require('cors');

const eventsRouter          = require('./routes/events');
const ticketsRouter         = require('./routes/tickets');
const adminRouter           = require('./routes/admin');
const portfolioRouter       = require('./routes/portfolio');
const paymentsRouter        = require('./routes/payments');
const physicalTicketsRouter = require('./routes/physicalTickets');
const { adminAuth, requireAdmin } = require('./lib/auth');

const app = express();
// Keep internal errors, credentials and database details out of HTTP responses.
app.use((req,res,next)=>{
  const json=res.json.bind(res);
  res.json=body=>{
    if(res.statusCode===500) return json({error:'The request could not be completed. Check the order status before retrying.'});
    return json(body);
  };
  next();
});
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.path.startsWith('/api/tickets')) res.set('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// No wildcard preview origins for authenticated operations.
const local=process.env.NODE_ENV!=='production' || process.env.TEST_MODE==='true';
const origins=values=>new Set(values.filter(Boolean).map(v=>new URL(v).origin));
const adminOrigins=origins(['https://faisalabadtimes-admin.vercel.app',process.env.ADMIN_URL,process.env.API_URL,
  local && 'http://localhost:5174',local && 'http://127.0.0.1:5174']);
const publicOrigins=origins([...adminOrigins,'https://faisalabadtimes.vercel.app','https://www.faisalabadtimes.co',
  'https://faisalabadtimes.co',process.env.CLIENT_URL,local && 'http://localhost:5173',local && 'http://127.0.0.1:5173']);
app.use((req,res,next)=>{
  const origin=req.get('origin');
  const privileged=/^\/api\/(admin|tickets\/verify)(\/|$)/i.test(req.path);
  if (origin && !(privileged?adminOrigins:publicOrigins).has(origin))
    return res.status(403).json({error:'Origin not allowed'});
  next();
});
app.use(cors({origin:true,credentials:true,methods:['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders:['Content-Type','Authorization','x-admin-key']}));

// Raw body for Lemon Squeezy webhook signature verification
// Must come BEFORE express.json()
app.use('/api/payments/webhook', express.raw({ type: 'application/json' }));

app.use(express.json());

app.get('/api/jobs/daily', async (req,res)=>{
  res.set('Cache-Control','no-store');
  const secret=process.env.CRON_SECRET;
  if (!secret || req.headers.authorization!=='Bearer '+secret) return res.sendStatus(401);
  try {
    const expired=await maintenance();
    const result=await reminders();
    res.status(result.failed ? 503 : 200).json({expired,...result});
  } catch { res.status(503).json({error:'Daily maintenance failed'}); }
});

// Routes
app.use('/api/my-tickets',require('./routes/portal'));
app.use('/api/events',    eventsRouter);
app.use('/api/tickets',   ticketsRouter);
app.use('/api/admin/venue', require('./routes/venue'));
app.use('/api/admin',     adminRouter);
app.use('/api/portfolio', portfolioRouter);
app.use('/api/payments',  paymentsRouter);

// Physical ticketing — admin-only, uses short-lived server session or header auth
app.use('/api/admin/physical-tickets', adminAuth, requireAdmin, physicalTicketsRouter);

// Test-only mail capture & public artwork inspection (never active in production)
if (process.env.TEST_MODE === 'true') {
  const { getCapturedEmails, clearCapturedEmails } = require('./services/emailService');
  const testDb = require('./lib/testDb');
  app.get('/api/test/captured-emails', (_req, res) => {
    res.json({ emails: getCapturedEmails() });
  });
  app.post('/api/test/captured-emails/clear', (_req, res) => {
    clearCapturedEmails();
    res.json({ ok: true });
  });
  app.get('/api/test/storage/:bucket/*', (req, res) => {
    const bucket = req.params.bucket;
    const path = req.params[0];
    const item = testDb._storage?.[bucket]?.get(path);
    if (!item) return res.status(404).send('Not found');
    res.setHeader('Content-Type', item.contentType);
    res.send(item.buffer);
  });
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled request error',err.status || 500);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error'
  });
});

if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, process.env.TEST_MODE==="true" ? "127.0.0.1" : undefined, () => {
    console.log(`\n🚀 EventFlow server running on port ${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/api/health\n`);
  });
}

module.exports = app;
