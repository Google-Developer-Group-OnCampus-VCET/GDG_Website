# Project Documentation (`GDG_main`)

Quick reference for Leads and Contributors to find active project documentation, schema, and source modules.

---

## 1. Active Documentation

| File | Purpose |
| :--- | :--- |
| [`README.md`](../README.md) | Project overview, local setup, and scripts |
| [`AGENTS.md`](../AGENTS.md) | Agent instructions, security/credential rules, and test/review workflow |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Branching (`main`/`dev`) and PR checklist |
| [`docs/NEON_INTEGRATION.md`](./NEON_INTEGRATION.md) | Step-by-step guide to connect Neon PostgreSQL (`DATABASE_URL` + schema) |
| [`docs/CHANGELOGS.md`](./CHANGELOGS.md) | Running changelog of project features, fixes, and security updates |
| [`neon/schema.sql`](../neon/schema.sql) | Target PostgreSQL tables and constraints for Neon |

---

## 2. Core Source Code Map (`src/`)

- **Types:** [`src/types/index.ts`](../src/types/index.ts)
- **Next.js Config & Security Headers:** [`next.config.ts`](../next.config.ts)
- **Proxy / Middleware:** [`src/proxy.ts`](../src/proxy.ts)
- **Database Entry Point & Neon Adapter:** [`src/lib/db/index.ts`](../src/lib/db/index.ts), [`src/lib/db/neon.ts`](../src/lib/db/neon.ts)
- **Cache & Revalidation:** [`src/lib/db/cache.ts`](../src/lib/db/cache.ts), [`src/lib/db/cached.ts`](../src/lib/db/cached.ts)
- **Auth & Participant Portal:** [`src/lib/auth.ts`](../src/lib/auth.ts), [`src/lib/participant-portal-auth.ts`](../src/lib/participant-portal-auth.ts), [`src/lib/participant-portal-config.ts`](../src/lib/participant-portal-config.ts)
- **Email, Validation & Rate Limiting:** [`src/lib/email.ts`](../src/lib/email.ts), [`src/lib/registration-validation.ts`](../src/lib/registration-validation.ts), [`src/lib/rate-limit.ts`](../src/lib/rate-limit.ts)
- **PDF Generators:** [`src/lib/pass-pdf.ts`](../src/lib/pass-pdf.ts), [`src/lib/schedule-pdf.ts`](../src/lib/schedule-pdf.ts)
- **Unit Tests:** `src/lib/**/*.test.ts` (run with `npm test`)
