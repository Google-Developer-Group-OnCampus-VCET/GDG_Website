import { NextResponse } from "next/server";
import {
  createAdminSessionToken,
  getAdminCookieOptions,
  resolveAdminCredentials,
  type AdminRole,
} from "@/lib/auth";
import { checkRateLimitAsync, getClientIp } from "@/lib/rate-limit";
import { logAuditEventAsync } from "@/lib/db";

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rate = await checkRateLimitAsync(`login:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          message: "Too many login attempts. Please wait and try again.",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

    let body: {
      email?: string;
      password?: string;
    };
    try {
      body = (await request.json()) as {
        email?: string;
        password?: string;
      };
    } catch {
      return NextResponse.json(
        { error: "INVALID_REQUEST", message: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    const email = body?.email?.trim() ?? "";
    const password = body?.password?.trim() ?? "";

    let authenticated = false;
    let role: AdminRole = "admin";
    let authMethod = "passcode";
    let verifiedEmail: string | undefined;

    if (password || email) {
      // 2. Multi-role Passcode or Email & Password verification against configured env credentials:
      // Supports Master (ADMIN_MASTER_PASSCODE), Core Member (ADMIN_CORE_PASSCODE), and Volunteer (ADMIN_VOLUNTEER_PASSCODE)
      const cred = resolveAdminCredentials({
        email,
        password,
        passcode: password || email,
      });

      if (cred.authenticated && cred.role) {
        authenticated = true;
        role = cred.role;
        authMethod = cred.authMethod;
        if (cred.authMethod === "email" && email) {
          verifiedEmail = email.toLowerCase();
        }
      } else {
        await logAuditEventAsync({
          action: "AUTH_LOGIN_FAILED",
          actorRole: "system",
          actorIdentifier: email || "unknown",
          ipAddress: ip,
          userAgent: request.headers.get("user-agent") || undefined,
          details: { reason: "INVALID_CREDENTIALS" },
        });

        return NextResponse.json(
          {
            error: "INVALID_CREDENTIALS",
            message: "Invalid credentials. Please verify your passcode or organizer account.",
          },
          { status: 401 }
        );
      }
    } else {
      return NextResponse.json(
        { error: "MISSING_CREDENTIALS", message: "Passcode or email credentials are required." },
        { status: 400 }
      );
    }

    if (!authenticated) {
      return NextResponse.json(
        { error: "UNAUTHORIZED", message: "Authentication failed." },
        { status: 401 }
      );
    }

    let token: string;
    try {
      token = await createAdminSessionToken(role, verifiedEmail);
    } catch (err) {
      console.error("Admin session signing unavailable: secrets not configured:", (err as Error).message);
      return NextResponse.json(
        {
          error: "AUTH_NOT_CONFIGURED",
          message: "Authentication service temporarily unavailable.",
        },
        { status: 503 }
      );
    }

    const cookieOptions = getAdminCookieOptions();
    const defaultRedirect =
      role === "volunteer"
        ? "/admin/console/events/dev-to-cloud/check-in"
        : "/admin/console";

    const response = NextResponse.json({
      success: true,
      role,
      authMethod,
      redirectUrl: defaultRedirect,
      message: `Authenticated successfully as ${
        role === "admin" ? "Master Admin" : role === "core" ? "Core Member" : "Volunteer Desk"
      }.`,
    });

    response.cookies.set(cookieOptions.name, token, {
      httpOnly: cookieOptions.httpOnly,
      secure: cookieOptions.secure,
      sameSite: cookieOptions.sameSite,
      path: cookieOptions.path,
      maxAge: cookieOptions.maxAge,
    });

    await logAuditEventAsync({
      action: "AUTH_LOGIN",
      actorRole: role,
      actorIdentifier: verifiedEmail || (role === "admin" ? "Master Admin" : role === "core" ? "Core Member" : "Volunteer Desk"),
      ipAddress: ip,
      userAgent: request.headers.get("user-agent") || undefined,
      details: {
        role,
        authMethod,
        redirectUrl: defaultRedirect,
      },
    });

    return response;
  } catch (err) {
    console.error("Admin login error:", err);
    return NextResponse.json(
      { error: "SERVER_ERROR", message: "Failed to process admin login." },
      { status: 500 }
    );
  }
}
