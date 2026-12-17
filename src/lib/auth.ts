/**
 * Admin Authentication & Session Management
 *
 * Provides HMAC-SHA256 signed session tokens using the Web Crypto API
 * (crypto.subtle) ensuring zero external dependencies and 100% compatibility
 * across Next.js Server Components, Route Handlers, Middleware, and Edge runtimes.
 */

export const ADMIN_COOKIE_NAME = "gdg_admin_session";
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours

export type AdminRole = "admin" | "core" | "volunteer";

export function getAdminPasscode(): string {
  return (process.env.ADMIN_PASSWORD || "").trim();
}

export function getMasterPasscode(): string {
  return (process.env.ADMIN_MASTER_PASSCODE || "").trim();
}

export function getCorePasscode(): string {
  return (process.env.ADMIN_CORE_PASSCODE || "").trim();
}

export function getVolunteerPasscode(): string {
  return (process.env.ADMIN_VOLUNTEER_PASSCODE || "").trim();
}

export function getAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || "").trim();
}

export function getAuthorizedAdminEmails(): string[] {
  const rawList = [
    process.env.ADMIN_EMAILS || "",
    getAdminEmail(),
  ]
    .join(",")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  return Array.from(new Set(rawList));
}

export function isAuthorizedAdminEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const allowlist = getAuthorizedAdminEmails();
  return allowlist.some((allowed) => constantTimeEqual(normalized, allowed));
}

export function getSessionSigningSecret(): string {
  return (process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_SECRET || "").trim();
}

export interface AdminSessionPayload {
  role: AdminRole;
  email?: string;
  authMethod?: string;
  codeVersion?: string;
  issuedAt: number;
  expiresAt: number;
}

/**
 * Signs data using HMAC-SHA256 via Web Crypto API.
 */
async function hmacSign(data: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant-time string equality check without early length-mismatch exits.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= ca ^ cb;
  }
  return mismatch === 0;
}

async function getRoleCodeVersion(role: AdminRole, secret: string): Promise<string> {
  const material =
    role === "admin"
      ? `admin:${getMasterPasscode()}\0${getAdminPasscode()}`
      : role === "core"
        ? `core:${getCorePasscode()}`
        : `volunteer:${getVolunteerPasscode()}`;
  const sig = await hmacSign(material, secret);
  return sig.slice(0, 16);
}

/**
 * Encodes an object to a Base64 string safely across runtimes.
 */
function toBase64(obj: unknown): string {
  const jsonStr = JSON.stringify(obj);
  if (typeof btoa === "function") {
    return btoa(jsonStr);
  }
  return Buffer.from(jsonStr).toString("base64");
}

/**
 * Decodes a Base64 string safely across runtimes.
 */
function fromBase64<T>(str: string): T | null {
  try {
    let jsonStr: string;
    if (typeof atob === "function") {
      jsonStr = atob(str);
    } else {
      jsonStr = Buffer.from(str, "base64").toString("utf-8");
    }
    return JSON.parse(jsonStr) as T;
  } catch {
    return null;
  }
}

/**
 * Generates an HMAC-signed session token for the admin session.
 */
export async function createAdminSessionToken(
  role: AdminRole = "admin",
  email?: string
): Promise<string> {
  const secret = getSessionSigningSecret();
  if (!secret) {
    throw new Error("ADMIN_SESSION_SECRET (or ADMIN_SECRET) must be configured.");
  }

  const now = Date.now();
  const payload: AdminSessionPayload = {
    role,
    email: email || undefined,
    codeVersion: await getRoleCodeVersion(role, secret),
    issuedAt: now,
    expiresAt: now + SESSION_DURATION_MS,
  };

  const payloadEncoded = toBase64(payload);
  const signature = await hmacSign(payloadEncoded, secret);

  return `${payloadEncoded}.${signature}`;
}

/**
 * Extracts and decodes the verified admin session payload from a token.
 */
