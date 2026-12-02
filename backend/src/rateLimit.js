const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX = 60;
const DEFAULT_MAX_KEYS = 10_000;

// Fixed-window counters keyed by client IP. The map is capped so a flood of
// spoofed addresses cannot grow memory without bound; the oldest key is evicted.
function createRateLimiter({
  windowMs = DEFAULT_WINDOW_MS,
  max = DEFAULT_MAX,
  maxKeys = DEFAULT_MAX_KEYS,
} = {}) {
  const hits = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      if (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(max - entry.count, 0)));
    res.setHeader("RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: "Too many requests, please try again later" });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
