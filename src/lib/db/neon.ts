import crypto from "node:crypto";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { events as defaultEvents } from "@/content/events";
import { validateAndNormalizeRegistrationInput } from "@/lib/registration-validation";
import {
  getCached,
  invalidateCache,
  revalidateEventCaches,
  revalidateSiteCaches,
  setCached,
} from "./cache";
import { mergeChapterSettings } from "@/lib/site-defaults";
import type {
  AuditAction,
  AuditActorRole,
  AuditLogEntry,
  ChapterEvent,
  ChapterSettings,
  ConfirmedAttendeeRecord,
  EmailLog,
  EventFormat,
  EventInput,
  EventTopic,
  EventUpdateInput,
  FeedbackRecord,
  RegistrationInput,
  RegistrationRecord,
  RegistrationStatus,
  RegistrationUpdateInput,
  WorkshopDetails,
} from "@/types";
import type { CreateRegistrationResult, EventStats } from "./index";

/**
 * Neon (Serverless PostgreSQL) Database Adapter for GDG on Campus VCET
 */

let _sql: NeonQueryFunction<false, false> | null = null;

export function isNeonConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getNeonSql(): NeonQueryFunction<false, false> | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!_sql) {
    _sql = neon(url);
  }
  return _sql;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

function asIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapEventRow(row: Record<string, unknown>): ChapterEvent {
  return {
    id: String(row.id ?? row.slug),
    slug: String(row.slug),
    title: String(row.title),
    startsAt: String(row.starts_at),
    endsAt: row.ends_at ? String(row.ends_at) : undefined,
    timezone: row.timezone ? String(row.timezone) : "Asia/Kolkata",
    format: (row.format as EventFormat) || "in-person",
    location: row.location ? String(row.location) : undefined,
    topics: Array.isArray(row.topics) ? (row.topics as EventTopic[]) : ["general"],
    summary: row.summary ? String(row.summary) : undefined,
    image: row.image ? String(row.image) : undefined,
    url: row.url ? String(row.url) : undefined,
    registrationUrl: row.registration_url ? String(row.registration_url) : undefined,
    cancelled: Boolean(row.cancelled),
    priceNote: row.price_note ? String(row.price_note) : undefined,
    capacity: typeof row.capacity === "number" ? row.capacity : Number(row.capacity ?? 120),
    isRegistrationOpen: row.is_registration_open !== false,
    requireApproval: Boolean(row.require_approval),
    workshop: (row.workshop as WorkshopDetails) || undefined,
  };
}

