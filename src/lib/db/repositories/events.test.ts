import { describe, expect, it, vi } from "vitest";
import type { NeonSqlClient } from "@/lib/db/client";
import {
  createEvent,
  deleteEvent,
  getDeletedEventSlugs,
  getEventBySlug,
  getEvents,
  mapEventRow,
  slugifyEventTitle,
  updateEvent,
} from "./events";

function createMockSql(handler: (query: string, values: unknown[]) => unknown[]) {
  const fn = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("$");
    return handler(query, values);
  });
  return fn as unknown as NeonSqlClient;
}

const sampleRow: Record<string, unknown> = {
  id: "evt-1",
  slug: "cloud-study-jam",
  title: "Cloud Study Jam",
  starts_at: "2026-12-25T10:00:00+05:30",
  ends_at: "2026-12-25T16:00:00+05:30",
  timezone: "Asia/Kolkata",
  format: "in-person",
  location: "VCET Auditorium",
  topics: ["cloud"],
  summary: "Hands-on Google Cloud session",
  cancelled: false,
  price_note: "Free event",
  capacity: 100,
  is_registration_open: true,
  require_approval: false,
};

describe("Events Repository (Reference Pattern)", () => {
  it("slugifies event titles cleanly", () => {
    expect(slugifyEventTitle("Cloud Study Jam 2026!")).toBe("cloud-study-jam-2026");
    expect(slugifyEventTitle("  AI / ML & Agents  ")).toBe("ai-ml-agents");
  });

  it("maps snake_case SQL rows to ChapterEvent objects", () => {
    const event = mapEventRow(sampleRow);
    expect(event.slug).toBe("cloud-study-jam");
    expect(event.startsAt).toBe("2026-12-25T10:00:00+05:30");
    expect(event.isRegistrationOpen).toBe(true);
    expect(event.capacity).toBe(100);
  });

  it("returns null or NEON_NOT_CONFIGURED gracefully when sqlClient is null", async () => {
    expect(await getEvents(null)).toBeNull();
    expect(await getEventBySlug("cloud-study-jam", null)).toBeNull();
    expect(await getDeletedEventSlugs(null)).toEqual([]);
    expect(await updateEvent("cloud-study-jam", { title: "New" }, null)).toBeNull();
    expect(await deleteEvent("cloud-study-jam", null)).toBeNull();
    expect(
      await createEvent(
        {
          title: "Cloud Study Jam",
          startsAt: "2026-12-25T10:00:00+05:30",
          format: "in-person",
          topics: ["cloud"],
        },
        null
      )
    ).toEqual({ success: false, error: "NEON_NOT_CONFIGURED" });
  });

  it("lists events, fetches by slug, and returns deleted slugs", async () => {
    const sql = createMockSql((query) => {
      if (query.includes("deleted_at IS NOT NULL")) {
        return [{ slug: "old-event" }];
      }
      if (query.includes("WHERE slug =")) {
        return [sampleRow];
      }
      return [sampleRow];
    });

    const events = await getEvents(sql);
    expect(events).toHaveLength(1);
    expect(events?.[0].slug).toBe("cloud-study-jam");

    const single = await getEventBySlug("cloud-study-jam", sql);
    expect(single?.title).toBe("Cloud Study Jam");

    const deleted = await getDeletedEventSlugs(sql);
    expect(deleted).toEqual(["old-event"]);
  });

  it("rejects duplicate slug and invalid title on createEvent", async () => {
    const dupSql = createMockSql(() => [{ slug: "cloud-study-jam" }]);
    const dupRes = await createEvent(
      {
        title: "Cloud Study Jam",
        startsAt: "2026-12-25T10:00:00+05:30",
        format: "in-person",
        topics: ["cloud"],
      },
      dupSql
    );
    expect(dupRes.success).toBe(false);
    expect(dupRes.error).toContain("already exists");

    const emptySql = createMockSql(() => []);
    const invalidRes = await createEvent(
      {
        title: "!!!",
        startsAt: "2026-12-25T10:00:00+05:30",
        format: "in-person",
        topics: ["cloud"],
      },
      emptySql
    );
    expect(invalidRes.success).toBe(false);
  });

  it("creates, updates, and deletes events cleanly", async () => {
    const sql = createMockSql((query, values) => {
      if (query.includes("SELECT slug FROM public.events WHERE slug =")) return [];
      if (query.includes("INSERT INTO public.events")) return [sampleRow];
      if (query.includes("SELECT * FROM public.events WHERE slug =")) return [sampleRow];
      if (query.includes("UPDATE public.events SET")) {
        return [{ ...sampleRow, title: String(values[0]) }];
      }
      if (query.includes("DELETE FROM public.events")) return [{ slug: "cloud-study-jam" }];
      return [];
    });

    const created = await createEvent(
      {
        title: "Cloud Study Jam",
        startsAt: "2026-12-25T10:00:00+05:30",
        format: "in-person",
        topics: ["cloud"],
      },
      sql
    );
    expect(created.success).toBe(true);
    expect(created.event?.slug).toBe("cloud-study-jam");

    const updated = await updateEvent("cloud-study-jam", { title: "Updated Jam" }, sql);
    expect(updated?.success).toBe(true);
    expect(updated?.event?.title).toBe("Updated Jam");

    const deleted = await deleteEvent("cloud-study-jam", sql);
    expect(deleted?.success).toBe(true);
  });

  it("handles DB errors without throwing", async () => {
    const failingSql = vi.fn(async () => {
      throw new Error("connection lost");
    }) as unknown as NeonSqlClient;

    expect(await getEvents(failingSql)).toBeNull();
    expect(await getEventBySlug("cloud-study-jam", failingSql)).toBeNull();
    expect(await getDeletedEventSlugs(failingSql)).toEqual([]);
    const res = await createEvent(
      {
        title: "New Event",
        startsAt: "2026-12-25T10:00:00+05:30",
        format: "in-person",
        topics: ["cloud"],
      },
      failingSql
    );
    expect(res).toEqual({ success: false, error: "connection lost" });
  });
});
