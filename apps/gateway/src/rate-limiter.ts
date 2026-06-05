export type RateLimitResult =
  | {
      allowed: true;
      limit: number;
      remaining: number;
    }
  | {
      allowed: false;
      limit: number;
      retryAfterSeconds: number;
    };

export type GatewayRateLimiter = {
  check(principalId: string): RateLimitResult;
};

export function createGatewayRateLimiter(limitPerMinute: number): GatewayRateLimiter {
  const hits = new Map<string, number[]>();
  const windowMs = 60_000;

  return {
    check(principalId: string): RateLimitResult {
      const now = Date.now();
      const active = (hits.get(principalId) ?? []).filter((timestamp) => now - timestamp < windowMs);

      if (active.length >= limitPerMinute) {
        const oldest = active[0] ?? now;
        return {
          allowed: false,
          limit: limitPerMinute,
          retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000))
        };
      }

      active.push(now);
      hits.set(principalId, active);
      return {
        allowed: true,
        limit: limitPerMinute,
        remaining: Math.max(0, limitPerMinute - active.length)
      };
    }
  };
}