export async function getAdminSessionPayload(
  token: string | undefined | null
): Promise<AdminSessionPayload | null> {
  if (!token || typeof token !== "string") return null;

  const secret = getSessionSigningSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadEncoded, signature] = parts;
  if (!payloadEncoded || !signature) return null;

  const expectedSignature = await hmacSign(payloadEncoded, secret);

  if (!constantTimeEqual(signature, expectedSignature)) {
    return null;
  }

  const payload = fromBase64<AdminSessionPayload>(payloadEncoded);
  if (!payload || !["admin", "core", "volunteer"].includes(payload.role)) {
    return null;
  }

  // Check timestamps (reject NaN / non-finite values or expired tokens)
  if (
    typeof payload.issuedAt !== "number" ||
    !Number.isFinite(payload.issuedAt) ||
    typeof payload.expiresAt !== "number" ||
    !Number.isFinite(payload.expiresAt) ||
    Date.now() > payload.expiresAt
  ) {
    return null;
  }

  // Ensure passcode rotation invalidates existing tokens for that role
  const expectedVersion = await getRoleCodeVersion(payload.role, secret);
  if (typeof payload.codeVersion !== "string" || !constantTimeEqual(payload.codeVersion, expectedVersion)) {
    return null;
  }

  return payload;
}

/**
 * Verifies an admin session token's authenticity and expiration.
 */
export async function verifyAdminSessionToken(token: string | undefined | null): Promise<boolean> {
  const payload = await getAdminSessionPayload(token);
  return Boolean(payload);
}

export interface AuthCredentialResult {
  authenticated: boolean;
  role?: AdminRole;
  authMethod: string;
}

/**
 * Resolves credentials across the 3 configured console roles from environment variables:
 * 1. Master Admin (ADMIN_MASTER_PASSCODE / ADMIN_SECRET / ADMIN_PASSWORD): Full access.
 * 2. Core Members (ADMIN_CORE_PASSCODE): Read-only view for event details, roster, attendance stats, and exports.
 * 3. Volunteers (ADMIN_VOLUNTEER_PASSCODE): Dedicated check-in terminal & direct participant attendance marking.
 */
export function resolveAdminCredentials(credentials: {
  email?: string;
  password?: string;
  passcode?: string;
}): AuthCredentialResult {
  const emailInput = credentials.email?.trim() || "";
  const passwordInput = credentials.password?.trim() || "";
  const passcodeInput = credentials.passcode?.trim() || "";

  const masterCode = getMasterPasscode();
  const coreCode = getCorePasscode();
  const volunteerCode = getVolunteerPasscode();
  const adminCode = getAdminPasscode();

  // 1. Passcode mode or single-field credential (never allow email passcode alone if password is also supplied)
  const targetCode =
    passcodeInput ||
    (passwordInput && !emailInput ? passwordInput : "") ||
    (emailInput && !passwordInput ? emailInput : "");

  if (targetCode) {
    if (
      (masterCode && constantTimeEqual(targetCode, masterCode)) ||
      (adminCode && constantTimeEqual(targetCode, adminCode))
    ) {
      return { authenticated: true, role: "admin", authMethod: "master" };
    }
    if (coreCode && constantTimeEqual(targetCode, coreCode)) {
      return { authenticated: true, role: "core", authMethod: "core" };
    }
    if (volunteerCode && constantTimeEqual(targetCode, volunteerCode)) {
      return { authenticated: true, role: "volunteer", authMethod: "volunteer" };
    }
  }

  // 2. Email & Password mode (both fields supplied): requires email + password match
  if (emailInput && passwordInput) {
    const cleanEmail = emailInput.toLowerCase();
    const cleanPass = passwordInput;

    if (
      masterCode &&
      constantTimeEqual(cleanEmail, masterCode.toLowerCase()) &&
      constantTimeEqual(cleanPass, masterCode)
    ) {
      return { authenticated: true, role: "admin", authMethod: "master" };
    }

    if (
      coreCode &&
      constantTimeEqual(cleanEmail, coreCode.toLowerCase()) &&
      constantTimeEqual(cleanPass, coreCode)
    ) {
      return { authenticated: true, role: "core", authMethod: "core" };
    }

    if (
      volunteerCode &&
      constantTimeEqual(cleanEmail, volunteerCode.toLowerCase()) &&
      constantTimeEqual(cleanPass, volunteerCode)
    ) {
      return { authenticated: true, role: "volunteer", authMethod: "volunteer" };
    }

    // Configured admin email and password check
    if (verifyAdminEmailPassword(emailInput, passwordInput)) {
      return { authenticated: true, role: "admin", authMethod: "email" };
    }
  }

  return { authenticated: false, authMethod: "none" };
}

