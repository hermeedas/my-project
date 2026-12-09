import { randomBytes } from "crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { specialistProfiles, storedFiles, verificationDocuments, requests, offers, users } from "@/db/schema";
import { resolvePermissionsForUser } from "./authorization";
import { isStaffRole } from "@/core/security/accountStatus";
import { isPrivateS3Key } from "@/services/storage/arvan-s3";
import { bucketForFolder, type StorageBucket } from "@/services/storage/storage-provider";

export const PRIVATE_FOLDERS = new Set([
  "verification",
  "documents",
  "document",
  "files",
]);

export function isPrivateFolder(folder: string): boolean {
  const normalized = folder.trim().toLowerCase();
  return normalized === "chat" || PRIVATE_FOLDERS.has(normalized);
}

export function randomObjectKey(folder: string, ext: string): string {
  const token = randomBytes(16).toString("hex");
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
  return `${folder}/${token}.${safeExt}`;
}

export function accessUrlForFile(id: string): string {
  return `/api/files/${id}`;
}

export async function recordStoredFile(input: {
  ownerUserId: string;
  bucket: StorageBucket | string;
  objectKey: string;
  folder: string;
  contentType: string;
  byteSize: number;
  visibility: "public" | "private";
}): Promise<{ id: string }> {
  const [row] = await db
    .insert(storedFiles)
    .values({
      ownerUserId: input.ownerUserId,
      bucket: String(input.bucket),
      objectKey: input.objectKey,
      folder: input.folder,
      contentType: input.contentType,
      byteSize: input.byteSize,
      visibility: input.visibility,
    })
    .returning({ id: storedFiles.id });
  return { id: row.id };
}

export async function publicS3Media(id: string) {
  const [file] = await db.select().from(storedFiles).where(and(eq(storedFiles.id, id), eq(storedFiles.visibility, "public"))).limit(1);
  if (!file || !isPrivateS3Key(file.objectKey) || !["avatars", "portfolios"].includes(file.bucket) ||
      bucketForFolder(file.folder) !== file.bucket || isPrivateFolder(file.folder) || !file.contentType.startsWith("image/")) return null;
  return file;
}

export async function isOwnedRequestAttachment(path: string, userId: string) {
  const id = storedFileIdFromAccessPath(path);
  if (!id) return false;
  const [file] = await db.select({ key: storedFiles.objectKey }).from(storedFiles).where(and(
    eq(storedFiles.id, id), eq(storedFiles.ownerUserId, userId), eq(storedFiles.visibility, "private"), eq(storedFiles.bucket, "attachments"))).limit(1);
  return !!file && isPrivateS3Key(file.key);
}

export async function authorizeStoredFile(
  fileId: string,
  caller: { id: string; role: string; mustChangePassword?: boolean }
): Promise<typeof storedFiles.$inferSelect | null> {
  const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, fileId)).limit(1);
  if (!file) return null;
  const folder = file.folder.toLowerCase();
  // Chat files have exactly one download boundary: the message route. A
  // registered upload ID is a send handle, not an alternative download URL.
  if (folder === "chat") return null;
  if (file.visibility === "public") return isPrivateFolder(folder) ? null : file;
  if (file.visibility !== "private") return null;
  if (file.bucket === "attachments" && isPrivateS3Key(file.objectKey)) {
    if (file.ownerUserId === caller.id) return file;
    if (caller.role !== "specialist" || caller.mustChangePassword) return null;
    const [related] = await db.select({ id: requests.id }).from(requests)
      .innerJoin(specialistProfiles, eq(specialistProfiles.userId, caller.id))
      .leftJoin(offers, and(eq(offers.requestId, requests.id), eq(offers.specialistId, specialistProfiles.id)))
      .where(and(eq(requests.userId, file.ownerUserId), sql`${requests.attachments} @> ${JSON.stringify([accessUrlForFile(file.id)])}::jsonb`,
        or(sql`${requests.status} IN ('waiting_for_offers', 'offers_received')`, eq(requests.selectedSpecialistId, specialistProfiles.id), sql`${offers.id} IS NOT NULL`))).limit(1);
    return related ? file : null;
  }
  if (file.bucket !== "documents" || !PRIVATE_FOLDERS.has(folder)) return null;
  if (file.ownerUserId === caller.id) return file;
  if (!isStaffRole(caller.role) || caller.mustChangePassword) return null;
  const permissions = await resolvePermissionsForUser(caller);
  if (!permissions.includes("*") && !permissions.includes("admin.specialists.verify")) return null;
  // Staff may access a submitted document, not unrelated/unsubmitted uploads.
  const [submission] = await db.select({ id: verificationDocuments.id }).from(verificationDocuments)
    .innerJoin(specialistProfiles, eq(verificationDocuments.specialistId, specialistProfiles.id))
    .innerJoin(users, eq(users.id, specialistProfiles.userId))
    .where(and(eq(verificationDocuments.fileUrl, accessUrlForFile(file.id)), eq(specialistProfiles.userId, file.ownerUserId),
      eq(users.role, "specialist"), eq(users.isActive, true), sql`${users.deletedAt} IS NULL`, sql`${users.suspendedAt} IS NULL`))
    .limit(1);
  if (!submission) return null;
  // The optional identity catalog is separate; case evidence uses the scoped
  // review endpoint, never the general staff document-download permission.
  const catalog = await db.execute(sql`SELECT to_regclass('public.professional_credentials') IS NOT NULL AS present`);
  if (catalog.rows[0]?.present === true) {
    const linked = await db.execute(sql`SELECT 1 FROM public.professional_credentials pc
      JOIN verification_documents d ON d.id=pc.document_id
      WHERE d.file_url=${accessUrlForFile(file.id)} LIMIT 1`);
    if (linked.rows.length) return null;
  }
  return file;
}

const FILE_ACCESS_PATH = /^\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export function storedFileIdFromAccessPath(value: unknown): string | null {
  return typeof value === "string" ? FILE_ACCESS_PATH.exec(value)?.[1] ?? null : null;
}

/**
 * KYC / verification documents may only reference a private object the
 * caller already uploaded. Public https:// URLs and other users' files
 * are rejected so a specialist cannot persist a publicly reachable KYC image.
 */
export async function resolveOwnedPrivateDocumentUrl(
  fileUrl: string,
  ownerUserId: string
): Promise<string | null> {
  const id = storedFileIdFromAccessPath(fileUrl.trim());
  if (!id) return null;
  const [file] = await db.select().from(storedFiles).where(eq(storedFiles.id, id)).limit(1);
  if (!file) return null;
  if (file.ownerUserId !== ownerUserId) return null;
  if (file.visibility !== "private" || !PRIVATE_FOLDERS.has(file.folder.toLowerCase()) || file.bucket !== "documents") return null;
  return accessUrlForFile(file.id);
}

export { bucketForFolder };