function mapRegistrationRow(row: Record<string, unknown>): RegistrationRecord {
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

function mapConfirmedAttendeeRow(row: Record<string, unknown>): ConfirmedAttendeeRecord {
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

// -----------------------------------------------------------------------------
// Events
// -----------------------------------------------------------------------------

export async function createNeonEvent(
  input: EventInput
): Promise<{ success: boolean; event?: ChapterEvent; error?: string }> {
  const sql = getNeonSql();
  if (!sql) return { success: false, error: "NEON_NOT_CONFIGURED" };

  try {
    const slug = slugify(input.slug || input.title);
    if (!slug) return { success: false, error: "Invalid event title or slug" };

    const existing = await sql`SELECT slug FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1`;
    if (existing.length > 0) {
      return { success: false, error: `An event with slug "${slug}" already exists.` };
    }

    const topicsJson = JSON.stringify(input.topics?.length ? input.topics : ["general"]);
    const workshopJson = input.workshop ? JSON.stringify(input.workshop) : null;
    const capacity = Number(input.capacity) || 120;

    const rows = await sql`
      INSERT INTO public.events (
        slug, title, starts_at, ends_at, timezone, format, location,
        topics, summary, image, url, registration_url, cancelled,
        price_note, capacity, is_registration_open, require_approval, workshop
      ) VALUES (
        ${slug}, ${input.title.trim()}, ${input.startsAt}, ${input.endsAt || null},
        ${input.timezone || "Asia/Kolkata"}, ${input.format || "in-person"}, ${input.location || null},
        ${topicsJson}::jsonb, ${input.summary || null}, ${input.image || null}, ${input.url || null},
        ${(input as EventInput & { registrationUrl?: string }).registrationUrl || null}, ${Boolean(input.cancelled)},
        ${input.priceNote || "Free event (Registration required)"}, ${capacity},
        ${input.isRegistrationOpen ?? true}, ${Boolean(input.requireApproval)},
        ${workshopJson}::jsonb
      )
      ON CONFLICT (slug) DO UPDATE SET
        title = EXCLUDED.title,
        starts_at = EXCLUDED.starts_at,
        ends_at = EXCLUDED.ends_at,
        timezone = EXCLUDED.timezone,
        format = EXCLUDED.format,
        location = EXCLUDED.location,
        topics = EXCLUDED.topics,
        summary = EXCLUDED.summary,
        image = EXCLUDED.image,
        url = EXCLUDED.url,
        registration_url = EXCLUDED.registration_url,
        cancelled = EXCLUDED.cancelled,
        price_note = EXCLUDED.price_note,
        capacity = EXCLUDED.capacity,
        is_registration_open = EXCLUDED.is_registration_open,
        require_approval = EXCLUDED.require_approval,
        workshop = EXCLUDED.workshop,
        deleted_at = NULL,
        updated_at = now()
      RETURNING *
    `;

    revalidateEventCaches(slug);
    return { success: true, event: mapEventRow(rows[0] as Record<string, unknown>) };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
}

export async function updateNeonEvent(
  slug: string,
  input: EventUpdateInput
): Promise<{ success: boolean; event?: ChapterEvent; error?: string } | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const existingRows = await sql`
      SELECT * FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1
    `;
    let existingRow = existingRows[0] as Record<string, unknown> | undefined;

    if (!existingRow) {
      const defMatch = defaultEvents.find((e) => e.slug === slug);
      if (!defMatch) return { success: false, error: "EVENT_NOT_FOUND" };
      await createNeonEvent(defMatch as EventInput);
      const seeded = await sql`SELECT * FROM public.events WHERE slug = ${slug} LIMIT 1`;
      existingRow = seeded[0] as Record<string, unknown> | undefined;
      if (!existingRow) return { success: false, error: "EVENT_NOT_FOUND" };
    }

    const current = mapEventRow(existingRow);
    const nextTitle = input.title !== undefined ? input.title.trim() : current.title;
    const nextStartsAt = input.startsAt !== undefined ? input.startsAt : current.startsAt;
    const nextEndsAt = input.endsAt !== undefined ? input.endsAt || null : current.endsAt || null;
    const nextTimezone = input.timezone !== undefined ? input.timezone : current.timezone || "Asia/Kolkata";
    const nextFormat = input.format !== undefined ? input.format : current.format || "in-person";
    const nextLocation = input.location !== undefined ? input.location || null : current.location || null;
    const nextTopics = JSON.stringify(input.topics !== undefined ? input.topics : current.topics || ["general"]);
    const nextSummary = input.summary !== undefined ? input.summary || null : current.summary || null;
    const nextImage = input.image !== undefined ? input.image || null : current.image || null;
    const nextUrl = input.url !== undefined ? input.url || null : current.url || null;
    const nextCancelled = input.cancelled !== undefined ? input.cancelled : Boolean(current.cancelled);
    const nextPriceNote = input.priceNote !== undefined ? input.priceNote || null : current.priceNote || null;
    const nextCapacity = input.capacity !== undefined ? Number(input.capacity) : current.capacity || 120;
    const nextIsOpen =
      input.isRegistrationOpen !== undefined
        ? input.isRegistrationOpen
        : current.isRegistrationOpen ?? true;
    const nextRequireApproval =
      input.requireApproval !== undefined
        ? input.requireApproval
        : Boolean(current.requireApproval);
    const nextWorkshop = input.workshop !== undefined ? input.workshop : current.workshop;

    const rows = await sql`
      UPDATE public.events SET
        title = ${nextTitle},
        starts_at = ${nextStartsAt},
        ends_at = ${nextEndsAt},
        timezone = ${nextTimezone},
        format = ${nextFormat},
        location = ${nextLocation},
        topics = ${nextTopics}::jsonb,
        summary = ${nextSummary},
        image = ${nextImage},
        url = ${nextUrl},
        cancelled = ${nextCancelled},
        price_note = ${nextPriceNote},
        capacity = ${nextCapacity},
        is_registration_open = ${nextIsOpen},
        require_approval = ${nextRequireApproval},
        workshop = ${nextWorkshop ? JSON.stringify(nextWorkshop) : null}::jsonb,
        updated_at = now()
      WHERE slug = ${slug}
      RETURNING *
    `;

    revalidateEventCaches(slug);
    return { success: true, event: mapEventRow(rows[0] as Record<string, unknown>) };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
}

export async function deleteNeonEvent(
  slug: string
): Promise<{ success: boolean; error?: string } | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const isDefault = defaultEvents.some((e) => e.slug === slug);
    if (isDefault) {
      await sql`
        INSERT INTO public.events (slug, title, starts_at, deleted_at)
        VALUES (${slug}, ${slug}, ${new Date().toISOString()}, now())
        ON CONFLICT (slug) DO UPDATE SET deleted_at = now(), updated_at = now()
      `;
    } else {
      const deleted = await sql`
        DELETE FROM public.events WHERE slug = ${slug} RETURNING slug
      `;
      if (deleted.length === 0) {
        return { success: false, error: "EVENT_NOT_FOUND" };
      }
    }

    revalidateEventCaches(slug);
    return { success: true };
  } catch (err) {
    return { success: false, error: (err as Error).message };
  }
}

