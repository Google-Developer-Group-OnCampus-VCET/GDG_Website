# CHANGELOGS (`GDG_Website`)

All notable security fixes, architectural changes, and repository updates are tracked here. Contributors and AI agents must update this file on every new change.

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
