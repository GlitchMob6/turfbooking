import { env } from "./env";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetSeconds: number;
  unavailable?: boolean;
}

export interface RateLimitOptions {
  /**
   * Approved Decision #7: Sensitive operations fail safely (closed) in strict
   * production when Upstash Redis is unconfigured or unreachable.
   * No Postgres fallback is used.
   */
  failClosed?: boolean;
}

const memoryBuckets = new Map<string, { count: number; resetAtMs: number }>();

function checkMemoryLimit(
  key: string,
  limit: number,
  windowSeconds: number
): RateLimitResult {
  const now = Date.now();
  const existing = memoryBuckets.get(key);
  if (!existing || now >= existing.resetAtMs) {
    memoryBuckets.set(key, { count: 1, resetAtMs: now + windowSeconds * 1000 });
    return { allowed: true, remaining: Math.max(0, limit - 1), resetSeconds: windowSeconds };
  }
  existing.count += 1;
  const resetSeconds = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
  return {
    allowed: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    resetSeconds,
  };
}

/**
 * Distributed fixed-window limiter using Upstash Redis REST pipeline.
 * - In strict production, sensitive operations with failClosed=true return
 *   allowed=false, unavailable=true instead of degrading silently to memory.
 * - In local dev/staging without Redis, uses in-memory buckets.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  options?: RateLimitOptions
): Promise<RateLimitResult> {
  const mustFailClosed = Boolean(options?.failClosed && env.isStrictProduction);

  if (!env.hasRedis) {
    if (mustFailClosed) {
      return {
        allowed: false,
        remaining: 0,
        resetSeconds: windowSeconds,
        unavailable: true,
      };
    }
    return checkMemoryLimit(key, limit, windowSeconds);
  }

  try {
    const windowId = Math.floor(Date.now() / (windowSeconds * 1000));
    const redisKey = `rl:${key}:${windowId}`;
    const res = await fetch(`${env.UPSTASH_REDIS_REST_URL}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", redisKey],
        ["EXPIRE", redisKey, windowSeconds],
      ]),
      cache: "no-store",
    });
    if (!res.ok) {
      if (mustFailClosed) {
        return {
          allowed: false,
          remaining: 0,
          resetSeconds: windowSeconds,
          unavailable: true,
        };
      }
      return checkMemoryLimit(key, limit, windowSeconds);
    }
    const data = (await res.json()) as Array<{ result?: number }>;
    const count = Number(data[0]?.result ?? 1);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetSeconds: windowSeconds,
    };
  } catch {
    if (mustFailClosed) {
      return {
        allowed: false,
        remaining: 0,
        resetSeconds: windowSeconds,
        unavailable: true,
      };
    }
    return checkMemoryLimit(key, limit, windowSeconds);
  }
}
