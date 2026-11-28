import { timingSafeEqual } from "node:crypto";

/** True when the request carries `Authorization: Bearer <accessKey>`. Constant-time. */
export function hasValidKey(req: Request, accessKey: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const got = Buffer.from(header);
  const want = Buffer.from(`Bearer ${accessKey}`);
  // timingSafeEqual needs equal lengths; compare against itself to keep timing flat.
  if (got.length !== want.length) {
    timingSafeEqual(want, want);
    return false;
  }
  return timingSafeEqual(got, want);
}

export interface RateLimitOptions {
  /** Wrong keys allowed within `windowMs` before the address is blocked. */
  maxFailures: number;
  windowMs: number;
  blockMs: number;
  /** Most addresses tracked at once; the oldest are dropped first. Bounds memory. */
  maxTracked: number;
}

export const DEFAULT_RATE_LIMIT: RateLimitOptions = {
  maxFailures: 10,
  windowMs: 60_000,
  blockMs: 10 * 60_000,
  maxTracked: 10_000,
};

interface Entry {
  failures: number[];
  blockedUntil: number;
}

/**
 * Brute-force guard (#41): `maxFailures` wrong keys from one address within
 * `windowMs` block every request from that address for `blockMs`, even with the right key.
 */
export class RateLimiter {
  private entries = new Map<string, Entry>();

  constructor(
    private opts: RateLimitOptions = DEFAULT_RATE_LIMIT,
    private now: () => number = Date.now,
  ) {}

  isBlocked(ip: string): boolean {
    const e = this.entries.get(ip);
    if (!e) return false;
    if (e.blockedUntil > this.now()) return true;
    if (e.blockedUntil !== 0) this.entries.delete(ip); // block expired: start clean
    return false;
  }

  recordFailure(ip: string): void {
    const t = this.now();
    const e = this.entries.get(ip) ?? { failures: [], blockedUntil: 0 };
    e.failures = e.failures.filter((f) => f > t - this.opts.windowMs);
    e.failures.push(t);
    if (e.failures.length >= this.opts.maxFailures) {
      e.blockedUntil = t + this.opts.blockMs;
      e.failures = [];
    }
    this.entries.delete(ip); // re-insert so Map order is "least recently failed first"
    this.entries.set(ip, e);
    while (this.entries.size > this.opts.maxTracked) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
