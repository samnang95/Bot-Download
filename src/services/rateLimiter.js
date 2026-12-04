/**
 * Per-user sliding-window rate limiter (in memory).
 * check(userId) returns { ok: true } or { ok: false, retryAfterSec }.
 */
export function createRateLimiter({ limit, windowMs = 60_000, now = () => Date.now() }) {
  const hits = new Map(); // userId -> timestamps[]

  return {
    check(userId) {
      const t = now();
      const recent = (hits.get(userId) ?? []).filter((ts) => t - ts < windowMs);
      if (recent.length >= limit) {
        hits.set(userId, recent);
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((recent[0] + windowMs - t) / 1000)) };
      }
      recent.push(t);
      hits.set(userId, recent);
      // Keep memory bounded.
      if (hits.size > 10_000) {
        for (const [id, list] of hits) if (list.every((ts) => t - ts >= windowMs)) hits.delete(id);
      }
      return { ok: true };
    },
  };
}