export async function getNeonDeletedEventSlugs(): Promise<string[]> {
  const sql = getNeonSql();
  if (!sql) return [];
  try {
    const rows = await sql`SELECT slug FROM public.events WHERE deleted_at IS NOT NULL`;
    return rows.map((r) => String(r.slug));
  } catch {
    return [];
  }
}

export async function getNeonEvents(): Promise<ChapterEvent[] | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.events WHERE deleted_at IS NULL ORDER BY starts_at DESC
    `;
    return rows.map((r) => mapEventRow(r as Record<string, unknown>));
  } catch {
    return null;
  }
}

export async function getNeonEvent(slug: string): Promise<ChapterEvent | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1
    `;
    return rows[0] ? mapEventRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function seedNeonInitialEvents(initialEvents: ChapterEvent[]): Promise<void> {
  const sql = getNeonSql();
  if (!sql) return;
  for (const ev of initialEvents) {
    await createNeonEvent(ev as EventInput);
  }
}

// -----------------------------------------------------------------------------
// Stats & Registrations
// -----------------------------------------------------------------------------

export async function getNeonPublicEventStats(
  slug: string,
  preloadedEvent?: ChapterEvent | null
): Promise<EventStats | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const event = preloadedEvent ?? (await getNeonEvent(slug));
    const defMatch = defaultEvents.find((e) => e.slug === slug);
    const baseCap = event?.capacity ?? event?.workshop?.capacity ?? defMatch?.capacity ?? 120;
    const isOpen = event?.isRegistrationOpen ?? true;

    const countRows = await sql`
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

export async function getNeonEventStats(slug: string): Promise<EventStats | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const base = await getNeonPublicEventStats(slug);
    if (!base) return null;

    const [trackRows, yearRows, deptRows] = await Promise.all([
      sql`SELECT track, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY track`,
      sql`SELECT year_of_study, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY year_of_study`,
      sql`SELECT department, COUNT(*)::int AS cnt FROM public.registrations WHERE event_slug = ${slug} AND status = 'confirmed' GROUP BY department`,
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

export async function getNeonRegistrations(
  eventSlug: string,
  options?: { status?: string; track?: string; checkedIn?: string; search?: string }
): Promise<RegistrationRecord[] | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const rows = await sql`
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

