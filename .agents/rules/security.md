# Security & Anti-Credential-Leak Rules (Workspace Mandatory)

All contributors and AI agents working in this repository MUST enforce these rules at all times:

## 1. Zero Hardcoded Secrets, Fallback Passcodes, or Credentials
- **NEVER** hardcode fallback signing secrets, passcodes, API keys, SMTP passwords, database passwords, or default admin emails in `src/` — even for `NODE_ENV !== "production"` / local dev paths. Missing auth configuration must **fail closed** (`""` / throw / `401` / `false`).
- **NEVER** print, log, return in API responses, serialize into Client Components, or commit `process.env` secrets, session tokens, cookies, or raw credentials.
- **NEVER** embed Personal Access Tokens (`ghp_*`, `github_pat_*`) or passwords in `.git/config` remote URLs, scripts, or CI files. Use `osxkeychain`, `gh auth`, or encrypted platform secrets.

## 2. Zero PII or Data Exports in Git
- **NEVER** commit or push `export-data/`, `.env*` (other than `.env.example`), `data/*.db*`, `firebase-data-export.json`, `registrations-export.csv`, or real attendee PII/password hashes to **any** branch (including backup/data branches like `data/*`).
- All sample/fallback fixtures in `src/content/` must remain strictly synthetic.

## 3. Code & Boundary Enforcement
- Enforce Server Component session checks (`getAdminRoleFromCookies()`) **before** querying attendee/admin DB records on every `/admin/console/**` page.
- Enforce `assertSameOrigin()`, `isValidEventSlug()`, `isSafeUrlOrRelativePath()` (rejecting `//` protocol-relative URLs), and strict RBAC on mutating admin/event endpoints.
- Escape all user-controlled values inside HTML emails and reject non-`http(s)` CTA links; sanitize download `Content-Disposition` filenames and local snapshot paths.
- Use CSPRNG (`crypto.randomInt` / `crypto.getRandomValues`) — never `Math.random()` — for access codes and reference IDs.
- Only trust proxy IP headers (`x-vercel-forwarded-for`, `cf-connecting-ip`) when the corresponding platform env marker (`VERCEL=1`, `TRUSTED_PROXY_PROVIDER=cloudflare`) is set.

## 4. Mandatory Pre-Commit & Pre-Push Verification
Before every `git commit` or `git push`:
1. Run `npm run check:secrets` to verify zero tracked secret patterns, forbidden export/env files, or remote URL credentials.
2. Inspect `git status` and `git diff --staged`.
3. Run the verification suite (`npx next typegen && npx tsc --noEmit && npm run lint && npm test && npm run build`).
4. Use the security skills under `.agents/skills/` (`security-audit`, `security-review`, `security-and-hardening`, `sharp-edges`, `typescript-security-review`, etc.) for security-sensitive changes.
