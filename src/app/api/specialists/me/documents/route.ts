import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { verificationDocuments } from "@/db/schema";
import { requireCallerUser } from "../../../_lib/slice";
import { requireCapability } from "../../../_lib/capability";
import { logActivity } from "../../../_lib/activity";
import { resolveOwnedPrivateDocumentUrl } from "../../../_lib/files";
import { ALLOWED_DOCUMENT_TYPES } from "@/db/service-requirements";

// ─── SPECIALIST VERIFICATION DOCUMENTS ─────────────────────────────────────
// POST /api/specialists/me/documents
//   { documentType, fileUrl }  → adds a document pending staff review.
// Files themselves go through the global upload endpoint (/api/files/upload).

// One definition, shared with the verification form the specialist fills in and
// with the `document_type` CHECK constraint added in migration 0032 — the
// accepted types, their labels and their descriptions can no longer diverge.
const ALLOWED_TYPES: readonly string[] = ALLOWED_DOCUMENT_TYPES;

export async function POST(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;

  // ── Central capability gate (F-2 remediation) ────────────────────────
  // The gate is the OUTER authorization check and runs BEFORE the request
  // body is parsed (defense in depth: an unauthorized caller cannot
  // consume server resources to parse a malicious body). The gate reads
  // only the SESSION and the database, so it does not need the body.
  //
  // The `documents` capability is baseline (enabled at registration), so
  // the gate is functionally a no-op for legitimate specialists in the
  // middle of verification. Its job is to refuse `ACCOUNT_BLOCKED`
  // explicitly: a suspended account that still has a live session
  // cookie cannot upload documents while suspended. The session cookie
  // is independent of `users.suspendedAt`; `requireCallerUser` already
  // re-checks suspension (returning 401), but the central gate is the
  // single source of truth and is defense-in-depth on top.
  const capGate = await requireCapability(auth.callerUser, "documents");
  if (!capGate.ok) return capGate.res;
  const profileId = capGate.specialistId;

  try {
    const body = await req.json();
    const documentType = String(body.documentType ?? "");
    const fileUrl = String(body.fileUrl ?? "").trim();

    if (!ALLOWED_TYPES.includes(documentType)) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "نوع مدرک معتبر نیست" },
        { status: 400 }
      );
    }
    if (!fileUrl || fileUrl.length > 500) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "فایل مدرک معتبر نیست" },
        { status: 400 }
      );
    }

    const privateUrl = await resolveOwnedPrivateDocumentUrl(fileUrl, auth.callerUser.user.id);
    if (!privateUrl) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "مدرک باید از مسیر بارگذاری خصوصی کاریکسو باشد" },
        { status: 400 }
      );
    }

    const [inserted] = await db
      .insert(verificationDocuments)
      .values({
        specialistId: profileId,
        documentType,
        fileUrl: privateUrl,
        status: "pending",
      })
      .returning();

    await logActivity({
      userId: auth.callerUser.user.id,
      action: "verification_document_uploaded",
      entityType: "verification_document",
      entityId: inserted.id,
      metadata: { documentType },
    });

    return NextResponse.json({
      success: true,
      message: "مدرک بارگذاری شد و در انتظار بررسی است",
      data: {
        id: inserted.id,
        documentType: inserted.documentType,
        fileUrl: inserted.fileUrl,
        status: inserted.status,
        createdAt: inserted.createdAt.toISOString(),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: "اطلاعات مدرک معتبر نیست" },
      { status: 400 }
    );
  }
}
