# Neon (Serverless PostgreSQL) Integration Guide

All Firebase and Cloud Firestore code, dependencies, and config files have been removed from this repository. The codebase includes a ready-to-connect Neon PostgreSQL adapter ([`src/lib/db/neon.ts`](../src/lib/db/neon.ts)) and schema ([`neon/schema.sql`](../neon/schema.sql)) that activate automatically once `DATABASE_URL` is configured. Until `DATABASE_URL` is set, the app runs against local SQLite (`data/gdg.db`) and in-memory rate-limit buckets.

---

## 1. Create a Neon Project & Database

1. Sign in to the [Neon Console](https://console.neon.tech) and create a new PostgreSQL project (recommended region: `ap-south-1` / Mumbai or `ap-southeast-1` / Singapore for VCET latency).
2. Copy the pooled connection string from **Dashboard → Connection Details**.
   - Use the **main** branch connection string for production.
   - Use a **dev** branch connection string for local development / preview deployments.

## 2. Apply the Database Schema

1. Open **Neon Console → SQL Editor → New query** (or use `psql "$DATABASE_URL"`).
2. Paste and run the full contents of [`neon/schema.sql`](../neon/schema.sql).
   - This creates:
     - `public.events`
     - `public.registrations`
     - `public.confirmed_attendees`
     - `public.event_feedback`
     - `public.email_logs`
     - `public.audit_logs`
     - `public.app_config` (stores `site_settings`, `participant_portal`, and `confirmed_meta:<slug>`)
     - `public.rate_limits` (stores distributed login, check-in, registration, and feedback rate-limit counters)

## 3. Configure Environment Variables

Add `DATABASE_URL` to your local `.env.local` (and Vercel / hosting environment variables):

```env
DATABASE_URL=postgresql://user:password@ep-example.region.aws.neon.tech/neondb?sslmode=require
```

See [`.env.example`](../.env.example) for all other required variables (`ADMIN_PASSWORD`, `ADMIN_SECRET`, `ZERO_TO_HERO_ACCESS_CODE`, `PARTICIPANT_SESSION_SECRET`, SMTP/Resend).

## 4. How the Codebase Connects to Neon

- **Driver:** `@neondatabase/serverless` (`neon(process.env.DATABASE_URL)`).
- **Primary Adapter:** [`src/lib/db/neon.ts`](../src/lib/db/neon.ts) implements events, registrations, check-ins, confirmed attendees, feedback, email logs, audit logs, and site settings.
- **Dual-Engine Router:** [`src/lib/db/index.ts`](../src/lib/db/index.ts) tries Neon first when `DATABASE_URL` is set and falls back to local SQLite otherwise.
- **Distributed Rate Limiter:** [`src/lib/rate-limit.ts`](../src/lib/rate-limit.ts) (`checkRateLimitAsync`) atomically increments `public.rate_limits` in Neon so rate limits are shared across serverless instances.
- **Participant Portal Config:** [`src/lib/participant-portal-config.ts`](../src/lib/participant-portal-config.ts) reads/writes `public.app_config` (`key = 'participant_portal'`).

## 5. Verify Locally

1. Set `DATABASE_URL` in `.env.local`.
2. Run the test suite and typecheck:
   ```bash
   npm test
   npx next typegen && npx tsc --noEmit
   npm run lint
   ```
3. Start the dev server (`npm run dev`), open `/events`, `/admin/console`, and `/zero-to-hero/participants`, and confirm rows appear in Neon Console → Tables.
