import { NextRequest, NextResponse } from "next/server";
import { requireCallerUser } from "../../../_lib/slice";
import { authorizeChatAttachment } from "../../../_lib/chat-attachments";
import { enforceRateLimit } from "../../../_lib/rate-limit";
import { RATE_LIMITS } from "@/core/security/rateLimiter";
import { storageService } from "@/services/storage/storage-service";
import { isUuid } from "@/core/validation/identifiers";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) {
    auth.res.headers.set("Cache-Control", headers["Cache-Control"]);
    return auth.res;
  }
  const limited = await enforceRateLimit(req, "chat:attachment", RATE_LIMITS.fileAccess, auth.callerUser.user.id);
  if (limited) return limited;
  const { id } = await params;
  const file = isUuid(id) ? await authorizeChatAttachment(id, auth.callerUser.user) : null;
  if (!file) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers });
  const url = await storageService.getSignedUrl(file.objectKey, 60, file.bucket);
  // Mock has no downloadable bytes. Never pretend a download succeeded.
  if (!url || url.startsWith("/mock-storage/")) {
    return NextResponse.json({ error: "FILE_UNAVAILABLE" }, { status: 503, headers });
  }
  return NextResponse.redirect(url, { status: 302, headers });
}
