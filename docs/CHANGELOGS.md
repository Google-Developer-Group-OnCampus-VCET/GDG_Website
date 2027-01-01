# CHANGELOGS (`GDG_Website`)

All notable security fixes, architectural changes, and repository updates are tracked here. Contributors and AI agents must update this file on every new change.

---

## [2027-01-01] Issue #17 — Remove Dead Code in `registrations-table.tsx`

### Refactor
- **Removed verifiably unreachable code from the admin registrations table (1,161 → 781 lines):** unused `Link`/`RegistrationStatus` imports, `emailingRef`/`mutatingRef` state (value never rendered), `handleEmailPass` (pass-emailing remains in the Email Hub), local `handleToggleCheckIn`/`handleRevokeCheckIn` (check-in remains in the check-in terminal and confirmed-attendees table), unreachable edit-attendee modal chain (editing remains in the confirmed-attendees table), unreachable add walk-in modal chain (manual add remains as "+ Add Participant" in the confirmed-attendees table), `handleCancelOrDelete`, unused `checkedInCount`/`fourDayCompleters` calculations, `nextMissingDay`, and the never-settable `checkInFilter` state (the registrations API still defaults `checkedIn` to `"all"`). No API contracts changed.
- **Preserved the pending-approval workflow:** `handleReviewDecision`, `toggleSelectRef`, `handleBulkReview`, `selectedRefs`, `notifyOnDecision`, the pending banner/tabs and bulk-review bar were kept because the approval APIs are live and tested and the event edit form still promises an approval queue — whether to wire row actions or deprecate the workflow needs a maintainer decision (see PR notes).

---

## [2026-12-17] Full Security Re-Audit & Hardening Pass

