import { NextRequest, NextResponse } from "next/server";
import { revokeSession, getSessionToken, SESSION_COOKIE } from "../../_lib/session-manager";
import { allowsBrowserMutation } from "../../_lib/request-origin";
import { safeServiceErrorCode } from "@/core/observability/error-code";

const headers = { "Cache-Control": "private, no-store" };

// Logout: revokes the server-side session and clears the HttpOnly cookie.
export async function POST(req: NextRequest) {
  if (!allowsBrowserMutation(req)) return NextResponse.json({ error: "ORIGIN_FORBIDDEN" }, { status: 403, headers });
  const token = getSessionToken(req);
  try {
    if (token) await revokeSession(token);
  } catch (error) {
    console.warn("Session logout unconfirmed", { code: safeServiceErrorCode(error) });
    return NextResponse.json({ error: "LOGOUT_UNCONFIRMED" }, { status: 503, headers });
  }

  const response = NextResponse.json({
    success: true,
    message: "با موفقیت خارج شدید",
  }, { headers });
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
