import { resolveSiteOrigin } from "@/lib/email";

const SAFE_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidEventSlug(slug: string): boolean {
  return Boolean(slug && slug.length <= 120 && SAFE_SLUG_REGEX.test(slug));
}

export function sanitizeFilenameSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100) || "export";
}

/**
 * Allows relative app paths (starting with a single `/`, never `//`) or http(s) URLs.
 */
export function isSafeUrlOrRelativePath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("//")) return false;
  if (trimmed.startsWith("/")) {
    return !/[\r\n\t\\]/.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validates same-origin browser metadata on cookie-authenticated mutating requests
 * to defend against cross-site and sibling-subdomain CSRF attacks.
 */
export function assertSameOrigin(request: Request): { ok: true } | { ok: false; reason: string } {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return { ok: false, reason: "Cross-site requests are not allowed." };
  }

  const allowedHosts = new Set<string>();
  const hostHeader = request.headers.get("host")?.trim().toLowerCase();
  if (hostHeader) allowedHosts.add(hostHeader);

  try {
    const requestUrl = new URL(request.url);
    if (requestUrl.host) allowedHosts.add(requestUrl.host.toLowerCase());
  } catch {
    // ignore malformed request.url
  }

  try {
    const canonicalOrigin = new URL(resolveSiteOrigin());
    if (canonicalOrigin.host) allowedHosts.add(canonicalOrigin.host.toLowerCase());
  } catch {
    // ignore
  }

  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (!allowedHosts.has(originHost)) {
        return { ok: false, reason: "Request origin does not match allowed host." };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Invalid Origin header." };
    }
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    try {
      const refererHost = new URL(refererHeader).host.toLowerCase();
      if (!allowedHosts.has(refererHost)) {
        return { ok: false, reason: "Request referer does not match allowed host." };
      }
    } catch {
      return { ok: false, reason: "Invalid Referer header." };
    }
  }

  return { ok: true };
}
