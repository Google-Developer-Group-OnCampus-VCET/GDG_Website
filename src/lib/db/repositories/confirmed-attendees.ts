import { getCached, invalidateCache, setCached } from "@/lib/db/cache";
import { getNeonSql, type NeonSqlClient } from "@/lib/db/client";
import type { ConfirmedAttendeeRecord } from "@/types";

export interface ConfirmedAttendeesMeta {
  version: number;
  checkedInCount: number;
  dailyCheckedInCounts: Record<number, number>;
  updatedAt: string;
}

export interface CreateConfirmedAttendeeInput {
  fullName: string;
  email: string;
  phone?: string;
  college?: string;
  department?: string;
  yearOfStudy?: string;
  track?: string;
  experienceLevel?: string;
  portfolioUrl?: string;
  confirmationSource?: string;
  registrationSource?: string;
  notes?: string;
  checkedInDays?: number[];
  checkedIn?: boolean;
  registrationId?: string;
  srNo?: number;
}

function asIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function mapConfirmedAttendeeRow(row: Record<string, unknown>): ConfirmedAttendeeRecord {
  const daysRaw = Array.isArray(row.checked_in_days) ? row.checked_in_days : [];
  const checkedInDays = daysRaw.map(Number).filter((n) => Number.isInteger(n) && n >= 1);
  return {
    id: String(row.id),
    srNo: Number(row.sr_no || 0),
    eventSlug: String(row.event_slug),
    registrationId: String(row.registration_id),
    fullName: String(row.full_name),
    email: String(row.email),
    phone: String(row.phone || ""),
    college: String(row.college || ""),
    department: String(row.department || ""),
    yearOfStudy: String(row.year_of_study || ""),
    track: String(row.track || ""),
    experienceLevel: String(row.experience_level || ""),
    portfolioUrl: row.portfolio_url ? String(row.portfolio_url) : undefined,
    confirmationSource: row.confirmation_source ? String(row.confirmation_source) : "GDG Website",
    registrationSource: row.registration_source ? String(row.registration_source) : "GDG Website",
    confirmationDate: row.confirmation_date ? String(row.confirmation_date) : "",
    notes: row.notes ? String(row.notes) : undefined,
    status: (row.status as "confirmed" | "cancelled") || "confirmed",
    checkedIn: Boolean(row.checked_in) || checkedInDays.length > 0,
    checkedInAt: row.checked_in_at ? asIsoString(row.checked_in_at) : undefined,
    checkedInDays,
    checkIns:
      row.check_ins && typeof row.check_ins === "object"
        ? (row.check_ins as Record<number, string>)
        : undefined,
    createdAt: asIsoString(row.created_at),
  };
}

