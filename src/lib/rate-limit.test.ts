import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, checkRateLimitAsync, getClientIp, resetRateLimits } from "./rate-limit";
import * as neonDb from "@/lib/db/neon";

describe("In-Memory Rate Limiter", () => {
  beforeEach(() => {
    resetRateLimits();
  });

  it("allows requests within limit and blocks once exceeded", () => {
    const key = "login:192.0.2.10";
    expect(checkRateLimit(key, { limit: 3, windowMs: 60_000 }).allowed).toBe(true);
    expect(checkRateLimit(key, { limit: 3, windowMs: 60_000 }).allowed).toBe(true);
    const third = checkRateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);

    const fourth = checkRateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(fourth.allowed).toBe(false);
    expect(fourth.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("extracts client IP from x-forwarded-for or x-real-ip", () => {
    const forwardedReq = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.1, 10.0.0.1" },
    });
    expect(getClientIp(forwardedReq)).toBe("203.0.113.1");

    const realIpReq = new Request("http://localhost", {
      headers: { "x-real-ip": "198.51.100.7" },
    });
    expect(getClientIp(realIpReq)).toBe("198.51.100.7");

    const spoofedVercelReq = new Request("http://localhost", {
      headers: {
        "x-vercel-forwarded-for": "198.51.100.42",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    expect(getClientIp(spoofedVercelReq)).toBe("1.2.3.4");

    vi.stubEnv("VERCEL", "1");
    try {
      expect(getClientIp(spoofedVercelReq)).toBe("198.51.100.42");
    } finally {
      vi.unstubAllEnvs();
    }

    const plainReq = new Request("http://localhost");
    expect(getClientIp(plainReq)).toBe("unknown");
  });

  it("uses Neon PostgreSQL in checkRateLimitAsync when DATABASE_URL is configured and falls back otherwise", async () => {
    // 1. Fallback to in-memory when getNeonSql returns null
    vi.spyOn(neonDb, "getNeonSql").mockReturnValue(null);
    const fallbackRes = await checkRateLimitAsync("login:198.51.100.9", {
      limit: 2,
      windowMs: 60_000,
    });
    expect(fallbackRes.allowed).toBe(true);
    expect(fallbackRes.remaining).toBe(1);

    // 2. Shared Neon store when getNeonSql returns a query function
    let callCount = 0;
    const fakeSql = async () => {
      callCount += 1;
      return [{ count: callCount, remaining_seconds: 59 }];
    };
    vi.spyOn(neonDb, "getNeonSql").mockReturnValue(fakeSql as never);

    const r1 = await checkRateLimitAsync("login:shared-ip", { limit: 2, windowMs: 60_000 });
    const r2 = await checkRateLimitAsync("login:shared-ip", { limit: 2, windowMs: 60_000 });
    const r3 = await checkRateLimitAsync("login:shared-ip", { limit: 2, windowMs: 60_000 });
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);

    vi.restoreAllMocks();
  });
});

