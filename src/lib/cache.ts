import { env } from "./env";

const memoryCache = new Map<string, { value: string; expiresAt: number }>();

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!env.hasRedis) {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      memoryCache.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  try {
    const res = await fetch(
      `${env.UPSTASH_REDIS_REST_URL}/get/${encodeURIComponent(key)}`,
      {
        headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}` },
        cache: "no-store",
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { result: string | null };
    return data.result ? (JSON.parse(data.result) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number
): Promise<void> {
  const serialized = JSON.stringify(value);
  if (!env.hasRedis) {
    memoryCache.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return;
  }

  try {
    await fetch(`${env.UPSTASH_REDIS_REST_URL}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([["SET", key, serialized, "EX", ttlSeconds]]),
      cache: "no-store",
    });
  } catch {
    // Non-fatal cache write failure
  }
}

export async function cacheDel(key: string): Promise<void> {
  memoryCache.delete(key);
  if (!env.hasRedis) return;
  try {
    await fetch(
      `${env.UPSTASH_REDIS_REST_URL}/del/${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}` },
        cache: "no-store",
      }
    );
  } catch {
    // Non-fatal cache invalidation failure
  }
}

export function availabilityCacheKey(businessDate: string): string {
  return `avail:v1:${businessDate}`;
}

export async function invalidateAvailability(businessDate: string): Promise<void> {
  await cacheDel(availabilityCacheKey(businessDate));
}
