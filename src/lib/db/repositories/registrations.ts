import crypto from "node:crypto";
import { events as defaultEvents } from "@/content/events";
import { revalidateEventCaches } from "@/lib/db/cache";
import { getNeonSql, type NeonSqlClient } from "@/lib/db/client";
import type { CreateRegistrationResult, EventStats } from "@/lib/db/index";
import { createEvent, getEventBySlug } from "@/lib/db/repositories/events";
import { validateAndNormalizeRegistrationInput } from "@/lib/registration-validation";
import type {
  ChapterEvent,
  EventInput,
  RegistrationInput,
  RegistrationRecord,
  RegistrationStatus,
  RegistrationUpdateInput,
} from "@/types";

export interface PaginatedRegistrationsResult {
  registrations: RegistrationRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: {
    confirmed: number;
    pending: number;
    waitlisted: number;
    removed: number;
    all: number;
  };
}

function asIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function buildEventReferenceId(
  eventSlug: string,
  seq: number,
  randomOverride = false
): string {
  const numericPart = randomOverride
    ? String(crypto.randomInt(1000, 10000))
    : String(seq).padStart(4, "0");

  if (eventSlug === "dev-to-cloud" || eventSlug === "devcraft-2025") {
    return `GDG-VCET-2026-${numericPart}`;
  }

  const alnum = eventSlug.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const slugPrefix = (alnum + "EVNT").slice(0, 4);
  const hashNum = parseInt(
    crypto.createHash("sha256").update(eventSlug).digest("hex").slice(0, 6),
    16
  );
  const hashSuffix = (hashNum % 1296).toString(36).padStart(2, "0").toUpperCase();
  const eventCode = `${slugPrefix}${hashSuffix}`;

  return `GDG-${eventCode}-2026-${numericPart}`;
}

export function mapRegistrationRow(row: Record<string, unknown>): RegistrationRecord {
  const daysRaw = Array.isArray(row.checked_in_days) ? row.checked_in_days : [];
  const checkedInDays = daysRaw.map(Number).filter((n) => Number.isInteger(n) && n >= 1);
  return {
    id: String(row.id),
    eventSlug: String(row.event_slug),
    referenceId: String(row.reference_id),
    fullName: String(row.full_name),
    email: String(row.email),
    phone: String(row.phone || ""),
    college: String(row.college || ""),
    department: String(row.department || ""),
    yearOfStudy: String(row.year_of_study || ""),
    track: String(row.track || ""),
    experienceLevel: String(row.experience_level || ""),
    portfolioUrl: row.portfolio_url ? String(row.portfolio_url) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    status: (row.status as RegistrationStatus) || "confirmed",
    reviewedAt: row.reviewed_at ? asIsoString(row.reviewed_at) : undefined,
    checkedIn: Boolean(row.checked_in),
    checkedInAt: row.checked_in_at ? asIsoString(row.checked_in_at) : undefined,
    checkedInDays,
    checkIns:
      row.check_ins && typeof row.check_ins === "object"
        ? (row.check_ins as Record<number, string>)
        : undefined,
    createdAt: asIsoString(row.created_at),
  };
}