export async function getNeonRegistrationsPaginated(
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
  } = {}
): Promise<PaginatedRegistrationsResult | null> {
  const fullEventRegs = await getNeonRegistrations(eventSlug);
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

export async function createNeonRegistration(
  eventSlug: string,
  input: RegistrationInput,
  options?: { forceConfirmed?: boolean }
): Promise<CreateRegistrationResult | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  const validated = validateAndNormalizeRegistrationInput(input);
  if (!validated.valid) {
    return { success: false, error: "INVALID_INPUT", message: validated.message };
  }

  const d = validated.data;

  try {
    let event = await getNeonEvent(eventSlug);
    const defMatch = defaultEvents.find((e) => e.slug === eventSlug);
    if (!event) {
      if (!defMatch) {
        return { success: false, error: "EVENT_NOT_FOUND", message: "Event not found." };
      }
      await createNeonEvent(defMatch as EventInput);
      event = await getNeonEvent(eventSlug);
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

    // Serialize concurrent registrations per eventSlug to prevent capacity/duplicate races.
    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const useRandomRef = isPending || attempt > 0;
      const candidateSeqRow = await sql`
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

      const [, atomicRows] = await sql.transaction([
        sql`SELECT pg_advisory_xact_lock(hashtext(${eventSlug}))`,
        sql`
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
      // Otherwise reference_id collided; retry with a new random CSPRNG suffix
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

export async function getNeonRegistrationByReference(
  referenceId: string
): Promise<RegistrationRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.registrations
      WHERE UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    return rows[0] ? mapRegistrationRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function cancelNeonRegistration(referenceId: string): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  try {
    const rows = await sql`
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

export async function deleteNeonRegistration(referenceId: string): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  try {
    const rows = await sql`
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

export async function updateNeonRegistration(
  eventSlug: string,
  referenceId: string,
  updates: RegistrationUpdateInput
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const existingRows = await sql`
      SELECT * FROM public.registrations
      WHERE event_slug = ${eventSlug} AND UPPER(reference_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    if (existingRows.length === 0) {
      return { success: false, message: "Registration record not found." };
    }
    const cur = mapRegistrationRow(existingRows[0] as Record<string, unknown>);

    const rows = await sql`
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

export async function reviewNeonRegistration(
  eventSlug: string,
  referenceId: string,
  decision: "approve" | "decline" | "waitlist",
  options?: { force?: boolean }
): Promise<{
  success: boolean;
  message: string;
  code?: "CAPACITY_FULL" | "NOT_FOUND";
  previousStatus?: RegistrationStatus;
  registration?: RegistrationRecord;
} | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const existingRows = await sql`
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
      const stats = await getNeonPublicEventStats(eventSlug);
      if (stats && stats.totalRegistered >= stats.capacity) {
        return {
          success: false,
          code: "CAPACITY_FULL",
          message: `Capacity reached (${stats.totalRegistered}/${stats.capacity}).`,
        };
      }
    }

    const rows = await sql`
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

export async function checkInNeonAttendee(
  eventSlug: string,
  referenceId: string,
  day?: number
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const rows = await sql`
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
    const nextCheckIns: Record<number, string> = { ...(cur.checkIns || {}), [targetDay]: new Date().toISOString() };

    const updated = await sql`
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

export async function revokeCheckInNeonAttendee(
  eventSlug: string,
  referenceId: string,
  day: number
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const rows = await sql`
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

    const updated = await sql`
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

// -----------------------------------------------------------------------------
// Email & Audit Logs
// -----------------------------------------------------------------------------

export async function logNeonEmail(log: EmailLog): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  try {
    await sql`
      INSERT INTO public.email_logs (
        id, event_slug, type, subject, recipient_count, recipients, status, sender, preview_text, sent_at
      ) VALUES (
        ${log.id}, ${log.eventSlug}, ${log.type}, ${log.subject},
        ${log.recipientCount}, ${JSON.stringify(log.recipients)}::jsonb,
        ${log.status}, ${log.sender || null}, ${log.previewText || null}, ${log.sentAt}
      )
      ON CONFLICT (id) DO NOTHING
    `;
    return true;
  } catch {
    return false;
  }
}

export async function getNeonEmailLogs(eventSlug: string): Promise<EmailLog[] | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.email_logs
      WHERE event_slug = ${eventSlug}
      ORDER BY sent_at DESC
      LIMIT 50
    `;
    return rows.map((r) => ({
      id: String(r.id),
      eventSlug: String(r.event_slug),
      type: r.type as EmailLog["type"],
      subject: String(r.subject),
      recipientCount: Number(r.recipient_count || 0),
      recipients: Array.isArray(r.recipients) ? (r.recipients as string[]) : [],
      sentAt: asIsoString(r.sent_at),
      status: r.status as EmailLog["status"],
      sender: r.sender ? String(r.sender) : undefined,
      previewText: r.preview_text ? String(r.preview_text) : undefined,
    }));
  } catch {
    return null;
  }
}

export async function logNeonAudit(entry: AuditLogEntry): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  try {
    await sql`
      INSERT INTO public.audit_logs (
        id, action, actor_role, actor_identifier, ip_address, user_agent, event_slug, details, timestamp
      ) VALUES (
        ${entry.id}, ${entry.action}, ${entry.actorRole}, ${entry.actorIdentifier || null},
        ${entry.ipAddress || null}, ${entry.userAgent || null}, ${entry.eventSlug || null},
        ${JSON.stringify(entry.details || {})}::jsonb, ${entry.timestamp}
      )
      ON CONFLICT (id) DO NOTHING
    `;
    return true;
  } catch {
    return false;
  }
}

export async function getNeonAuditLogs(options?: {
  eventSlug?: string;
  action?: string;
  limit?: number;
}): Promise<AuditLogEntry[] | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const limit = Math.min(500, Math.max(1, options?.limit || 100));
    const rows = await sql`
      SELECT * FROM public.audit_logs
      ORDER BY timestamp DESC
      LIMIT ${limit * 2}
    `;
    let logs: AuditLogEntry[] = rows.map((r) => ({
      id: String(r.id),
      action: r.action as AuditAction,
      actorRole: r.actor_role as AuditActorRole,
      actorIdentifier: r.actor_identifier ? String(r.actor_identifier) : "",
      ipAddress: r.ip_address ? String(r.ip_address) : undefined,
      userAgent: r.user_agent ? String(r.user_agent) : undefined,
      eventSlug: r.event_slug ? String(r.event_slug) : undefined,
      details: (r.details as Record<string, unknown>) || {},
      timestamp: asIsoString(r.timestamp),
    }));

    if (options?.eventSlug) {
      logs = logs.filter((l) => l.eventSlug === options.eventSlug);
    }
    if (options?.action) {
      logs = logs.filter((l) => l.action === options.action);
    }
    return logs.slice(0, limit);
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Site Settings & App Config
// -----------------------------------------------------------------------------

export async function getNeonSiteSettings(): Promise<ChapterSettings | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT value FROM public.app_config WHERE key = 'site_settings' LIMIT 1
    `;
    if (rows.length === 0) return null;
    return mergeChapterSettings(rows[0].value as Partial<ChapterSettings>);
  } catch {
    return null;
  }
}

export async function updateNeonSiteSettings(
  settings: ChapterSettings
): Promise<ChapterSettings | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const merged = mergeChapterSettings(settings);
    await sql`
      INSERT INTO public.app_config (key, value, updated_at)
      VALUES ('site_settings', ${JSON.stringify(merged)}::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    `;
    revalidateSiteCaches();
    return merged;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Confirmed Attendees Roster
// -----------------------------------------------------------------------------

export interface ConfirmedAttendeesMeta {
  version: number;
  checkedInCount: number;
  dailyCheckedInCounts: Record<number, number>;
  updatedAt: string;
}

export async function getNeonConfirmedAttendeesMeta(
  eventSlug: string
): Promise<ConfirmedAttendeesMeta | null> {
  const cacheKey = `neon:confirmed-meta:${eventSlug}`;
  const cached = getCached<ConfirmedAttendeesMeta>(cacheKey);
  if (cached) return cached;

  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const rows = await sql`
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

export async function syncNeonConfirmedAttendeesMeta(
  eventSlug: string,
  attendees?: ConfirmedAttendeeRecord[]
): Promise<number> {
  const sql = getNeonSql();
  if (!sql) return 1;

  const list = attendees ?? (await getNeonConfirmedAttendees(eventSlug)) ?? [];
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
    await sql`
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

export async function getNeonConfirmedAttendees(
  eventSlug: string
): Promise<ConfirmedAttendeeRecord[] | null> {
  const cacheKey = `neon:confirmed-attendees:${eventSlug}`;
  const cached = getCached<ConfirmedAttendeeRecord[]>(cacheKey);
  if (cached) return cached;

  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const rows = await sql`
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

export async function getNeonConfirmedAttendeeByRef(
  eventSlug: string,
  referenceId: string
): Promise<ConfirmedAttendeeRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.confirmed_attendees
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${referenceId.trim().toUpperCase()}
      LIMIT 1
    `;
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function upsertNeonConfirmedAttendees(
  records: ConfirmedAttendeeRecord[]
): Promise<number> {
  const sql = getNeonSql();
  if (!sql || records.length === 0) return 0;

  let count = 0;
  for (const r of records) {
    try {
      await sql`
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

export async function checkInNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number
): Promise<ConfirmedAttendeeRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const existing = await getNeonConfirmedAttendeeByRef(eventSlug, registrationId);
    if (!existing) return null;

    const nextDays = Array.from(new Set([...(existing.checkedInDays || []), day])).sort((a, b) => a - b);
    const nextCheckIns: Record<number, string> = { ...(existing.checkIns || {}), [day]: new Date().toISOString() };

    const rows = await sql`
      UPDATE public.confirmed_attendees SET
        checked_in = true,
        checked_in_at = COALESCE(checked_in_at, now()),
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING *
    `;

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncNeonConfirmedAttendeesMeta(eventSlug);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function revokeCheckInNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number
): Promise<ConfirmedAttendeeRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const existing = await getNeonConfirmedAttendeeByRef(eventSlug, registrationId);
    if (!existing) return null;

    const nextDays = (existing.checkedInDays || []).filter((d) => d !== day);
    const nextCheckIns: Record<number, string> = { ...(existing.checkIns || {}) };
    delete nextCheckIns[day];

    const rows = await sql`
      UPDATE public.confirmed_attendees SET
        checked_in = ${nextDays.length > 0},
        checked_in_days = ${JSON.stringify(nextDays)}::jsonb,
        check_ins = ${JSON.stringify(nextCheckIns)}::jsonb
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING *
    `;

    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncNeonConfirmedAttendeesMeta(eventSlug);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function updateNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  updates: Partial<ConfirmedAttendeeRecord>
): Promise<ConfirmedAttendeeRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const cur = await getNeonConfirmedAttendeeByRef(eventSlug, registrationId);
    if (!cur) return null;

    const nextDays = updates.checkedInDays ?? cur.checkedInDays ?? [];
    const rows = await sql`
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
    await syncNeonConfirmedAttendeesMeta(eventSlug);
    return rows[0] ? mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function deleteNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string
): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;

  try {
    const rows = await sql`
      DELETE FROM public.confirmed_attendees
      WHERE event_slug = ${eventSlug} AND UPPER(registration_id) = ${registrationId.trim().toUpperCase()}
      RETURNING id
    `;
    invalidateCache(`neon:confirmed-attendees:${eventSlug}`);
    await syncNeonConfirmedAttendeesMeta(eventSlug);
    return rows.length > 0;
  } catch {
    return false;
  }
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

export async function createNeonConfirmedAttendee(
  eventSlug: string,
  input: CreateConfirmedAttendeeInput
): Promise<ConfirmedAttendeeRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;

  try {
    const maxRows = await sql`
      SELECT COALESCE(MAX(sr_no), 0)::int AS max_sr FROM public.confirmed_attendees WHERE event_slug = ${eventSlug}
    `;
    const srNo = input.srNo ?? Number(maxRows[0]?.max_sr ?? 0) + 1;
    const regId = input.registrationId?.trim() || `L-2026-ZTH-${String(srNo).padStart(3, "0")}`;
    const checkedInDays = input.checkedInDays ?? (input.checkedIn ? [1] : []);

    const rows = await sql`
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
    await syncNeonConfirmedAttendeesMeta(eventSlug);
    return mapConfirmedAttendeeRow(rows[0] as Record<string, unknown>);
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Event Feedback
// -----------------------------------------------------------------------------

function mapFeedbackRow(row: Record<string, unknown>): FeedbackRecord {
  return {
    id: String(row.id),
    eventSlug: String(row.event_slug),
    attendeeKey: String(row.attendee_key),
    attendeeName: String(row.attendee_name),
    attendeeEmail: String(row.attendee_email),
    registrationId: String(row.registration_id),
    checkedInDaysCount: Number(row.checked_in_days_count || 0),
    overallRating: Number(row.overall_rating || 5),
    favoriteDayOrTopic: String(row.favorite_day_or_topic),
    favoriteSpeaker: row.favorite_speaker ? String(row.favorite_speaker) : undefined,
    highlightTakeaway: String(row.highlight_takeaway),
    improvementSuggestion: row.improvement_suggestion ? String(row.improvement_suggestion) : undefined,
    wouldRecommend: Boolean(row.would_recommend),
    createdAt: asIsoString(row.created_at),
  };
}

export async function getNeonEventFeedback(eventSlug: string): Promise<FeedbackRecord[] | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.event_feedback WHERE event_slug = ${eventSlug} ORDER BY created_at DESC
    `;
    return rows.map((r) => mapFeedbackRow(r as Record<string, unknown>));
  } catch {
    return null;
  }
}

export async function getNeonEventFeedbackByKey(
  eventSlug: string,
  attendeeKey: string
): Promise<FeedbackRecord | null> {
  const sql = getNeonSql();
  if (!sql) return null;
  try {
    const rows = await sql`
      SELECT * FROM public.event_feedback
      WHERE event_slug = ${eventSlug} AND attendee_key = ${attendeeKey}
      LIMIT 1
    `;
    return rows[0] ? mapFeedbackRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function saveNeonEventFeedback(record: FeedbackRecord): Promise<boolean> {
  const sql = getNeonSql();
  if (!sql) return false;
  try {
    await sql`
      INSERT INTO public.event_feedback (
        event_slug, attendee_key, attendee_name, attendee_email,
        registration_id, checked_in_days_count, overall_rating,
        favorite_day_or_topic, favorite_speaker, highlight_takeaway,
        improvement_suggestion, would_recommend, created_at
      ) VALUES (
        ${record.eventSlug}, ${record.attendeeKey}, ${record.attendeeName}, ${record.attendeeEmail},
        ${record.registrationId}, ${record.checkedInDaysCount}, ${record.overallRating},
        ${record.favoriteDayOrTopic}, ${record.favoriteSpeaker || null}, ${record.highlightTakeaway},
        ${record.improvementSuggestion || null}, ${record.wouldRecommend}, ${record.createdAt}
      )
      ON CONFLICT (event_slug, attendee_key) DO NOTHING
    `;
    return true;
  } catch {
    return false;
  }
}
