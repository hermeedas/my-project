import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { getKivPool, type KivDbClient } from "@/core/kiv/database";
import { KivMultipartError, MAX_KIV_MULTIPART_BYTES, MAX_KIV_FILE_BYTES, parseKivMultipart } from "@/core/kiv/multipart";
import { requireCallerUser } from "../../../../../_lib/slice";
import { requireCapability } from "../../../../../_lib/capability";
import { enforceKivRateLimit } from "@/core/kiv/rate-limit";
import { isKivCaptureEnabled, getKivRetentionPolicy } from "@/core/kiv/config";
import { attachKivArtifact, checkKivArtifactUploadEligibility } from "@/core/kiv/repository";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import {
  deleteEncryptedKivArtifact,
  KivStorageError,
  resolveKivLocalStorageConfig,
  writeEncryptedKivArtifact,
  type KivArtifactKind,
} from "@/core/kiv/storage";

export const runtime = "nodejs";
export const maxDuration = 30;

const artifactKindSchema = z.enum([
  "national_card_front",
  "national_card_back",
  "selfie",
  "liveness_video",
  "hand_challenge_video",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_IMAGE_PIXELS = 30_000_000;

function isMissingKivSchema(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "42P01";
}

function isVideoKind(kind: KivArtifactKind): boolean {
  return kind === "liveness_video" || kind === "hand_challenge_video";
}

function sniffMime(bytes: Buffer): string | null {
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp") return "video/mp4";
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

function mapStorageError(error: unknown): NextResponse {
  if (error instanceof KivStorageError) {
    return NextResponse.json({ error: "KIV_STORAGE_NOT_READY", message: "ذخیره‌سازی خصوصی KIV آماده نیست" }, { status: 503 });
  }
  return NextResponse.json({ error: "KIV_UPLOAD_ERROR", message: "ذخیرهٔ امن مدرک انجام نشد" }, { status: 500 });
}

/**
 * Uploads one encrypted KIV artifact to a durable, self-hosted filesystem.
 * This endpoint intentionally refuses serverless/edge runtimes; it
 * must not forward sensitive media to the existing Supabase storage provider.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ caseId: string }> }
) {
  if (!isSameOriginKivMutation(req)) {
    return NextResponse.json({ error: "ORIGIN_NOT_ALLOWED", message: "مبدأ درخواست معتبر نیست" }, { status: 403 });
  }
  const auth = await requireCallerUser(req);
  if (!auth.ok) return auth.res;
  if (!isKivCaptureEnabled()) {
    return NextResponse.json({ error: "NOT_FOUND", message: "دریافت مدرک KIV هنوز فعال نیست" }, { status: 404 });
  }

  const gate = await requireCapability(auth.callerUser, "documents");
  if (!gate.ok) return gate.res;

  const limited = await enforceKivRateLimit(
    req,
    "kiv:artifact:upload",
    { max: 10, windowMs: 60 * 60 * 1000 },
    auth.callerUser.user.id
  );
  if (limited) return limited;

  const { caseId } = await params;
  if (!UUID.test(caseId)) return NextResponse.json({ error: "NOT_FOUND", message: "پرونده یافت نشد" }, { status: 404 });

  let storageConfig;
  try {
    storageConfig = resolveKivLocalStorageConfig();
  } catch (error) {
    return mapStorageError(error);
  }
  const retentionPolicy = getKivRetentionPolicy();
  if (!retentionPolicy) {
    return NextResponse.json({ error: "KIV_RETENTION_POLICY_REQUIRED", message: "سیاست نگهداشت KIV تأیید نشده است" }, { status: 503 });
  }

  try {
    const eligibility = await checkKivArtifactUploadEligibility({ caseId, specialistId: gate.specialistId });
    if (eligibility !== "eligible") {
      const status = eligibility === "not_found" ? 404 : eligibility === "expired" ? 410 : eligibility === "consent_missing" ? 403 : 409;
      const code = eligibility === "not_found" ? "NOT_FOUND" : eligibility === "expired" ? "CASE_EXPIRED" : eligibility === "consent_missing" ? "CONSENT_REQUIRED" : "CASE_NOT_READY";
      return NextResponse.json({ error: code, message: "این پرونده اکنون فایل جدید نمی‌پذیرد" }, { status });
    }
  } catch (error) {
    if (isMissingKivSchema(error)) {
      return NextResponse.json({ error: "KIV_NOT_READY", message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است" }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_CASE_ERROR", message: "امکان بررسی پرونده وجود ندارد" }, { status: 500 });
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_KIV_MULTIPART_BYTES)) {
    return NextResponse.json({ error: "REQUEST_TOO_LARGE", message: "درخواست فایل بیش از حد مجاز است" }, { status: 413 });
  }

  let multipart;
  try {
    multipart = await parseKivMultipart(req);
  } catch (error) {
    const multipartError = error instanceof KivMultipartError ? error.code : "invalid_multipart";
    const oversized = multipartError === "request_too_large" || multipartError === "file_too_large";
    if (multipartError === "too_many_concurrent_uploads") {
      return NextResponse.json({ error: "UPLOAD_BUSY", message: "در حال حاضر دریافت فایل شلوغ است؛ کمی بعد دوباره تلاش کنید" }, { status: 503, headers: { "Retry-After": "5" } });
    }
    return NextResponse.json(
      { error: oversized ? "REQUEST_TOO_LARGE" : "INVALID_MULTIPART", message: oversized ? "درخواست فایل بیش از حد مجاز است" : "فایل ارسالی معتبر نیست" },
      { status: oversized ? 413 : 400 }
    );
  }
  const parsedKind = artifactKindSchema.safeParse(multipart.artifactKind);
  if (!parsedKind.success) {
    multipart.file.fill(0);
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "نوع مدرک یا فایل معتبر نیست" }, { status: 400 });
  }
  const artifactKind: KivArtifactKind = parsedKind.data;
  const video = isVideoKind(artifactKind);
  const challengeId = multipart.challengeId;
  const challengeNonce = multipart.challengeNonce;

  if (video) {
    if (!UUID.test(challengeId) || !/^[A-Za-z0-9_-]{43}$/.test(challengeNonce)) {
      multipart.file.fill(0);
      return NextResponse.json({ error: "CHALLENGE_REQUIRED", message: "ویدئو باید به challenge معتبر متصل باشد" }, { status: 400 });
    }
  } else if (challengeId || challengeNonce) {
    multipart.file.fill(0);
    return NextResponse.json({ error: "UNEXPECTED_CHALLENGE", message: "برای این نوع مدرک challenge مجاز نیست" }, { status: 400 });
  }

  const byteLimit = MAX_KIV_FILE_BYTES;
  if (multipart.file.length <= 0 || multipart.file.length > byteLimit) {
    multipart.file.fill(0);
    return NextResponse.json({ error: "FILE_SIZE_INVALID", message: "حجم فایل خارج از محدودهٔ مجاز است" }, { status: 413 });
  }

  const plaintext = multipart.file;
  const contentType = sniffMime(plaintext);
  if (!contentType || (video ? !contentType.startsWith("video/") : !contentType.startsWith("image/"))) {
    plaintext.fill(0);
    return NextResponse.json({ error: "FILE_TYPE_INVALID", message: "نوع واقعی فایل با مدرک مورد انتظار سازگار نیست" }, { status: 400 });
  }

  if (!video) {
    try {
      const metadata = await sharp(plaintext, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: "error" }).metadata();
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
        plaintext.fill(0);
        return NextResponse.json({ error: "IMAGE_DIMENSIONS_INVALID", message: "ابعاد تصویر خارج از محدودهٔ مجاز است" }, { status: 400 });
      }
    } catch {
      plaintext.fill(0);
      return NextResponse.json({ error: "IMAGE_DECODE_FAILED", message: "تصویر قابل پردازش نیست" }, { status: 400 });
    }
  }

  let stored;
  try {
    stored = await writeEncryptedKivArtifact({
      root: storageConfig.root,
      keyring: storageConfig.keyring,
      caseId,
      artifactKind,
      plaintext,
    });
  } catch (error) {
    return mapStorageError(error);
  } finally {
    // Drop the route's reference as soon as durable ciphertext has been made.
    // Node buffers cannot be guaranteed to be physically zeroized by JS runtime.
    plaintext.fill(0);
  }

  let client: KivDbClient | null = null;
  let commitAttempted = false;
  let keepObject = false;
  try {
    client = await getKivPool().connect();
    await client.query("BEGIN");
    const result = await attachKivArtifact(client, {
      caseId,
      specialistId: gate.specialistId,
      actorId: auth.callerUser.user.id,
      artifactKind,
      objectKey: stored.objectKey,
      sha256: stored.sha256,
      contentType,
      byteSize: stored.byteSize,
      encryptionKeyVersion: stored.encryptionKeyVersion,
      retentionPolicyVersion: retentionPolicy.version,
      retentionUntil: new Date(Date.now() + retentionPolicy.days * 24 * 60 * 60 * 1000),
      ...(video ? { challenge: { id: challengeId, nonce: challengeNonce } } : {}),
    });

    if (result.kind === "expired") {
      commitAttempted = true;
      await client.query("COMMIT");
      await deleteEncryptedKivArtifact(storageConfig.root, stored.objectKey).catch(() => undefined);
      keepObject = true;
      return NextResponse.json({ error: "CASE_EXPIRED", message: "مهلت پرونده پایان یافته است" }, { status: 410 });
    }
    if (result.kind !== "accepted") {
      await client.query("ROLLBACK");
      const status = result.kind === "not_found" ? 404 : result.kind === "consent_missing" ? 403 : result.kind === "challenge_invalid" ? 409 : 409;
      const code = result.kind === "not_found" ? "NOT_FOUND" : result.kind === "consent_missing" ? "CONSENT_REQUIRED" : result.kind === "challenge_invalid" ? "CHALLENGE_INVALID" : "CASE_NOT_READY";
      return NextResponse.json({ error: code, message: "مدرک برای این پرونده پذیرفته نشد" }, { status });
    }

    commitAttempted = true;
    await client.query("COMMIT");
    keepObject = true;
    return NextResponse.json({
      success: true,
      data: { artifactId: result.artifactId, status: result.status, processingQueued: result.processingQueued },
    }, { status: 201 });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    if (isMissingKivSchema(error)) {
      return NextResponse.json({ error: "KIV_NOT_READY", message: "زیرساخت پروندهٔ احراز هویت هنوز آماده نشده است" }, { status: 503 });
    }
    return NextResponse.json({ error: "KIV_UPLOAD_ERROR", message: "ثبت امن مدرک انجام نشد" }, { status: 500 });
  } finally {
    client?.release();
    if (!keepObject && !commitAttempted) {
      await deleteEncryptedKivArtifact(storageConfig.root, stored.objectKey).catch(() => undefined);
    } else if (!keepObject && commitAttempted) {
      // COMMIT outcome can be ambiguous after a network failure. Preserve the
      // ciphertext rather than risk a committed DB row pointing to a deleted file.
      // The local orphan sweeper must reconcile this rare case.
    }
  }
}
