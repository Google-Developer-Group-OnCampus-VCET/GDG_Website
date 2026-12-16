import { beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateCache } from "./cache";
import {
  buildEventReferenceId,
  getNeonConfirmedAttendeeByRef,
  getNeonConfirmedAttendeesMeta,
  getNeonPublicEventStats,
  isNeonConfigured,
} from "./neon";

describe("Neon Database Adapter", () => {
  beforeEach(() => {
    invalidateCache("neon:confirmed-meta:dev-to-cloud");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("reports configuration status based on DATABASE_URL", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(isNeonConfigured()).toBe(false);

    vi.stubEnv("DATABASE_URL", "postgresql://user:pass@ep-example.neon.tech/neondb?sslmode=require");
    expect(isNeonConfigured()).toBe(true);
  });

  it("builds deterministic event-scoped reference IDs", () => {
    expect(buildEventReferenceId("dev-to-cloud", 1)).toBe("GDG-VCET-2026-0001");
    expect(buildEventReferenceId("cloud-jam", 7)).toMatch(/^GDG-CLOU[A-Z0-9]{2}-2026-0007$/);
  });

  it("returns null gracefully when DATABASE_URL is not configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(await getNeonPublicEventStats("dev-to-cloud")).toBeNull();
    expect(await getNeonConfirmedAttendeesMeta("dev-to-cloud")).toBeNull();
    expect(await getNeonConfirmedAttendeeByRef("dev-to-cloud", "G-2026-ZTH-001")).toBeNull();
  });
});
