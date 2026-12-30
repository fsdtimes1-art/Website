// Persistent sliding-window rate limiter (Supabase-backed for serverless + memory fallback)
const supabase = require('./supabase');
const buckets = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd && (process.env.VERCEL === '1' || process.env.TEST_MODE === 'true')) return String(fwd).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs = 10 * 60 * 1000, max = 20, message = 'Too many requests. Please wait a few minutes and try again.' } = {}) {
  return async (req, res, next) => {
    if (process.env.TEST_MODE === 'true' && req.headers['x-test-ratelimit'] !== '1') {
      return next();
    }

    const key = `rl:${req.baseUrl}${req.route?.path || req.path}:${getClientIp(req)}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    // Fast in-memory check
    const memList = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (memList.length >= max) {
      return res.status(429).json({ error: message });
    }

    // Persistent Supabase check across serverless instances
    let dbHits = null;
    try {
      const { data } = await supabase
        .from('rate_limits')
        .select('hits')
        .eq('key', key)
        .maybeSingle();

      if (data && Array.isArray(data.hits)) {
        dbHits = data.hits.filter((ts) => Number(ts) > cutoff);
        if (dbHits.length >= max) {
          buckets.set(key, dbHits);
          return res.status(429).json({ error: message });
        }
      }
    } catch {
      // Fallback to memory if rate_limits table not yet created
    }

    const nextHits = (dbHits || memList).concat(now);
    buckets.set(key, nextHits);

    try {
      await supabase
        .from('rate_limits')
        .upsert({ key, hits: nextHits, updated_at: new Date(now).toISOString() }, { onConflict: 'key' });
    } catch {
      // Ignore DB write errors on fallback
    }

    next();
  };
}

module.exports = { createRateLimiter, getClientIp };
