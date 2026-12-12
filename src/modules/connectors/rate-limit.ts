/**
 * Per-platform rate limiting for connector calls (PRD SN-2). A token bucket per
 * platform caps how often a connector is hit, so a burst of queued jobs cannot
 * exceed the platform's allowance. The clock is injectable so behaviour is
 * deterministic in tests.
 */
export type RateLimitLookup = (key: string) => number;

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly lookup: RateLimitLookup,
    private readonly now: () => number = Date.now,
  ) {}

  private refill(key: string, ratePerMinute: number, atMs: number): Bucket {
    const bucket = this.buckets.get(key) ?? { tokens: ratePerMinute, lastRefillMs: atMs };
    const elapsed = atMs - bucket.lastRefillMs;
    if (elapsed > 0) {
      const refill = (elapsed / 60_000) * ratePerMinute;
      bucket.tokens = Math.min(ratePerMinute, bucket.tokens + refill);
      bucket.lastRefillMs = atMs;
    }
    this.buckets.set(key, bucket);
    return bucket;
  }

  /** True when a token was available and consumed, false when rate-limited. */
  tryAcquire(key: string): boolean {
    const rate = this.lookup(key);
    if (rate <= 0) return false;
    const at = this.now();
    const bucket = this.refill(key, rate, at);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return true;
    }
    return false;
  }

  /** Milliseconds until the next token is available (0 when one is ready now). */
  msUntilNextSlot(key: string): number {
    const rate = this.lookup(key);
    if (rate <= 0) return Number.POSITIVE_INFINITY;
    const at = this.now();
    const bucket = this.refill(key, rate, at);
    if (bucket.tokens >= 1) return 0;
    const tokensNeeded = 1 - bucket.tokens;
    return Math.ceil((tokensNeeded / rate) * 60_000);
  }

  /** Drop a bucket (used when a platform's limit changes). */
  reset(key: string): void {
    this.buckets.delete(key);
  }
}

/**
 * A process-wide limiter shared by every job pass so concurrent workers in one
 * process share the same per-platform budget.
 */
let sharedLimiter: TokenBucketRateLimiter | null = null;

export function getSharedRateLimiter(lookup: RateLimitLookup): TokenBucketRateLimiter {
  if (!sharedLimiter) {
    sharedLimiter = new TokenBucketRateLimiter(lookup);
  }
  return sharedLimiter;
}