/**
 * Verifies an entered password against configured access passcodes.
 */
export function verifyAdminPassword(input: string): boolean {
  if (!input) return false;
  const clean = input.trim();
  const candidates = [
    getAdminPasscode().trim(),
    getMasterPasscode().trim(),
    getCorePasscode().trim(),
    getVolunteerPasscode().trim(),
  ].filter(Boolean);
  return candidates.some((expected) => constantTimeEqual(clean, expected));
}

/**
 * Verifies an entered email and password against configured admin credentials.
 */
export function verifyAdminEmailPassword(emailInput: string, passwordInput: string): boolean {
  if (!emailInput || !passwordInput) return false;
  const cleanEmail = emailInput.trim().toLowerCase();
  const cleanPassword = passwordInput.trim();

  // 1. Configured Admin Email & Password
  const configuredEmail = getAdminEmail().trim().toLowerCase();
  const configuredPassword = getAdminPasscode().trim();
  if (
    configuredEmail &&
    configuredPassword &&
    constantTimeEqual(cleanEmail, configuredEmail) &&
    constantTimeEqual(cleanPassword, configuredPassword)
  ) {
    return true;
  }

  // 2. Role-specific passcode credentials from environment variables
  const masterCode = getMasterPasscode().trim();
  if (masterCode && constantTimeEqual(cleanEmail, masterCode) && constantTimeEqual(cleanPassword, masterCode)) {
    return true;
  }
  const coreCode = getCorePasscode().trim();
  if (coreCode && constantTimeEqual(cleanEmail, coreCode) && constantTimeEqual(cleanPassword, coreCode)) {
    return true;
  }
  const volunteerCode = getVolunteerPasscode().trim();
  if (volunteerCode && constantTimeEqual(cleanEmail, volunteerCode) && constantTimeEqual(cleanPassword, volunteerCode)) {
    return true;
  }

  return false;
}

/**
 * Restricts post-login redirect targets to internal /admin/console routes.
 */
export function sanitizeAdminNextUrl(rawNext: string | null | undefined): string {
  if (!rawNext || typeof rawNext !== "string") return "/admin/console";
  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/admin/console") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n\t]/.test(trimmed)
  ) {
    return "/admin/console";
  }
  const charAfterPrefix = trimmed.charAt("/admin/console".length);
  if (
    charAfterPrefix !== "" &&
    charAfterPrefix !== "/" &&
    charAfterPrefix !== "?" &&
    charAfterPrefix !== "#"
  ) {
    return "/admin/console";
  }
  return trimmed;
}

/**
 * Extracts and returns the full admin session from a standard Request.
 */
export async function getAdminSessionFromRequest(request: Request): Promise<AdminSessionPayload | null> {
  const cookieHeader = request.headers.get("cookie") || "";
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (key !== ADMIN_COOKIE_NAME) continue;

    const rawVal = trimmed.slice(eqIndex + 1).trim();
    let token: string;
    try {
      token = decodeURIComponent(rawVal);
    } catch {
      token = rawVal;
    }
    return getAdminSessionPayload(token);
  }

  return null;
}

/**
 * Extracts the authenticated role from a Request.
 */
export async function getAdminRoleFromRequest(request: Request): Promise<AdminRole | null> {
  const session = await getAdminSessionFromRequest(request);
  return session?.role ?? null;
}

/**
 * Determines whether the request is from a Master Admin.
 */