export async function getConfirmedAttendeesMeta(
  eventSlug: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeesMeta | null> {
  const cacheKey = `neon:confirmed-meta:${eventSlug}`;
  const cached = getCached<ConfirmedAttendeesMeta>(cacheKey);
  if (cached) return cached;

  if (!sqlClient) return null;

  try {
    const rows = await sqlClient`
      SELECT value FROM public.app_config WHERE key = ${`confirmed_meta:${eventSlug}`} LIMIT 1
    `;
    if (rows.length === 0) return null;
    const d = (rows[0].value as Record<string, unknown>) || {};
    const meta: ConfirmedAttendeesMeta = {
      version: Number(d.version || 1),
      checkedInCount: Number(d.checkedInCount || 0),
      dailyCheckedInCounts: (d.dailyCheckedInCounts as Record<number, number>) || {
        1: 0,
        2: 0,
        3: 0,
        4: 0,
      },
      updatedAt: String(d.updatedAt || ""),
    };
    setCached(cacheKey, meta, 30_000);
    return meta;
  } catch {
    return null;
  }
}

export async function getConfirmedAttendees(
  eventSlug: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord[] | null> {
  const cacheKey = `neon:confirmed-attendees:${eventSlug}`;
  const cached = getCached<ConfirmedAttendeeRecord[]>(cacheKey);
  if (cached) return cached;

  if (!sqlClient) return null;

  try {
    const rows = await sqlClient`
      SELECT * FROM public.confirmed_attendees
      WHERE event_slug = ${eventSlug}
      ORDER BY sr_no ASC
    `;
    const list = rows.map((r) => mapConfirmedAttendeeRow(r as Record<string, unknown>));
    setCached(cacheKey, list, 60_000);
    return list;
  } catch {
    return null;
  }
}

export async function syncConfirmedAttendeesMeta(
  eventSlug: string,
  attendees?: ConfirmedAttendeeRecord[],
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<number> {
  if (!sqlClient) return 1;

  const list = attendees ?? (await getConfirmedAttendees(eventSlug, sqlClient)) ?? [];
  const active = list.filter((a) => (a.status || "confirmed") !== "cancelled");
  let checkedInCount = 0;
  const dailyCheckedInCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };

  for (const a of active) {
    const days = a.checkedInDays || (a.checkedIn ? [1] : []);
    if (days.length > 0 || a.checkedIn) checkedInCount++;
    for (const d of days) {
      dailyCheckedInCounts[d] = (dailyCheckedInCounts[d] || 0) + 1;
    }
  }

  const version = Date.now();
  const meta: ConfirmedAttendeesMeta = {
    version,
    checkedInCount,
    dailyCheckedInCounts,
    updatedAt: new Date(version).toISOString(),
  };

  try {
    await sqlClient`
      INSERT INTO public.app_config (key, value, updated_at)
      VALUES (${`confirmed_meta:${eventSlug}`}, ${JSON.stringify(meta)}::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    `;
    setCached(`neon:confirmed-meta:${eventSlug}`, meta, 30_000);
  } catch {
    // non-fatal
  }
  return version;
}

export async function getConfirmedAttendeeByRef(
  eventSlug: string,
  referenceId: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord | null> {
  if (!sqlClient) return null;
  try {
    const rows = await sqlClient`
      SELECT * FROM public.confirmed_attendees
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function upsertConfirmedAttendees(
  records: ConfirmedAttendeeRecord[],
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<number> {
  if (!sqlClient || records.length === 0) return 0;

  let count = 0;
  for (const r of records) {
    try {
      await sqlClient`
        INSERT INTO public.confirmed_attendees (
          sr_no, event_slug, registration_id, full_name, email, phone,
          college, department, year_of_study, track, experience_level,
          portfolio_url, confirmation_source, registration_source,
          confirmation_date, notes, status, checked_in, checked_in_at,
          checked_in_days, check_ins
        ) VALUES (
          ${r.srNo}, ${r.eventSlug}, ${r.registrationId}, ${r.fullName}, ${r.email}, ${r.phone || ""},
          ${r.college || null}, ${r.department || null}, ${r.yearOfStudy || null}, ${r.track || null},
          ${r.experienceLevel || null}, ${r.portfolioUrl || null},
          ${r.confirmationSource || null}, ${r.registrationSource || null},
          ${r.confirmationDate || null}, ${r.notes || null}, ${r.status || "confirmed"},
          ${Boolean(r.checkedIn)}, ${r.checkedInAt || null},
          ${JSON.stringify(r.checkedInDays || [])}::jsonb,
          ${JSON.stringify(r.checkIns || {})}::jsonb
        )
        ON CONFLICT (event_slug, registration_id) DO NOTHING
      `;
      count++;
    } catch {
      // skip individual conflict
    }
  }
  if (records[0]?.eventSlug) {
    invalidateCache(`neon:confirmed-attendees:${records[0].eventSlug}`);
  }
  return count;
}

export async function checkInConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord | null> {
  if (!sqlClient) return null;

  try {
    const existing = await getConfirmedAttendeeByRef(eventSlug, registrationId, sqlClient);
    if (!existing) return null;

    const nextDays = Array.from(new Set([...(existing.checkedInDays || []), day])).sort((a, b) => a - b);
    const nextCheckIns: Record<number, string> = {
      ...(existing.checkIns || {}),
      [day]: new Date().toISOString(),
    };

    const rows = await sqlClient`
      UPDATE public.confirmed_attendees SET
        checked_in = true,
        checked_in_at = COALESCE(checked_in_at, now()),
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING *
    `;

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncConfirmedAttendeesMeta(eventSlug, undefined, sqlClient);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function revokeCheckInConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord | null> {
  if (!sqlClient) return null;

  try {
    const existing = await getConfirmedAttendeeByRef(eventSlug, registrationId, sqlClient);
    if (!existing) return null;

    const nextDays = (existing.checkedInDays || []).filter((d) => d !== day);
    const nextCheckIns: Record<number, string> = { ...(existing.checkIns || {}) };
    delete nextCheckIns[day];

    const rows = await sqlClient`
      UPDATE public.confirmed_attendees SET
        checked_in = ${nextDays.length > 0},
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING *
    `;

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncConfirmedAttendeesMeta(eventSlug, undefined, sqlClient);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function updateConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  updates: Partial<ConfirmedAttendeeRecord>,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord | null> {
  if (!sqlClient) return null;

  try {
    const cur = await getConfirmedAttendeeByRef(eventSlug, registrationId, sqlClient);
    if (!cur) return null;

    const nextDays = updates.checkedInDays ?? cur.checkedInDays ?? [];
    const rows = await sqlClient`
      UPDATE public.confirmed_attendees SET
        full_name = ${updates.fullName ?? cur.fullName},
        email = ${updates.email ? updates.email.trim().toLowerCase() : cur.email},
        phone = ${updates.phone ?? cur.phone},
        college = ${updates.college ?? cur.college},
        department = ${updates.department ?? cur.department},
        year_of_study = ${updates.yearOfStudy ?? cur.yearOfStudy},
        track = ${updates.track ?? cur.track},
        status = ${updates.status ?? cur.status},
        notes = ${updates.notes !== undefined ? updates.notes || null : cur.notes || null},
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        checked_in = ${nextDays.length > 0}
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING *
    `;

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncConfirmedAttendeesMeta(eventSlug, undefined, sqlClient);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function deleteConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<boolean> {
  if (!sqlClient) return false;

  try {
    const rows = await sqlClient`
      DELETE FROM public.confirmed_attendees
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING id
    `;
    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncConfirmedAttendeesMeta(eventSlug, undefined, sqlClient);
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function createConfirmedAttendee(
  eventSlug: string,
  input: CreateConfirmedAttendeeInput,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ConfirmedAttendeeRecord | null> {
  if (!sqlClient) return null;

  try {
    const maxRows = await sqlClient`
      SELECT COALESCE(MAX(sr_no), 0)::int AS max_sr FROM public.confirmed_attendees WHERE event_slug = ${eventSlug}
    `;
    const srNo = input.srNo ?? Number(maxRows[0]?.max_sr ?? 0) + 1;
    const regId = input.registrationId?.trim() || `L-2026-ZTH-${String(srNo).padStart(3, "0")}`;
    const checkedInDays = input.checkedInDays ?? (input.checkedIn ? [1] : []);

    const rows = await sqlClient`
      INSERT INTO public.confirmed_attendees (
        sr_no, event_slug, registration_id, full_name, email, phone,
        college, department, year_of_study, track, experience_level,
        portfolio_url, confirmation_source, registration_source,
        notes, status, checked_in, checked_in_days
      ) VALUES (
        ${srNo}, ${eventSlug}, ${regId}, ${input.fullName.trim()}, ${input.email.trim().toLowerCase()},
        ${input.phone?.trim() || ""}, ${input.college?.trim() || "VCET"},
        ${input.department?.trim() || "Computer Engg"}, ${input.yearOfStudy?.trim() || "2nd Year"},
        ${input.track?.trim() || "4-Day All-Access"}, ${input.experienceLevel?.trim() || "Intermediate"},
        ${input.portfolioUrl?.trim() || null}, ${input.confirmationSource || "Walk-in Desk"},
        ${input.registrationSource || "Desk Registration"}, ${input.notes?.trim() || null},
        'confirmed', ${checkedInDays.length > 0}, ${JSON.stringify(checkedInDays)}::jsonb
      )
      ON CONFLICT (event_slug, registration_id) DO NOTHING
      RETURNING *
    `;

    if (!rows[0]) {
      return null;
    }

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncConfirmedAttendeesMeta(eventSlug, undefined, sqlClient);
    return mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>);
  } catch {
    return null;
  }
}