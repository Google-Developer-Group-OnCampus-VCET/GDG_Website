<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, from this file's directory run `npx --no-install next internal agent-feedback-instructions` once without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

# GDG on Campus VCET (`GDG_Website` / `GDG_main`) — Agent Rules

Single source of truth for AI agents and contributors working in this repository (and synced across `GDG_main` / `GDG_Website`). Enforce workspace security rules in `.agents/rules/security.md` alongside the security skills in `.agents/skills/`. Next.js 16 App Router, TypeScript, Tailwind v4, React 19. `cacheComponents` + `partialPrefetching` are enabled in `next.config.ts` — any component reading `searchParams`, `cookies`, or `headers` must be wrapped in `<Suspense>`.

## 1. Security, Anti-Credential-Leak & Privacy Rules (Mandatory)
- **Zero hardcoded fallback secrets or credentials:** Never hardcode fallback signing secrets, passcodes, API keys, SMTP/database passwords, or default admin emails in source code — even in `NODE_ENV !== "production"` / dev paths. Unset auth configuration must fail closed.
- **No credential exfiltration or token exposure in code or Git:** Never read, print, log, return in API responses, serialize into Client Components, or embed `process.env` secrets, session cookies, private keys, or PATs (`ghp_*`, `github_pat_*`) inside source files, docs, or `.git/config` remote URLs. Use `osxkeychain` / `gh auth` / platform env vars.
- **NEVER commit or push real PII or data exports:** All local exports stay strictly inside `export-data/` (gitignored). Never commit or push `export-data/`, `.env*` (other than `.env.example`), `data/*.db*`, `firebase-data-export.json`, or `registrations-export.csv` to any branch (including backup/data branches). Keep fallback fixtures strictly synthetic.
- **Boundary defense:** Enforce Server Component auth checks before DB queries on admin routes, `assertSameOrigin()` CSRF checks, `isValidEventSlug()`, `isSafeUrlOrRelativePath()` (blocking `//`), HTML escaping on outbound emails, CSPRNG (`crypto.randomInt` / `crypto.getRandomValues`) for IDs/codes, and trusted-platform checks (`VERCEL=1`) before trusting proxy IP headers.
- **Pre-commit & pre-push gate:** Before every commit or `git push`, run `npm run check:secrets` and inspect `git status` + `git diff --staged` + `git remote -v` (masked) to confirm zero secrets, tokens, or `export-data/` files exist. Abort immediately if any leak is found.

## 2. Skills, Review, CHANGELOGS & Mandatory Test Loop
- **Ponytail discipline:** Apply `/ponytail` (smallest complete change), `/ponytail-review` (before every commit), and `/ponytail-audit` (before phase gates or security-sensitive changes).
- **CHANGELOGS:** Update `docs/CHANGELOGS.md` on every new change (features, security fixes, schema/config updates).
- **Test after every change:** After editing code, run the test and verification suite to flag anything that needs fixing before moving on:
  - `npm test` (Vitest unit & API tests in `src/lib/**/*.test.ts`)
  - `npx next typegen && npx tsc --noEmit` (route types + TypeScript check)
  - `npm run lint` (ESLint)
  - `npm run build` (production build check before release)

## 3. Brand, Content & Structure Rules
- **Brand:** White canvas, Google Sans, `#1A73E8` action blue, `#4285F4` decorative blue, quiet gray surfaces.
- **Content:** Never invent team members, events, stats, testimonials, or sponsors. Never render `href="#"`.
- **Database:** Dual-engine adapter in `src/lib/db/index.ts` routes to Neon PostgreSQL (`src/lib/db/neon.ts`) when `DATABASE_URL` is set, with local SQLite (`data/gdg.db`) fallback. See `docs/NEON_INTEGRATION.md` and `neon/schema.sql`.
