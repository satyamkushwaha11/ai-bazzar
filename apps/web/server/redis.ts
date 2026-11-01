import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';

const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

/**
 * Rate limiting is optional, so this must never be able to break the app.
 *
 * `url && token` was not a real check: any non-empty string passed it. A
 * placeholder value of "a" in the deploy env therefore reached `new Redis()`,
 * which throws UrlError at MODULE SCOPE — taking down `next build` itself with
 * "Failed to collect page data for /api/trpc/[trpc]". A misconfigured optional
 * dependency should cost you rate limiting, not the entire deployment.
 *
 * So: validate the shape, and treat construction failure as "not configured".
 */
function makeRedis(): Redis | null {
  if (!url || !token) return null;
  if (!/^https:\/\/.+/i.test(url)) {
    console.warn(
      `[redis] UPSTASH_REDIS_REST_URL is not an https URL (got "${url}") — rate limiting is DISABLED.`,
    );
    return null;
  }
  try {
    return new Redis({ url, token });
  } catch (err) {
    console.warn('[redis] could not initialise, rate limiting is DISABLED:', err);
    return null;
  }
}

export const redis = makeRedis();

type Window = `${number} ${'s' | 'm' | 'h' | 'd'}`;

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
function windowMs(w: Window): number {
  const [n, u] = w.split(' ') as [string, keyof typeof UNIT_MS];
  return Number(n) * UNIT_MS[u];
}

/**
 * Per-process sliding-window limiter, used when Upstash is not configured.
 *
 * Previously a missing Redis meant NO limits at all — every AI endpoint and the
 * login form were unmetered. This is weaker than Redis (each serverless
 * instance keeps its own counts) but it still bounds a single client hammering
 * a single instance, which is the common abuse case. Fail closed-ish, not open.
 */
class MemoryLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly ms: number,
  ) {}

  limit(key: string): { success: boolean; remaining: number; reset: number } {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms);
    const success = recent.length < this.max;
    if (success) recent.push(now);
    this.hits.set(key, recent);
    // Opportunistic sweep so the map cannot grow without bound.
    if (this.hits.size > 5_000) {
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.ms)) this.hits.delete(k);
    }
    const reset = (recent[0] ?? now) + this.ms;
    return { success, remaining: Math.max(0, this.max - recent.length), reset };
  }
}

export interface Limiter {
  limit(key: string): Promise<{ success: boolean; remaining: number; reset: number }>;
}

function makeLimiter(requests: number, window: Window, prefix: string): Limiter {
  if (redis) {
    const rl = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(requests, window),
      analytics: true,
      prefix: `rl:${prefix}`,
    });
    return { limit: (key) => rl.limit(key) };
  }
  const mem = new MemoryLimiter(requests, windowMs(window));
  return { limit: async (key) => mem.limit(key) };
}

export const ratelimits = {
  ai: makeLimiter(20, '1 m', 'ai'), // 20 assistant calls / minute / user
  negotiate: makeLimiter(60, '1 h', 'neg'), // 60 negotiation turns / hour / user
  /** Stops message spamming without touching normal haggling pace. */
  negotiateBurst: makeLimiter(8, '30 s', 'negb'),
  login: makeLimiter(10, '15 m', 'login'), // per IP AND per email
  signup: makeLimiter(5, '1 h', 'signup'), // per IP
  passwordReset: makeLimiter(5, '1 h', 'pwreset'), // per IP AND per email
  search: makeLimiter(30, '1 m', 'search'),
};

export interface LimitResult {
  success: boolean;
  remaining: number;
  /** Seconds until the caller may retry. 0 when allowed. */
  retryAfter: number;
}

/**
 * Never throws. If Redis itself is down we let the request through rather than
 * taking checkout or sign-in offline because a rate counter is unreachable.
 */
export async function checkLimit(limiter: Limiter | null, key: string): Promise<LimitResult> {
  if (!limiter) return { success: true, remaining: Infinity, retryAfter: 0 };
  try {
    const r = await limiter.limit(key);
    const retryAfter = r.success ? 0 : Math.max(1, Math.ceil((r.reset - Date.now()) / 1000));
    return { success: r.success, remaining: r.remaining, retryAfter };
  } catch (err) {
    console.warn('[ratelimit] limiter error, allowing request:', err);
    return { success: true, remaining: 0, retryAfter: 0 };
  }
}

/** Seconds → "a minute" / "5 minutes" for user-facing copy. */
export function humanWait(seconds: number): string {
  if (seconds < 60) return 'a few seconds';
  const m = Math.ceil(seconds / 60);
  return m === 1 ? 'a minute' : `${m} minutes`;
}

/**
 * Best-effort client IP. On Vercel `x-real-ip` is set by the platform; the
 * FIRST x-forwarded-for hop is the client. Never use the whole XFF header as a
 * key — a client can append arbitrary values to it and mint fresh buckets.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim();
  if (real) return real;
  const xff = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff || 'unknown';
}

/** Standard 429 for route handlers, with a human message and Retry-After. */
export function tooManyRequests(retryAfter: number, message?: string): Response {
  return new Response(
    JSON.stringify({
      error: 'rate_limited',
      message: message ?? `You're going a bit fast — try again in ${humanWait(retryAfter)}.`,
      retryAfter,
    }),
    {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': String(retryAfter) },
    },
  );
}
