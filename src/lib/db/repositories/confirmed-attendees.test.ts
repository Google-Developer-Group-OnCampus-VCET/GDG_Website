import { describe, expect, it, vi } from "vitest";
import type { NeonSqlClient } from "@/lib/db/client";
import {
  checkInConfirmedAttendee,
  createConfirmedAttendee,
  deleteConfirmedAttendee,
  getConfirmedAttendeeByRef,
  getConfirmedAttendees,
  mapConfirmedAttendeeRow,
  revokeCheckInConfirmedAttendee,
  updateConfirmedAttendee,
  upsertConfirmedAttendees,
} from "./confirmed-attendees";

function createMockSql(handler: (query: string, values: unknown[]) => unknown[]) {
  const fn = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("$");
    return handler(query, values);
  });
  return fn as unknown as NeonSqlClient;
}

const attendeeRow: Record<string, unknown> = {
  id: "att-1",
  sr_no: 1,
  event_slug: "test-event",
  registration_id: "L-2026-ZTH-001",
  full_name: "Priya Nair",
  email: "priya@vcet.edu.in",
  phone: "9876543210",
  college: "VCET",
  department: "Computer Engg",
  year_of_study: "2nd Year",
  track: "4-Day All-Access",
  experience_level: "Intermediate",
  confirmation_source: "Walk-in Desk",
  registration_source: "Desk Registration",
  confirmation_date: "2026-12-20",
  status: "confirmed",
  checked_in: false,
  checked_in_days: [],
  check_ins: {},
  created_at: "2026-12-20T10:00:00.000Z",
};

describe("Confirmed Attendees Repository", () => {
  it("maps snake_case SQL rows to ConfirmedAttendeeRecord", () => {
    const rec = mapConfirmedAttendeeRow({
      ...attendeeRow,
      checked_in_days: [1, 3],
      check_ins: { 1: "2026-12-20T10:00:00.000Z" },
    });
    expect(rec.registrationId).toBe("L-2026-ZTH-001");
    expect(rec.checkedIn).toBe(true);
    expect(rec.checkedInDays).toEqual([1, 3]);
    expect(rec.checkIns).toEqual({ 1: "2026-12-20T10:00:00.000Z" });
  });

  it("returns null gracefully when sqlClient is null", async () => {
    expect(await getConfirmedAttendees("null-test-event", null)).toBeNull();
    expect(await getConfirmedAttendeeByRef("null-test-event", "L-2026-ZTH-001", null)).toBeNull();
    expect(
      await createConfirmedAttendee(
        "null-test-event",
        { fullName: "Priya Nair", email: "priya@vcet.edu.in" },
        null
      )
    ).toBeNull();
    expect(await deleteConfirmedAttendee("null-test-event", "L-2026-ZTH-001", null)).toBe(false);
    expect(await upsertConfirmedAttendees([], null)).toBe(0);
  });

  it("returns null on duplicate registration_id via ON CONFLICT DO NOTHING", async () => {
    const sql = createMockSql((query) => {
      if (query.includes("MAX(sr_no)")) return [{ max_sr: 1 }];
      if (query.includes("INSERT INTO public.confirmed_attendees")) return [];
      return [];
    });

    const created = await createConfirmedAttendee(
      "dup-test-event",
      {
        fullName: "Priya Nair",
        email: "priya@vcet.edu.in",
        registrationId: "L-2026-ZTH-001",
      },
      sql
    );
    expect(created).toBeNull();
  });

  it("fetches, checks in, revokes check-in, updates, and deletes attendees", async () => {
    let row: Record<string, unknown> = { ...attendeeRow };
    const sql = createMockSql((query, values) => {
      if (
        query.includes("SELECT * FROM public.confirmed_attendees") &&
        query.includes("UPPER(registration_id)")
      ) {
        return [row];
      }
      if (query.includes("SELECT * FROM public.confirmed_attendees")) {
        return [row];
      }
      if (query.includes("UPDATE public.confirmed_attendees SET")) {
        if (query.includes("checked_in = true")) {
          row = {
            ...row,
            checked_in: true,
            checked_in_days: JSON.parse(String(values[0])),
          };
        } else if (query.includes("full_name =")) {
          row = {
            ...row,
            full_name: String(values[0]),
            track: String(values[6]),
          };
        } else {
          row = {
            ...row,
            checked_in: Boolean(values[0]),
            checked_in_days: JSON.parse(String(values[1])),
          };
        }
        return [row];
      }
      if (query.includes("DELETE FROM public.confirmed_attendees")) {
        return [{ id: "att-1" }];
      }
      return [];
    });

    const fetched = await getConfirmedAttendeeByRef("test-event", "L-2026-ZTH-001", sql);
    expect(fetched?.fullName).toBe("Priya Nair");

    const checked = await checkInConfirmedAttendee("test-event", "L-2026-ZTH-001", 2, sql);
    expect(checked?.checkedIn).toBe(true);
    expect(checked?.checkedInDays).toEqual([2]);

    const revoked = await revokeCheckInConfirmedAttendee("test-event", "L-2026-ZTH-001", 2, sql);
    expect(revoked?.checkedIn).toBe(false);
    expect(revoked?.checkedInDays).toEqual([]);

    const updated = await updateConfirmedAttendee(
      "test-event",
      "L-2026-ZTH-001",
      { fullName: "Priya S. Nair", track: "Cloud" },
      sql
    );
    expect(updated?.fullName).toBe("Priya S. Nair");
    expect(updated?.track).toBe("Cloud");

    const deleted = await deleteConfirmedAttendee("test-event", "L-2026-ZTH-001", sql);
    expect(deleted).toBe(true);
  });
});