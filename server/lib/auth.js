const crypto   = require('crypto');
const supabase = require('./supabase');

const ADMIN_SESSION_MS   = 12 * 60 * 60 * 1000; // 12 hours
const SCANNER_SESSION_MS = 60 * 60 * 1000;      // 1 hour
const MAX_LOGIN_FAILS    = 5;
const LOCKOUT_MS         = 15 * 60 * 1000;      // 15 minutes

// In-memory session & brute-force lockout stores
const memorySessions = new Map();
const loginFailures  = new Map(); // ip -> { count, lockedUntil }

async function checkLoginLockout(ip) {
  const mem = loginFailures.get(ip);
  if (mem && mem.lockedUntil && mem.lockedUntil > Date.now()) {
    return { locked: true, mins: Math.ceil((mem.lockedUntil - Date.now()) / 60000) };
  }
  try {
    const { data } = await supabase
      .from('rate_limits')
      .select('hits, locked_until')
      .eq('key', `login:${ip}`)
      .maybeSingle();
    if (data?.locked_until) {
      const untilMs = new Date(data.locked_until).getTime();
      if (untilMs > Date.now()) {
        loginFailures.set(ip, { count: MAX_LOGIN_FAILS, lockedUntil: untilMs });
        return { locked: true, mins: Math.ceil((untilMs - Date.now()) / 60000) };
      }
    }
  } catch {}
  if (mem && mem.lockedUntil && mem.lockedUntil <= Date.now()) {
    loginFailures.delete(ip);
  }
  return { locked: false };
}

async function recordLoginFailure(ip) {
  const entry = loginFailures.get(ip) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_LOGIN_FAILS) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS;
  }
  loginFailures.set(ip, entry);
  try {
    await supabase.from('rate_limits').upsert({
      key:          `login:${ip}`,
      hits:         [entry.count],
      locked_until: entry.lockedUntil ? new Date(entry.lockedUntil).toISOString() : null,
      updated_at:   new Date().toISOString(),
    }, { onConflict: 'key' });
  } catch {}
  return entry;
}

async function clearLoginFailures(ip) {
  loginFailures.delete(ip);
  try {
    await supabase.from('rate_limits').delete().eq('key', `login:${ip}`);
  } catch {}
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

async function createSession(rawKey) {
  const matched = await matchSecretKey(rawKey);
  if (!matched) return null;

  const PERSISTENT_ADMIN_MS = 3650 * 24 * 60 * 60 * 1000; // ~10 years (no timer)
  const ttlMs     = matched.role === 'scanner'
    ? SCANNER_SESSION_MS
    : (matched.neverExpires ? PERSISTENT_ADMIN_MS : ADMIN_SESSION_MS);
  const token     = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  const record = {
    token,
    role:          matched.role,
    admin_account: matched.adminAccount,
    expires_at:    expiresAt,
    revoked:       false,
  };

  memorySessions.set(token, record);
  try {
    await supabase.from('admin_sessions').insert(record);
  } catch {
    // Graceful fallback to memorySessions if migration not yet applied
  }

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
  let sess = memorySessions.get(token);

  if (!sess) {
    try {
      const { data } = await supabase
        .from('admin_sessions')
        .select('*')
        .eq('token', token)
        .maybeSingle();
      if (data) {
        sess = data;
        memorySessions.set(token, data);
      }
    } catch {
      // Ignore if table not present
    }
  }

  if (!sess || sess.revoked) return null;
  if (new Date(sess.expires_at).getTime() <= Date.now()) {
    memorySessions.delete(token);
    return null;
  }
  return sess;
}

async function revokeSession(token) {
  if (!token) return;
  const existing = memorySessions.get(token);
  if (existing) {
    existing.revoked = true;
    memorySessions.delete(token);
  }
  try {
    await supabase.from('admin_sessions').update({ revoked: true }).eq('token', token);
  } catch {
    // Ignore
  }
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
        req.role         = sess.role;
        req.adminAccount = sess.admin_account;
        req.sessionToken = token;
        req.sessionExpiresAt = sess.expires_at;
        return next();
      }
    }

    // Fallback: x-admin-key can be an opaque session token OR a direct secret key (rate-limited)
    const headerKey = req.headers['x-admin-key'];
    if (headerKey) {
      const sess = await lookupSession(headerKey);
      if (sess) {
        req.role         = sess.role;
        req.adminAccount = sess.admin_account;
        req.sessionToken = headerKey;
        req.sessionExpiresAt = sess.expires_at;
        return next();
      }
      const { getClientIp } = require('./rateLimit');
      const ip = getClientIp(req);
      const lock = await checkLoginLockout(ip);
      if (lock.locked) {
        return res.status(429).json({ error: `Too many failed attempts. Try again in ${lock.mins} minute(s).` });
      }
      const matched = await matchSecretKey(headerKey);
      if (matched) {
        await clearLoginFailures(ip);
        req.role         = matched.role;
        req.adminAccount = matched.adminAccount;
        return next();
      }
      await recordLoginFailure(ip);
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