export async function getPublicEventStats(
  slug: string,
  preloadedEvent?: ChapterEvent | null,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<EventStats | null> {
  if (!sqlClient) return null;

  try {
    const event = preloadedEvent ?? (await getEventBySlug(slug, sqlClient));
    const defMatch = defaultEvents.find((e) => e.slug === slug);
    const baseCap = event?.capacity ?? event?.workshop?.capacity ?? defMatch?.capacity ?? 120;
    const isOpen = event?.isRegistrationOpen ?? true;

    const countRows = await sqlClient`
      SELECT
        COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_count,
        COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
        COUNT(*) FILTER (WHERE status = 'confirmed' AND checked_in = true)::int AS checked_in_count
      FROM public.registrations
      WHERE event_slug = ${slug}
    `;
    const c = (countRows[0] as Record<string, unknown>) || {};
    const totalRegistered = Number(c.confirmed_count ?? 0);
    const pendingCount = Number(c.pending_count ?? 0);
    const checkedInCount = Number(c.checked_in_count ?? 0);

    const capacity =
      slug === "dev-to-cloud"
        ? Math.max(135, baseCap)
        : baseCap === 120 && totalRegistered >= baseCap
          ? Math.max(baseCap, 135)
          : baseCap;

    return {
      totalRegistered,
      pendingCount,
      capacity,
      remaining: Math.max(0, capacity - totalRegistered),
      percentFilled: capacity > 0 ? Math.min(100, Math.round((totalRegistered / capacity) * 100)) : 0,
      isOpen: isOpen && totalRegistered < capacity,
      isRegistrationOpen: isOpen,
      checkedInCount,
      trackCounts: {},
      yearCounts: {},
      departmentCounts: {},
    };
  } catch {
    return null;
  }
}

export async function getEventStats(
  slug: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<EventStats | null> {
  if (!sqlClient) return null;

  try {
    const base = await getPublicEventStats(slug, undefined, sqlClient);
    if (!base) return null;

    const [trackRows, yearRows, deptRows] = await Promise.all([
      sqlClient`SELECT track, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY track`,
      sqlClient`SELECT year_of_study, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY year_of_study`,
      sqlClient`SELECT department, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY department`,
    ]);

    const trackCounts: Record<string, number> = {};
    for (const r of trackRows) trackCounts[String(r.track || "General")] = Number(r.cnt);
    const yearCounts: Record<string, number> = {};
    for (const r of yearRows) yearCounts[String(r.year_of_study || "Other")] = Number(r.cnt);
    const departmentCounts: Record<string, number> = {};
    for (const r of deptRows) departmentCounts[String(r.department || "Other")] = Number(r.cnt);

    return { ...base, trackCounts, yearCounts, departmentCounts };
  } catch {
    return null;
  }
}

export async function getRegistrations(
  eventSlug: string,
  options?: { status?: string; track?: string; checkedIn?: string; search?: string },
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<RegistrationRecord[] | null> {
  if (!sqlClient) return null;

  try {
    const rows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug}
      ORDER BY created_at DESC
    `;
    let list = rows.map((r) => mapRegistrationRow(r as Record<string, unknown>));

    if (options?.status && options.status !== "all") {
      list = list.filter((r) => r.status === options.status);
    }
    if (options?.track && options.track !== "all") {
      list = list.filter((r) => r.track === options.track);
    }
    if (options?.checkedIn === "true") {
      list = list.filter((r) => r.checkedIn);
    } else if (options?.checkedIn === "false") {
      list = list.filter((r) => !r.checkedIn);
    }
    if (options?.search) {
      const q = options.search.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          r.email.toLowerCase().includes(q) ||
          r.referenceId.toLowerCase().includes(q)
      );
    }

    return list;
  } catch {
    return null;
  }
}

export async function getRegistrationsPaginated(
  eventSlug: string,
  options: {
    page?: number;
    pageSize?: number;
    status?: string;
    track?: string;
    checkedIn?: string;
    search?: string;
    department?: string;
    yearOfStudy?: string;
  } = {},
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<PaginatedRegistrationsResult | null> {
  const fullEventRegs = await getRegistrations(eventSlug, undefined, sqlClient);
  if (!fullEventRegs) return null;

  let filtered = fullEventRegs;
  if (options.status && options.status !== "all") {
    filtered = filtered.filter((r) => r.status === options.status);
  }
  if (options.track && options.track !== "all") {
    filtered = filtered.filter((r) => r.track === options.track);
  }
  if (options.checkedIn === "true") {
    filtered = filtered.filter((r) => r.checkedIn);
  } else if (options.checkedIn === "false") {
    filtered = filtered.filter((r) => !r.checkedIn);
  }
  if (options.search) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.referenceId.toLowerCase().includes(q)
    );
  }
  if (options.department && options.department !== "all") {
    filtered = filtered.filter((r) => r.department === options.department);
  }
  if (options.yearOfStudy && options.yearOfStudy !== "all") {
    filtered = filtered.filter((r) => r.yearOfStudy === options.yearOfStudy);
  }

  const pageSize = Math.min(2000, Math.max(1, options.pageSize || 50));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, options.page || 1));
  const start = (page - 1) * pageSize;

  return {
    registrations: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    counts: {
      confirmed: fullEventRegs.filter((r) => !r.status || r.status === "confirmed").length,
      pending: fullEventRegs.filter((r) => r.status === "pending").length,
      waitlisted: fullEventRegs.filter((r) => r.status === "waitlisted").length,
      removed: fullEventRegs.filter((r) => r.status === "cancelled" || r.status === "declined").length,
      all: fullEventRegs.length,
    },
  };
}

export async function createRegistration(
  eventSlug: string,
  input: RegistrationInput,
  options?: { forceConfirmed?: boolean },
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<CreateRegistrationResult | null> {
  if (!sqlClient) return null;

  const validated = validateAndNormalizeRegistrationInput(input);
  if (!validated.valid) {
    return { success: false, error: "INVALID_INPUT", message: validated.message };
  }

  const d = validated.data;

  try {
    let event = await getEventBySlug(eventSlug, sqlClient);
    const defMatch = defaultEvents.find((e) => e.slug === eventSlug);
    if (!event) {
      if (!defMatch) {
        return { success: false, error: "EVENT_NOT_FOUND", message: "Event not found." };
      }
      await createEvent(defMatch as EventInput, sqlClient);
      event = await getEventBySlug(eventSlug, sqlClient);
    }

    if (event && event.isRegistrationOpen === false) {
      return {
        success: false,
        error: "REGISTRATION_CLOSED",
        message: "Registration for this event is currently closed.",
      };
    }

    const requireApproval = Boolean(
      event?.requireApproval ||
        defMatch?.requireApproval ||
        defMatch?.workshop?.registrationConfig?.requireApproval
    );
    const isPending = requireApproval && !options?.forceConfirmed;
    const baseCap = event?.capacity ?? defMatch?.capacity ?? 120;
    const initialStatus: RegistrationStatus = isPending ? "pending" : "confirmed";

    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const useRandomRef = isPending || attempt > 0;
      const candidateSeqRow = await sqlClient`
        SELECT
          COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_count,
          COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count
        FROM public.registrations
        WHERE event_slug = ${eventSlug}
      `;
      const preConfirmed = Number(candidateSeqRow[0]?.confirmed_count ?? 0);
      const prePending = Number(candidateSeqRow[0]?.pending_count ?? 0);
      const nextSeq = isPending ? preConfirmed + prePending + 1 : preConfirmed + 1;
      const referenceId = buildEventReferenceId(eventSlug, nextSeq, useRandomRef);

      const [, atomicRows] = await sqlClient.transaction([
        sqlClient`SELECT pg_advisory_xact_lock(hashtext(${eventSlug}))`,
        sqlClient`
          WITH counts AS (
            SELECT
              COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_count,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
              EXISTS (
                SELECT 1 FROM public.registrations
                WHERE event_slug = ${eventSlug}
                  AND LOWER(email) = ${d.email}
                  AND status NOT IN ('cancelled', 'declined')
              ) AS duplicate_exists,
              (
                SELECT status FROM public.registrations
                WHERE event_slug = ${eventSlug}
                  AND LOWER(email) = ${d.email}
                  AND status NOT IN ('cancelled', 'declined')
                LIMIT 1
              ) AS duplicate_status
            FROM public.registrations
            WHERE event_slug = ${eventSlug}
          ),
          cap AS (
            SELECT CASE
              WHEN ${eventSlug} = 'dev-to-cloud' THEN GREATEST(135, ${baseCap}::int)
              WHEN ${baseCap}::int = 120 AND counts.confirmed_count >= ${baseCap}::int THEN GREATEST(${baseCap}::int, 135)
              ELSE ${baseCap}::int
            END AS effective_cap
            FROM counts
          ),
          inserted AS (
            INSERT INTO public.registrations (
              event_slug, reference_id, full_name, email, phone, college,
              department, year_of_study, track, experience_level, portfolio_url,
              notes, status, checked_in
            )
            SELECT
              ${eventSlug}, ${referenceId}, ${d.fullName}, ${d.email}, ${d.phone}, ${d.college},
              ${d.department}, ${d.yearOfStudy}, ${d.track}, ${d.experienceLevel},
              ${d.portfolioUrl || null}, ${d.notes || null}, ${initialStatus}, false
            FROM counts, cap
            WHERE NOT counts.duplicate_exists
              AND (${isPending} OR counts.confirmed_count < cap.effective_cap)
            ON CONFLICT (reference_id) DO NOTHING
            RETURNING *
          )
          SELECT
            counts.duplicate_exists,
            counts.duplicate_status,
            counts.confirmed_count,
            cap.effective_cap,
            (SELECT to_jsonb(inserted.*) FROM inserted LIMIT 1) AS inserted_row
          FROM counts, cap
        `,
      ]);

      const resultRow = (atomicRows?.[0] ?? {}) as Record<string, unknown>;
      if (resultRow.duplicate_exists) {
        const st = String(resultRow.duplicate_status ?? "");
        return {
          success: false,
          error: "DUPLICATE_EMAIL",
          message:
            st === "pending"
              ? "An application with this email is already pending host review."
              : "This email is already registered for this event.",
        };
      }

      const confirmedCount = Number(resultRow.confirmed_count ?? 0);
      const effectiveCap = Number(resultRow.effective_cap ?? baseCap);
      if (!isPending && confirmedCount >= effectiveCap) {
        return {
          success: false,
          error: "CAPACITY_FULL",
          message: `Workshop capacity has been reached (${confirmedCount}/${effectiveCap} seats reserved).`,
        };
      }

      if (resultRow.inserted_row) {
        revalidateEventCaches(eventSlug);
        return {
          success: true,
          registration: mapRegistrationRow(resultRow.inserted_row as Record<string, unknown>),
        };
      }
    }

    return {
      success: false,
      error: "CAPACITY_FULL",
      message: "Could not allocate a unique reference ID. Please retry.",
    };
  } catch (err) {
    return { success: false, error: "INVALID_INPUT", message: (err as Error).message };
  }
}

export async function getRegistrationByReference(
  referenceId: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<RegistrationRecord | null> {
  if (!sqlClient) return null;
  try {
    const rows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    return rows[0] ? mapRegistrationRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function cancelRegistration(
  referenceId: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<boolean> {
  if (!sqlClient) return false;
  try {
    const rows = await sqlClient`
      UPDATE public.registrations SET status = 'cancelled'
      WHERE UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      RETURNING event_slug
    `;
    if (rows[0]?.event_slug) revalidateEventCaches(String(rows[0].event_slug));
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function deleteRegistration(
  referenceId: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<boolean> {
  if (!sqlClient) return false;
  try {
    const rows = await sqlClient`
      DELETE FROM public.registrations
      WHERE UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      RETURNING event_slug
    `;
    if (rows[0]?.event_slug) revalidateEventCaches(String(rows[0].event_slug));
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function updateRegistration(
  eventSlug: string,
  referenceId: string,
  updates: RegistrationUpdateInput,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  if (!sqlClient) return null;

  try {
    const existingRows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug} AND UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    if (existingRows.length === 0) {
      return { success: false, message: "Registration record not found." };
    }
    const cur = mapRegistrationRow(existingRows[0] as Record<string, unknown>);

    const rows = await sqlClient`
      UPDATE public.registrations SET
        full_name = ${updates.fullName ?? cur.fullName},
        email = ${updates.email ? updates.email.trim().toLowerCase() : cur.email},
        phone = ${updates.phone ?? cur.phone},
        college = ${updates.college ?? cur.college},
        department = ${updates.department ?? cur.department},
        year_of_study = ${updates.yearOfStudy ?? cur.yearOfStudy},
        track = ${updates.track ?? cur.track},
        experience_level = ${updates.experienceLevel ?? cur.experienceLevel},
        portfolio_url = ${updates.portfolioUrl !== undefined ? updates.portfolioUrl || null : cur.portfolioUrl || null},
        notes = ${updates.notes !== undefined ? updates.notes || null : cur.notes || null},
        status = ${updates.status ?? cur.status}
      WHERE id = ${cur.id}
      RETURNING *
    `;

    revalidateEventCaches(eventSlug);
    return {
      success: true,
      message: "Registration updated.",
      registration: mapRegistrationRow(rows[0] as Record<string, unknown>),
    };
  } catch (err) {
    return { success: false, message: (err as Error).message };
  }
}

export async function reviewRegistration(
  eventSlug: string,
  referenceId: string,
  decision: "approve" | "decline" | "waitlist",
  options?: { force?: boolean },
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<{
  success: boolean;
  message: string;
  code?: "CAPACITY_FULL" | "NOT_FOUND";
  previousStatus?: RegistrationStatus;
  registration?: RegistrationRecord;
} | null> {
  if (!sqlClient) return null;

  try {
    const existingRows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug} AND UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    if (existingRows.length === 0) {
      return { success: false, code: "NOT_FOUND", message: "Registration not found." };
    }

    const cur = mapRegistrationRow(existingRows[0] as Record<string, unknown>);
    const nextStatus: RegistrationStatus =
      decision === "approve" ? "confirmed" : decision === "decline" ? "declined" : "waitlisted";

    if (decision === "approve" && cur.status !== "confirmed" && !options?.force) {
      const stats = await getPublicEventStats(eventSlug, undefined, sqlClient);
      if (stats && stats.totalRegistered >= stats.capacity) {
        return {
          success: false,
          code: "CAPACITY_FULL",
          message: `Capacity reached (${stats.totalRegistered}/${stats.capacity}).`,
        };
      }
    }

    const rows = await sqlClient`
      UPDATE public.registrations
      SET status = ${nextStatus}, reviewed_at = now()
      WHERE id = ${cur.id}
      RETURNING *
    `;

    revalidateEventCaches(eventSlug);
    return {
      success: true,
      message: `Registration ${nextStatus}.`,
      previousStatus: cur.status,
      registration: mapRegistrationRow(rows[0] as Record<string, unknown>),
    };
  } catch (err) {
    return { success: false, message: (err as Error).message };
  }
}

export async function checkInAttendee(
  eventSlug: string,
  referenceId: string,
  day?: number,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  if (!sqlClient) return null;

  try {
    const rows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug} AND UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    if (rows.length === 0) {
      return { success: false, message: "Pass reference was not found for this event." };
    }

    const cur = mapRegistrationRow(rows[0] as Record<string, unknown>);
    if (cur.status !== "confirmed") {
      return {
        success: false,
        message: `Registration status is "${cur.status}" and cannot be checked in.`,
        registration: cur,
      };
    }

    const existingDays = cur.checkedInDays || (cur.checkedIn ? [1] : []);
    const targetDay = day ?? ([1, 2, 3, 4].find((d) => !existingDays.includes(d)) ?? 1);
    if (existingDays.includes(targetDay)) {
      return {
        success: false,
        message: `${cur.fullName} is ALREADY checked in for Day ${targetDay}.`,
        registration: cur,
      };
    }

    const nextDays = Array.from(new Set([...existingDays, targetDay])).sort((a, b) => a - b);
    const nextCheckIns: Record<number, string> = {
      ...(cur.checkIns || {}),
      [targetDay]: new Date().toISOString(),
    };

    const updated = await sqlClient`
      UPDATE public.registrations SET
        checked_in = true,
        checked_in_at = COALESCE(checked_in_at, now()),
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE id = ${cur.id}
      RETURNING *
    `;

    revalidateEventCaches(eventSlug);
    return {
      success: true,
      message: `Checked in ${cur.fullName} for Day ${targetDay}!`,
      registration: mapRegistrationRow(updated[0] as Record<string, unknown>),
    };
  } catch (err) {
    return { success: false, message: (err as Error).message };
  }
}

export async function revokeCheckInAttendee(
  eventSlug: string,
  referenceId: string,
  day: number,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  if (!sqlClient) return null;

  try {
    const rows = await sqlClient`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug} AND UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    if (rows.length === 0) {
      return { success: false, message: "Pass reference was not found for this event." };
    }

    const cur = mapRegistrationRow(rows[0] as Record<string, unknown>);
    const nextDays = (cur.checkedInDays || []).filter((d) => d !== day);
    const nextCheckIns: Record<number, string> = { ...(cur.checkIns || {}) };
    delete nextCheckIns[day];

    const updated = await sqlClient`
      UPDATE public.registrations SET
        checked_in = ${nextDays.length > 0},
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE id = ${cur.id}
      RETURNING *
    `;

    revalidateEventCaches(eventSlug);
    return {
      success: true,
      message: `Revoked Day ${day} check-in for ${cur.fullName}.`,
      registration: mapRegistrationRow(updated[0] as Record<string, unknown>),
    };
  } catch (err) {
    return { success: false, message: (err as Error).message };
  }
}