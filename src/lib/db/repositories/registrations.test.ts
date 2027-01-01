import { describe, expect, it, vi } from "vitest";
import type { NeonSqlClient } from "@/lib/db/client";
import {
  checkInAttendee,
  createRegistration,
  getRegistrations,
  getRegistrationsPaginated,
  mapRegistrationRow,
  revokeCheckInAttendee,
} from "./registrations";

function createMockSql(
  handler: (query: string, values: unknown[]) => unknown[],
  txHandler?: (queries: unknown[]) => unknown[][]
) {
  const transaction = vi.fn(async (queries: unknown) => {
    if (txHandler && Array.isArray(queries)) return txHandler(queries);
    return [[], []];
  });

  const fn = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("$");
    return handler(query, values);
  });

  const sql = Object.assign(fn, { transaction }) as unknown as NeonSqlClient;
  return Object.assign(sql, { transactionMock: transaction });
}

const baseRow: Record<string, unknown> = {
  id: "reg-1",
  event_slug: "cloud-study-jam",
  reference_id: "GDG-CLOU01-2026-0001",
  full_name: "Alice Sharma",
  email: "alice@vcet.edu.in",
  phone: "9876543210",
  college: "VCET",
  department: "Computer Engg",
  year_of_study: "2nd Year",
  track: "Cloud",
  experience_level: "Beginner",
  status: "confirmed",
  checked_in: false,
  checked_in_days: [],
  check_ins: {},
  created_at: "2026-12-20T10:00:00.000Z",
};

const eventRow: Record<string, unknown> = {
  id: "evt-1",
  slug: "cloud-study-jam",
  title: "Cloud Study Jam",
  starts_at: "2026-12-25T10:00:00+05:30",
  capacity: 100,
  is_registration_open: true,
  require_approval: false,
};

describe("Registrations Repository", () => {
  it("maps snake_case rows to RegistrationRecord", () => {
    const rec = mapRegistrationRow({
      ...baseRow,
      checked_in: true,
      checked_in_days: [1, 2],
      check_ins: { 1: "2026-12-25T10:00:00.000Z" },
    });
    expect(rec.referenceId).toBe("GDG-CLOU01-2026-0001");
    expect(rec.checkedInDays).toEqual([1, 2]);
    expect(rec.checkedIn).toBe(true);
  });

  it("filters and paginates registrations cleanly", async () => {
    const rows = [
      baseRow,
      {
        ...baseRow,
        id: "reg-2",
        reference_id: "GDG-CLOU01-2026-0002",
        full_name: "Bob Verma",
        email: "bob@vcet.edu.in",
        track: "AI",
        status: "pending",
        checked_in: true,
        checked_in_days: [1],
      },
    ];
    const sql = createMockSql(() => rows);

    const filtered = await getRegistrations(
      "cloud-study-jam",
      { status: "pending", track: "AI", checkedIn: "true", search: "bob" },
      sql
    );
    expect(filtered).toHaveLength(1);
    expect(filtered?.[0].fullName).toBe("Bob Verma");

    const page = await getRegistrationsPaginated(
      "cloud-study-jam",
      { page: 1, pageSize: 1, status: "all" },
      sql
    );
    expect(page?.registrations).toHaveLength(1);
    expect(page?.total).toBe(2);
    expect(page?.totalPages).toBe(2);
    expect(page?.counts.confirmed).toBe(1);
    expect(page?.counts.pending).toBe(1);
  });

  it("returns DUPLICATE_EMAIL when atomic transaction reports duplicate_exists", async () => {
    const sql = createMockSql(
      (query) => {
        if (query.includes("FROM public.events")) return [eventRow];
        return [{ confirmed_count: 1, pending_count: 0 }];
      },
      () => [
        [],
        [
          {
            duplicate_exists: true,
            duplicate_status: "confirmed",
            confirmed_count: 1,
            effective_cap: 100,
            inserted_row: null,
          },
        ],
      ]
    );

    const res = await createRegistration(
      "cloud-study-jam",
      {
        fullName: "Alice Sharma",
        email: "alice@vcet.edu.in",
        phone: "9876543210",
        college: "VCET",
        department: "Computer Engg",
        yearOfStudy: "2nd Year",
        track: "Cloud",
        experienceLevel: "Beginner",
        agreedToCoc: true,
      },
      undefined,
      sql
    );

    expect(res).not.toBeNull();
    expect(res?.success).toBe(false);
    if (res && !res.success) {
      expect(res.error).toBe("DUPLICATE_EMAIL");
    }
    expect(sql.transactionMock).toHaveBeenCalledTimes(1);
  });

  it("updates and revokes check-in days cleanly", async () => {
    let currentRow: Record<string, unknown> = { ...baseRow };
    const sql = createMockSql((query, values) => {
      if (query.includes("UPDATE public.registrations SET")) {
        const isCheckIn = query.includes("checked_in_at");
        currentRow = {
          ...currentRow,
          checked_in: isCheckIn ? true : Boolean(values[0]),
          checked_in_days: JSON.parse(String(isCheckIn ? values[0] : values[1])),
        };
        return [currentRow];
      }
      return [currentRow];
    });

    const checked = await checkInAttendee("cloud-study-jam", "GDG-CLOU01-2026-0001", 1, sql);
    expect(checked?.success).toBe(true);
    expect(checked?.registration?.checkedInDays).toEqual([1]);

    const revoked = await revokeCheckInAttendee("cloud-study-jam", "GDG-CLOU01-2026-0001", 1, sql);
    expect(revoked?.success).toBe(true);
    expect(revoked?.registration?.checkedInDays).toEqual([]);
  });
});