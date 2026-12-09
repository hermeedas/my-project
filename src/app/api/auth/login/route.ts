import { NextRequest, NextResponse } from "next/server";
import { resolveLegacyLoginTarget } from "@/core/auth/legacy-login-dispatch";
import { POST as staffLogin } from "@/app/api/auth/staff/login/route";
import { POST as otpRequest } from "@/app/api/auth/otp/request/route";
import { POST as otpVerify } from "@/app/api/auth/otp/verify/route";

const MAX_BODY_BYTES = 16 * 1024;

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Backwards-compatible adapter for clients still posting to /api/auth/login.
 * The generic route had been removed when public OTP and staff password login
 * were separated, so requests received a framework 404. This adapter only
 * dispatches to those existing guarded handlers; it implements no credential
 * checks, session creation, rate limiting, or account lookup of its own.
 *
 * Public clients use one request with phone, then the same URL with phone+code.
 * Organizational clients use username+password and keep all staff-entry rules.
 */
export async function POST(req: NextRequest) {
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "BODY_TOO_LARGE" }, { status: 413 });
  }

  let body: unknown;
  try {
    // Read only the bounded clone so the original request body remains
    // available to the delegated guarded handler.
    const bytes = await readBoundedBody(req.clone());
    if (bytes === null) {
      return NextResponse.json({ error: "BODY_TOO_LARGE" }, { status: 413 });
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  switch (resolveLegacyLoginTarget(body)) {
    case "staff-password":
      return staffLogin(req);
    case "otp-verify":
      return otpVerify(req);
    case "otp-request":
      return otpRequest(req);
    default:
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: "برای ورود عمومی شماره تلفن و برای ورود سازمانی نام کاربری و رمز عبور ارسال کنید",
        },
        { status: 400 },
      );
  }
}