export async function isMasterAdminAuthenticated(request: Request): Promise<boolean> {
  const role = await getAdminRoleFromRequest(request);
  return role === "admin";
}

/**
 * Extracts and verifies the admin session cookie from a standard Request.
 */
export async function isAdminRequestAuthenticated(request: Request): Promise<boolean> {
  const session = await getAdminSessionFromRequest(request);
  return Boolean(session);
}

/**
 * Standard cookie options for the admin session.
 */
export function getAdminCookieOptions(): {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
} {
  return {
    name: ADMIN_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_DURATION_MS / 1000),
  };
}

/**
 * Extracts and decodes the verified admin session payload directly from server component cookies.
 */
export async function getAdminSessionFromCookies(): Promise<AdminSessionPayload | null> {
  try {
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
    return getAdminSessionPayload(token);
  } catch {
    return null;
  }
}

/**
 * Extracts the admin role directly from server component cookies.
 */
export async function getAdminRoleFromCookies(): Promise<AdminRole | null> {
  const session = await getAdminSessionFromCookies();
  return session?.role ?? null;
}

// ==============================================================================
// Standalone Volunteer / Staff Check-in Portal (/checkin) Authentication
// ==============================================================================

export const CHECKIN_PORTAL_COOKIE_NAME = "gdg_checkin_session";

export function getCheckinPortalPasscode(): string {
  return (process.env.CHECKIN_PORTAL_PASSCODE || "").trim();
}

export function verifyCheckinPortalPasscode(input: string): boolean {
  const expected = getCheckinPortalPasscode();
  if (!expected || !input) return false;
  return constantTimeEqual(input.trim(), expected);
}

async function getCheckinCodeVersion(secret: string): Promise<string> {
  const sig = await hmacSign(`checkin:${getCheckinPortalPasscode()}`, secret);
  return sig.slice(0, 16);
}

export async function createCheckinPortalToken(): Promise<string> {
  const secret = getSessionSigningSecret();
  if (!secret) {
    throw new Error("Session signing secret is not configured.");
  }
  const now = Date.now();
  const payload = {
    scope: "checkin-portal",
    codeVersion: await getCheckinCodeVersion(secret),
    issuedAt: now,
    expiresAt: now + SESSION_DURATION_MS,
  };
  const encodedPayload = toBase64(payload);
  const signature = await hmacSign(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

export async function verifyCheckinPortalToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const secret = getSessionSigningSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return false;

  const expectedSig = await hmacSign(encodedPayload, secret);
  if (!constantTimeEqual(signature, expectedSig)) return false;

  const decoded = fromBase64<{ scope?: string; codeVersion?: string; expiresAt?: number }>(encodedPayload);
  if (!decoded || decoded.scope !== "checkin-portal") return false;
  if (
    typeof decoded.expiresAt !== "number" ||
    !Number.isFinite(decoded.expiresAt) ||
    Date.now() > decoded.expiresAt
  ) {
    return false;
  }
  const expectedVersion = await getCheckinCodeVersion(secret);
  if (typeof decoded.codeVersion !== "string" || !constantTimeEqual(decoded.codeVersion, expectedVersion)) {
    return false;
  }
  return true;
}

export async function isCheckinPortalAuthenticated(request: Request): Promise<boolean> {
  const cookieHeader = request.headers.get("cookie") || "";
  const prefix = `${CHECKIN_PORTAL_COOKIE_NAME}=`;
  const match = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix));
  const token = match ? decodeURIComponent(match.slice(prefix.length)) : undefined;
  return verifyCheckinPortalToken(token);
}

export async function isCheckinPortalAuthenticatedFromCookies(): Promise<boolean> {
  try {
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const token = cookieStore.get(CHECKIN_PORTAL_COOKIE_NAME)?.value;
    return verifyCheckinPortalToken(token);
  } catch {
    return false;
  }
}

export function getCheckinPortalCookieOptions(): {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
} {
  return {
    name: CHECKIN_PORTAL_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_DURATION_MS / 1000),
  };
}


