import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { events as defaultEvents } from "@/content/events";
import {
  revalidateEventCaches,
  revalidateSiteCaches,
} from "./cache";
import { mergeChapterSettings } from "@/lib/site-defaults";
import {
  buildEventReferenceId as repoBuildEventReferenceId,
  cancelRegistration as repoCancelRegistration,
  checkInAttendee as repoCheckInAttendee,
  createRegistration as repoCreateRegistration,
  deleteRegistration as repoDeleteRegistration,
  getEventStats as repoGetEventStats,
  getPublicEventStats as repoGetPublicEventStats,
  getRegistrationByReference as repoGetRegistrationByReference,
  getRegistrations as repoGetRegistrations,
  getRegistrationsPaginated as repoGetRegistrationsPaginated,
  reviewRegistration as repoReviewRegistration,
  revokeCheckInAttendee as repoRevokeCheckInAttendee,
  updateRegistration as repoUpdateRegistration,
  type PaginatedRegistrationsResult,
} from "./repositories/registrations";
import {
  checkInConfirmedAttendee as repoCheckInConfirmedAttendee,
  createConfirmedAttendee as repoCreateConfirmedAttendee,
  deleteConfirmedAttendee as repoDeleteConfirmedAttendee,
  getConfirmedAttendeeByRef as repoGetConfirmedAttendeeByRef,
  getConfirmedAttendees as repoGetConfirmedAttendees,
  getConfirmedAttendeesMeta as repoGetConfirmedAttendeesMeta,
  revokeCheckInConfirmedAttendee as repoRevokeCheckInConfirmedAttendee,
  syncConfirmedAttendeesMeta as repoSyncConfirmedAttendeesMeta,
  updateConfirmedAttendee as repoUpdateConfirmedAttendee,
  upsertConfirmedAttendees as repoUpsertConfirmedAttendees,
  type ConfirmedAttendeesMeta,
  type CreateConfirmedAttendeeInput,
} from "./repositories/confirmed-attendees";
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

export type {
  ConfirmedAttendeesMeta,
  CreateConfirmedAttendeeInput,
  PaginatedRegistrationsResult,
};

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

export const buildEventReferenceId = repoBuildEventReferenceId;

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
// Stats & Registrations (delegated to ./repositories/registrations)
// -----------------------------------------------------------------------------

export async function getNeonPublicEventStats(
  slug: string,
  preloadedEvent?: ChapterEvent | null
): Promise<EventStats | null> {
  return repoGetPublicEventStats(slug, preloadedEvent, getNeonSql());
}

export async function getNeonEventStats(slug: string): Promise<EventStats | null> {
  return repoGetEventStats(slug, getNeonSql());
}

export async function getNeonRegistrations(
  eventSlug: string,
  options?: { status?: string; track?: string; checkedIn?: string; search?: string }
): Promise<RegistrationRecord[] | null> {
  return repoGetRegistrations(eventSlug, options, getNeonSql());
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
  return repoGetRegistrationsPaginated(eventSlug, options, getNeonSql());
}

export async function createNeonRegistration(
  eventSlug: string,
  input: RegistrationInput,
  options?: { forceConfirmed?: boolean }
): Promise<CreateRegistrationResult | null> {
  return repoCreateRegistration(eventSlug, input, options, getNeonSql());
}

export async function getNeonRegistrationByReference(
  referenceId: string
): Promise<RegistrationRecord | null> {
  return repoGetRegistrationByReference(referenceId, getNeonSql());
}

export async function cancelNeonRegistration(referenceId: string): Promise<boolean> {
  return repoCancelRegistration(referenceId, getNeonSql());
}

export async function deleteNeonRegistration(referenceId: string): Promise<boolean> {
  return repoDeleteRegistration(referenceId, getNeonSql());
}

export async function updateNeonRegistration(
  eventSlug: string,
  referenceId: string,
  updates: RegistrationUpdateInput
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  return repoUpdateRegistration(eventSlug, referenceId, updates, getNeonSql());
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
  return repoReviewRegistration(eventSlug, referenceId, decision, options, getNeonSql());
}

export async function checkInNeonAttendee(
  eventSlug: string,
  referenceId: string,
  day?: number
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  return repoCheckInAttendee(eventSlug, referenceId, day, getNeonSql());
}

export async function revokeCheckInNeonAttendee(
  eventSlug: string,
  referenceId: string,
  day: number
): Promise<{ success: boolean; message: string; registration?: RegistrationRecord } | null> {
  return repoRevokeCheckInAttendee(eventSlug, referenceId, day, getNeonSql());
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
// Confirmed Attendees Roster (delegated to ./repositories/confirmed-attendees)
// -----------------------------------------------------------------------------

export async function getNeonConfirmedAttendeesMeta(
  eventSlug: string
): Promise<ConfirmedAttendeesMeta | null> {
  return repoGetConfirmedAttendeesMeta(eventSlug, getNeonSql());
}

export async function syncNeonConfirmedAttendeesMeta(
  eventSlug: string,
  attendees?: ConfirmedAttendeeRecord[]
): Promise<number> {
  return repoSyncConfirmedAttendeesMeta(eventSlug, attendees, getNeonSql());
}

export async function getNeonConfirmedAttendees(
  eventSlug: string
): Promise<ConfirmedAttendeeRecord[] | null> {
  return repoGetConfirmedAttendees(eventSlug, getNeonSql());
}

export async function getNeonConfirmedAttendeeByRef(
  eventSlug: string,
  referenceId: string
): Promise<ConfirmedAttendeeRecord | null> {
  return repoGetConfirmedAttendeeByRef(eventSlug, referenceId, getNeonSql());
}

export async function upsertNeonConfirmedAttendees(
  records: ConfirmedAttendeeRecord[]
): Promise<number> {
  return repoUpsertConfirmedAttendees(records, getNeonSql());
}

export async function checkInNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number
): Promise<ConfirmedAttendeeRecord | null> {
  return repoCheckInConfirmedAttendee(eventSlug, registrationId, day, getNeonSql());
}

export async function revokeCheckInNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  day: number
): Promise<ConfirmedAttendeeRecord | null> {
  return repoRevokeCheckInConfirmedAttendee(eventSlug, registrationId, day, getNeonSql());
}

export async function updateNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string,
  updates: Partial<ConfirmedAttendeeRecord>
): Promise<ConfirmedAttendeeRecord | null> {
  return repoUpdateConfirmedAttendee(eventSlug, registrationId, updates, getNeonSql());
}

export async function deleteNeonConfirmedAttendee(
  eventSlug: string,
  registrationId: string
): Promise<boolean> {
  return repoDeleteConfirmedAttendee(eventSlug, registrationId, getNeonSql());
}

export async function createNeonConfirmedAttendee(
  eventSlug: string,
  input: CreateConfirmedAttendeeInput
): Promise<ConfirmedAttendeeRecord | null> {
  return repoCreateConfirmedAttendee(eventSlug, input, getNeonSql());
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