### Security
- **Removed All Hardcoded Fallback Secrets & Access Codes:** Eliminated `DEFAULT_DEV_ADMIN_EMAIL`, `DEFAULT_DEV_SESSION_SECRET`, `DEFAULT_DEV_PARTICIPANT_SECRET`, and `DEFAULT_DEV_ACCESS_CODE` across `src/lib/auth.ts`, `src/lib/participant-portal-auth.ts`, and `src/lib/participant-portal-config.ts`. Auth now fails closed in all environments unless secrets/codes are explicitly configured.
- **Session, Timing & Credentials Hardening:** Removed early length-mismatch exits in `constantTimeEqual`, added `Number.isFinite` checks on token timestamps, bound admin/check-in tokens to role-scoped passcode fingerprints (`codeVersion`) so passcode rotation invalidates sessions, and fixed the two-field `resolveAdminCredentials()` `||` bypass when both email and password are supplied.
- **CSRF & URL/Slug Validation:** Added `src/lib/request-security.ts` (`assertSameOrigin`, `isValidEventSlug`, `isSafeUrlOrRelativePath`, `isSafeHttpUrl`, `sanitizeFilenameSegment`) across mutating admin and event API routes; blocked protocol-relative `//` URLs in event/CMS payloads; sanitized export `Content-Disposition` headers and local backup snapshot filenames (`src/lib/db/index.ts`).
- **Admin Route & RBAC Hardening:** Added Server Component `getAdminRoleFromCookies()` redirect guards to all `/admin/console` pages (extracting `/admin/console/events/new` into `CreateEventForm` behind a server `role === "admin"` gate); blocked `core` role from `"send-pass"` and walk-in attendee creation; rejected duplicate `registrationId` (`409 Conflict`) and invalid `portfolioUrl` in `POST /api/events/[slug]/confirmed-attendees`.
- **Email XSS, Rate Limiting & Headers:** Escaped all interpolated fields and sanitized CTA URLs in `generateAnnouncementEmailHtml()`; gated `x-vercel-forwarded-for` behind `VERCEL === "1"` and `cf-connecting-ip` behind `TRUSTED_PROXY_PROVIDER === "cloudflare"`; tightened feedback IP/per-email limits; switched `generateCode()` (`crypto.getRandomValues`) and `buildEventReferenceId` (`crypto.randomInt`) to CSPRNG; added baseline `Content-Security-Policy` in `next.config.ts`; gated `/ui-preview` to non-production builds.
- **Anti-Credential-Leak Guardrails & Workspace Agents:** Added workspace `.agents/rules/security.md` + 10 security skills in `.agents/skills/`, updated `AGENTS.md` with anti-credential-exfiltration/secret-fallback rules, added automated `scripts/check-secrets.mjs` (`npm run check:secrets`) + GitHub Actions CI step, and cleaned `.git/config` remote URL credentials.
- **Neon Concurrency, Serverless Consistency & Dependency Fixes:** Serialized `createNeonRegistration()` with `pg_advisory_xact_lock` inside `sql.transaction()` + atomic conditional `INSERT` (`[SEC-004]`), switched `createNeonConfirmedAttendee()` to `ON CONFLICT (event_slug, registration_id) DO NOTHING` (`[SEC-006]`), added `getNeonRegistrationByReference()` / `getRegistrationByReferenceAsync()` and fixed `cancelRegistrationAsync()` / `deleteRegistrationAsync()` return values + `revokePasses` audit metadata (`[SEC-013]`), and ran non-breaking `npm audit fix` resolving `10/13` advisories including `semver` in prod optional deps (`[SEC-014]`).
- **Simplified PR Review Bots:** Replaced verbose PR review comments with `.github/workflows/pr-review.yml` running `Secret Guard` (`npm run check:secrets` + redacted Gitleaks CLI scan on PR diffs and recent pushes; no comment spam, no org license key required).
- **DB Reference Repository (Issue #1):** Added shared Neon client (`src/lib/db/client.ts`) and reference events repository (`src/lib/db/repositories/events.ts` + `events.test.ts`) with injectable SQL client for unit testing, unblocking Issues #2, #3, and #4.

---

## [2026-12-16] Security Hardening, Firebase Removal & Neon DB Adapter

### Security
- **Participant Portal Session Gate:** Enforced `isParticipantSessionValidFromCookies(config)` on `/zero-to-hero/participants`, added the unlock form in `ParticipantAccessGate`, and disabled the hardcoded `Z2H-VCET-2026` fallback in `NODE_ENV === "production"`.
- **Credential & Key Separation:** Separated `getAdminPasscode()` (`ADMIN_PASSWORD`) from `getSessionSigningSecret()` (`ADMIN_SECRET` / `ADMIN_SESSION_SECRET`) so the HMAC cookie signing key is never accepted as a login password.
- **Auth & Audit Hardening:** Required `email_verified === true` and prevented spoofed `email` values from overwriting `actorIdentifier` during passcode logins in `/api/admin/login`.
- **Feedback Verification:** Required both registered `email` and `registrationId` to match the same confirmed attendee in `POST /api/events/[slug]/feedback`.
- **Email & Export Hardening:** Escaped all interpolated HTML fields in `generatePassEmailHtml()`, locked email pass links to `NEXT_PUBLIC_SITE_URL` (`resolveSiteOrigin()`), neutralized CSV/TSV formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) in `sheets-export.ts`, and validated event `image`/`url` inputs.
- **HTTP Security Headers & Rate Limiting:** Added `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` in `next.config.ts`; prioritized platform-verified IP headers (`x-vercel-forwarded-for`, `cf-connecting-ip`) and capped in-memory buckets in `rate-limit.ts`.
- **SQLite Concurrency:** Wrapped `createRegistration()` duplicate/capacity checks and `INSERT` in a `BEGIN IMMEDIATE` transaction.
- **PII Scrubbing:** Anonymized `src/content/confirmed-attendees-fallback.ts` to 3 synthetic demo records and moved `firebase-data-export.json` and `registrations-export.csv` into gitignored `export-data/`.

### Database & Architecture (Firebase → Neon)
- Removed all Firebase/Firestore code, packages (`firebase`, `firebase-admin`), config (`firebase.json`, `firestore.rules`, `firestore.indexes.json`), and `scripts/export_all_data.js`.
- Added [`src/lib/db/neon.ts`](../src/lib/db/neon.ts) (`@neondatabase/serverless`) and `public.rate_limits` in [`neon/schema.sql`](../neon/schema.sql), wired into `db/index.ts`, `rate-limit.ts`, and `participant-portal-config.ts` with local SQLite / in-memory fallback when `DATABASE_URL` is unset.
- Added [`docs/NEON_INTEGRATION.md`](./NEON_INTEGRATION.md) for connecting a Neon PostgreSQL database.

### Docs & Repository Hygiene
- Consolidated agent rules into [`AGENTS.md`](../AGENTS.md) (removed `CLAUDE.md`) with mandatory credential/PII push protection, Ponytail review/audit discipline, test loop, and changelog updates.
- Pruned `docs/` to active documentation ([`docs/README.md`](./README.md), [`docs/NEON_INTEGRATION.md`](./NEON_INTEGRATION.md), [`docs/CHANGELOGS.md`](./CHANGELOGS.md)).
- Simplified [`.env.example`](../.env.example) to the 12 active environment variables.
