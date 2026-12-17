import crypto from "node:crypto";
import { getNeonSql } from "@/lib/db/neon";

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __gdgRateLimitBuckets?: Map<string, Bucket>;
};

function getBuckets(): Map<string, Bucket> {
  if (!globalForRateLimit.__gdgRateLimitBuckets) {
    globalForRateLimit.__gdgRateLimitBuckets = new Map<string, Bucket>();
  }
  return globalForRateLimit.__gdgRateLimitBuckets;
}

export function getClientIp(request: Request): string {
  // Only trust proxy-specific headers when running behind the matching trusted proxy
  if (process.env.VERCEL === "1") {
    const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
  }

  if (process.env.TRUSTED_PROXY_PROVIDER === "cloudflare") {
    const cfIp = request.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
  }

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const buckets = getBuckets();
  const now = Date.now();

  if (buckets.size > 1000) {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) {
        buckets.delete(k);
      }
    }
    if (buckets.size > 5000) {
      const overflow = buckets.size - 5000;
      let removed = 0;
      for (const k of buckets.keys()) {
        buckets.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + options.windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, options.limit - 1),
      retryAfterSeconds: Math.ceil(options.windowMs / 1000),
    };
  }

  if (existing.count >= options.limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, options.limit - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

export async function checkRateLimitAsync(
  key: string,
  options: RateLimitOptions
): Promise<RateLimitResult> {
  const sql = getNeonSql();
  if (!sql) {
    return checkRateLimit(key, options);
  }

  const keyHash = crypto.createHash("sha256").update(key).digest("hex");
  const nowMs = Date.now();
  const nextResetIso = new Date(nowMs + options.windowMs).toISOString();

  try {
    const rows = await sql`
      INSERT INTO public.rate_limits (key, count, reset_at, updated_at)
      VALUES (${keyHash}, 1, ${nextResetIso}::timestamptz, now())
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN public.rate_limits.reset_at <= now() THEN 1
          ELSE public.rate_limits.count + 1
        END,
        reset_at = CASE
          WHEN public.rate_limits.reset_at <= now() THEN ${nextResetIso}::timestamptz
          ELSE public.rate_limits.reset_at
        END,
        updated_at = now()
      RETURNING count, EXTRACT(EPOCH FROM (reset_at - now())) AS remaining_seconds
    `;

    const row = rows[0] as { count?: number; remaining_seconds?: number } | undefined;
    const count = Number(row?.count ?? 1);
    const retryAfterSeconds = Math.max(1, Math.ceil(Number(row?.remaining_seconds ?? options.windowMs / 1000)));

    if (count > options.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, options.limit - count),
      retryAfterSeconds,
    };
  } catch (err) {
    console.warn("Neon rate limit failed, falling back to in-memory:", (err as Error).message);
    return checkRateLimit(key, options);
  }
}

export function resetRateLimits(): void {
  getBuckets().clear();
}

