import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export type NeonSqlClient = NeonQueryFunction<false, false>;

let _sql: NeonSqlClient | null = null;
let _sqlUrl: string | null = null;

/**
 * Returns true when DATABASE_URL is configured in the environment.
 */
export function isNeonConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

/**
 * Returns a cached Neon serverless SQL client, or null when DATABASE_URL is unset.
 * Re-creates the client automatically if DATABASE_URL changes at runtime.
 */
export function getNeonSql(): NeonSqlClient | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!_sql || _sqlUrl !== url) {
    _sql = neon(url);
    _sqlUrl = url;
  }
  return _sql;
}

/**
 * Clears the cached client instance (intended for unit tests only).
 */
export function resetNeonClientForTests(): void {
  _sql = null;
  _sqlUrl = null;
}
