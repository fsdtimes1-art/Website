const crypto   = require('crypto');
const supabase = require('./supabase');

const ADMIN_SESSION_MS   = 12 * 60 * 60 * 1000; // 12 hours
const SCANNER_SESSION_MS = 60 * 60 * 1000;      // 1 hour
const digest = token => crypto.createHash('sha256').update(token).digest('hex');

async function checkLoginLockout(ip) {
  const {data,error} = await supabase.from('rate_limits').select('locked_until').eq('key','login:'+ip).maybeSingle();
  if (error) throw error;
  const mins = Math.ceil((Date.parse(data?.locked_until)-Date.now())/60000);
  return { locked: mins > 0, mins };
}

async function recordLoginFailure(ip) {
  const {data,error} = await supabase.rpc('ft_failed_login',{p_key:'login:'+ip});
  if (error) throw error;
  return {count:data};
}

async function clearLoginFailures(ip) {
  await supabase.from('rate_limits').delete().eq('key','login:'+ip);
}

function parseCookie(cookieHeader = '', name = 'ft_admin_session') {
  const parts = String(cookieHeader).split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function matchSecretKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return null;
  if (process.env.ADMIN_SECRET_KEY && safeEqual(key, process.env.ADMIN_SECRET_KEY)) {
    return { role: 'admin', adminAccount: 'admin', neverExpires: false };
  }
  if (process.env.ADMIN2_SECRET_KEY && safeEqual(key, process.env.ADMIN2_SECRET_KEY)) {
    return { role: 'admin', adminAccount: 'admin2', neverExpires: false };
  }
  if (process.env.SCANNER_SECRET_KEY && safeEqual(key, process.env.SCANNER_SECRET_KEY)) {
    return { role: 'scanner', adminAccount: 'scanner', neverExpires: false };
  }

  // Check named DB-issued keys (hashed with SHA-256)
  try {
    const keyHash = crypto.createHash('sha256').update(key).digest('hex');
    const { data: dbKey } = await supabase
      .from('admin_access_keys')
      .select('id, label, role, never_expires, is_active')
      .eq('key_hash', keyHash)
      .eq('is_active', true)
      .maybeSingle();
    if (dbKey) {
      Promise.resolve(
        supabase.from('admin_access_keys').update({ last_used_at: new Date().toISOString() }).eq('id', dbKey.id)
      ).catch(() => {});
      return {
        keyId: dbKey.id,
        role:         dbKey.role,
        adminAccount: dbKey.label,
        neverExpires: Boolean(dbKey.never_expires && dbKey.role === 'admin'),
      };
    }
  } catch {
    // Graceful fallback if table not yet migrated
  }
  return null;
}

// A configured map requires every admin identity to have its own enrolled seed.
async function verifyAdminCode(identity,code) {
  if (typeof code!=='string' || !/^[0-9]{6}$/.test(code)) return false;
  try {
    const {TOTP,Secret}=require('otpauth');
    const seeds=JSON.parse(process.env.ADMIN_TOTP_SECRETS);
    if (!Object.hasOwn(seeds,identity)) return false;
    const secret=Secret.fromBase32(seeds[identity]);
    if (secret.bytes.length<20) return false;
    const timestamp=Date.now();
    const delta=new TOTP({secret,period:30,digits:6,algorithm:'SHA1'}).validate({token:code,timestamp,window:1});
    if(delta===null) return false;
    // The unique rate_limits primary key consumes a time step once across instances.
    const key='totp:'+identity+':'+(Math.floor(timestamp/30000)+delta);
    const {error}=await supabase.from('rate_limits').insert({key,hits:[],updated_at:new Date().toISOString()});
    return !error;
  } catch { return false; }
}

async function createSession(rawKey,code) {
  const matched = await matchSecretKey(rawKey);
  if (!matched) return null;

  const requireCode=matched.role==='admin' && Boolean(process.env.ADMIN_TOTP_SECRETS);
  if (requireCode && !await verifyAdminCode(matched.keyId || matched.adminAccount,code)) return null;
  const PERSISTENT_ADMIN_MS = 30 * 24 * 60 * 60 * 1000; // trusted device
  const ttlMs     = matched.role === 'scanner'
    ? SCANNER_SESSION_MS
    : (matched.neverExpires ? PERSISTENT_ADMIN_MS : ADMIN_SESSION_MS);
  const token     = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  const record = {
    token: digest(token),
    mfa_verified:requireCode,
    session_id: crypto.randomUUID(),
    key_id: matched.keyId || null,
    role:          matched.role,
    admin_account: matched.adminAccount,
    expires_at:    expiresAt,
    revoked:       false,
  };

  const {error} = await supabase.from('admin_sessions').insert(record);
  if (error) throw error;

  return {
    token,
    role:         matched.role,
    adminAccount: matched.adminAccount,
    neverExpires: Boolean(matched.neverExpires),
    expiresAt,
  };
}

async function lookupSession(token) {
  if (!token) return null;
  const {data:sess,error} = await supabase.from('admin_sessions').select('*').eq('token',digest(token)).maybeSingle();
  if (error || !sess || sess.revoked || !(Date.parse(sess.expires_at)>Date.now())) return null;
  if(sess.role==='admin' && process.env.ADMIN_TOTP_SECRETS && !sess.mfa_verified) return null;
  if (sess.key_id) {
    const {data:key} = await supabase.from('admin_access_keys').select('role,event_id').eq('id',sess.key_id).eq('is_active',true).maybeSingle();
    if (!key || key.role !== sess.role) return null;
    if(sess.role==='scanner') sess.eventId=key.event_id||null;
  }
  return sess;
}

async function revokeSession(token) {
  if (!token) return;
  const {error} = await supabase.from('admin_sessions').update({revoked:true}).eq('token',digest(token));
  if (error) throw error;
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = parseCookie(req.headers.cookie || '', 'ft_admin_session');
  if (cookieToken) return cookieToken;
  return '';
}

const adminAuth = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (token) {
      const sess = await lookupSession(token);
      if (sess) {
        req.eventScope=sess.eventId || (sess.role==='scanner' && process.env.SCANNER_EVENT_ID) || null;
        req.sessionId = sess.session_id;
        req.role         = sess.role;
        req.adminAccount = sess.admin_account;
        req.sessionToken = token;
        req.sessionExpiresAt = sess.expires_at;
        return next();
      }
    }

    // Fallback: x-admin-key can be an opaque session token
    const headerKey = req.headers['x-admin-key'];
    if (headerKey) {
      const sess = await lookupSession(headerKey);
      if (sess) {
        req.eventScope=sess.eventId || (sess.role==='scanner' && process.env.SCANNER_EVENT_ID) || null;
        req.sessionId = sess.session_id;
        req.role         = sess.role;
        req.adminAccount = sess.admin_account;
        req.sessionToken = headerKey;
        req.sessionExpiresAt = sess.expires_at;
        return next();
      }

    }

    return res.status(401).json({ error: 'Unauthorized' });
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
};

const requireAdmin = (req, res, next) => {
  if (req.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  next();
};

const requireAdminOrScanner = (req, res, next) => {
  if (req.role !== 'admin' && req.role !== 'scanner') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
};

module.exports = {
  createSession,
  revokeSession,
  extractToken,
  adminAuth,
  requireAdmin,
  requireAdminOrScanner,
  checkLoginLockout,
  recordLoginFailure,
  clearLoginFailures,
};
