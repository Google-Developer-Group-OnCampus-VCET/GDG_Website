import { events as defaultEvents } from "@/content/events";
import { getNeonSql, type NeonSqlClient } from "@/lib/db/client";
import { revalidateEventCaches } from "@/lib/db/cache";
import type {
  ChapterEvent,
  EventFormat,
  EventInput,
  EventTopic,
  EventUpdateInput,
  WorkshopDetails,
} from "@/types";

/**
 * Reference Repository Pattern for Neon PostgreSQL (`public.events`).
 *
 * Junior contributors implementing Issues #2, #3, and #4 should follow this structure:
 * - Accept an optional `sqlClient` parameter defaulting to `getNeonSql()` for isolated unit tests.
 * - Map `snake_case` SQL rows to typed camelCase interfaces from `src/types/index.ts`.
 * - Return `null` gracefully when Neon is not configured, and structured `{ success, error }` on writes.
 */

export interface EventMutationResult {
  success: boolean;
  event?: ChapterEvent;
  error?: string;
}

export function slugifyEventTitle(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function mapEventRow(row: Record<string, unknown>): ChapterEvent {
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

export async function getEvents(
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ChapterEvent[] | null> {
  if (!sqlClient) return null;
  try {
    const rows = await sqlClient`
      SELECT * FROM public.events WHERE deleted_at IS NULL ORDER BY starts_at DESC
    `;
    return rows.map((r) => mapEventRow(r as Record<string, unknown>));
  } catch {
    return null;
  }
}

export async function getEventBySlug(
  slug: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<ChapterEvent | null> {
  if (!sqlClient) return null;
  try {
    const rows = await sqlClient`
      SELECT * FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1
    `;
    return rows[0] ? mapEventRow(rows[0] as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function getDeletedEventSlugs(
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<string[]> {
  if (!sqlClient) return [];
  try {
    const rows = await sqlClient`SELECT slug FROM public.events WHERE deleted_at IS NOT NULL`;
    return rows.map((r) => String(r.slug));
  } catch {
    return [];
  }
}

export async function createEvent(
  input: EventInput,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<EventMutationResult> {
  if (!sqlClient) return { success: false, error: "NEON_NOT_CONFIGURED" };

  try {
    const slug = slugifyEventTitle(input.slug || input.title);
    if (!slug) return { success: false, error: "Invalid event title or slug" };

    const existing = await sqlClient`
      SELECT slug FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1
    `;
    if (existing.length > 0) {
      return { success: false, error: `An event with slug "${slug}" already exists.` };
    }

    const topicsJson = JSON.stringify(input.topics?.length ? input.topics : ["general"]);
    const workshopJson = input.workshop ? JSON.stringify(input.workshop) : null;
    const capacity = Number(input.capacity) || 120;

    const rows = await sqlClient`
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

export async function updateEvent(
  slug: string,
  input: EventUpdateInput,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<EventMutationResult | null> {
  if (!sqlClient) return null;

  try {
    const existingRows = await sqlClient`
      SELECT * FROM public.events WHERE slug = ${slug} AND deleted_at IS NULL LIMIT 1
    `;
    let existingRow = existingRows[0] as Record<string, unknown> | undefined;

    if (!existingRow) {
      const defMatch = defaultEvents.find((e) => e.slug === slug);
      if (!defMatch) return { success: false, error: "EVENT_NOT_FOUND" };
      await createEvent(defMatch as EventInput, sqlClient);
      const seeded = await sqlClient`SELECT * FROM public.events WHERE slug = ${slug} LIMIT 1`;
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

    const rows = await sqlClient`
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

export async function deleteEvent(
  slug: string,
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<EventMutationResult | null> {
  if (!sqlClient) return null;

  try {
    const isDefault = defaultEvents.some((e) => e.slug === slug);
    if (isDefault) {
      await sqlClient`
        INSERT INTO public.events (slug, title, starts_at, deleted_at)
        VALUES (${slug}, ${slug}, ${new Date().toISOString()}, now())
        ON CONFLICT (slug) DO UPDATE SET deleted_at = now(), updated_at = now()
      `;
    } else {
      const deleted = await sqlClient`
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

export async function seedInitialEvents(
  initialEvents: ChapterEvent[],
  sqlClient: NeonSqlClient | null = getNeonSql()
): Promise<void> {
  if (!sqlClient) return;
  for (const ev of initialEvents) {
    await createEvent(ev as EventInput, sqlClient);
  }
}
