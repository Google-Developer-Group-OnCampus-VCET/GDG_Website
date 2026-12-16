# GDG on Campus VCET — Official Web Platform

Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS v4) platform for **Google Developer Groups on Campus VCET**, powering public chapter pages, event registrations, QR check-in, email passes, feedback, and the Admin Console.

---

## Quick Links
- **Documentation Index:** [`docs/README.md`](./docs/README.md)
- **Neon DB Integration Guide:** [`docs/NEON_INTEGRATION.md`](./docs/NEON_INTEGRATION.md)
- **CHANGELOGS:** [`docs/CHANGELOGS.md`](./docs/CHANGELOGS.md)
- **Agent & Security Rules:** [`AGENTS.md`](./AGENTS.md)
- **Contributing Guide & Rules:** [`CONTRIBUTING.md`](./CONTRIBUTING.md)

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Copy env template and fill in dev/staging values from your Lead
cp .env.example .env.local

# 3. Start dev server
npm run dev
```

Without `DATABASE_URL`, the app runs seamlessly against local SQLite (`data/gdg.db`). See [`docs/NEON_INTEGRATION.md`](./docs/NEON_INTEGRATION.md) to connect Neon PostgreSQL.

## Verification Commands
Run after every change and before opening any PR (enforced by [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)):

```bash
npm test                                  # Vitest unit & API tests
npx next typegen && npx tsc --noEmit      # Route types & TypeScript check
npm run lint                              # ESLint
npm run build                             # Production build
```
