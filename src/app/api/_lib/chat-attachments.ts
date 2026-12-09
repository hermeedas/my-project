import { chatPrivacyFiltersEnabled, visibleChatMessage } from "./chat-personal";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messages, specialistProfiles, storedFiles } from "@/db/schema";
import { storageService } from "@/services/storage/storage-service";
import { isUuid } from "@/core/validation/identifiers";
import { storedFileIdFromAccessPath } from "./files";

const CHAT_OBJECT = /^chat\/(?:(?:minio|arvan|s3)\/v1\/)?[a-f0-9]{32}\.(?:jpg|png|webp|gif|pdf)$/i;
const LEGACY_KEY = /\/(chat\/[a-f0-9]{32}\.(?:jpg|png|webp|gif|pdf))$/i;
const CHAT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]);

export function chatAttachmentPath(messageId: string): string {
  return `/api/chat/attachments/${messageId}`;
}

/** The only old absolute URLs accepted are exact provider URLs for registered public uploads. */
export async function resolveChatFile(ownerId: string, fileId?: string | null, legacyUrl?: string | null) {
  const canonicalId = fileId ?? storedFileIdFromAccessPath(legacyUrl);
  const legacyKey = !canonicalId && typeof legacyUrl === "string" ? LEGACY_KEY.exec(legacyUrl)?.[1] : undefined;
  if ((canonicalId && !isUuid(canonicalId)) || (!canonicalId && !legacyKey)) return null;
  const [file] = await db.select().from(storedFiles).where(and(
    eq(storedFiles.ownerUserId, ownerId),
    canonicalId ? eq(storedFiles.id, canonicalId) : eq(storedFiles.objectKey, legacyKey!),
  )).limit(1);
  if (!file || file.folder.toLowerCase() !== "chat" || !CHAT_OBJECT.test(file.objectKey) || !CHAT_MIME_TYPES.has(file.contentType)) return null;
  const legacyPublic = file.visibility === "public" && file.bucket === "attachments";
  const currentPrivate = file.visibility === "private" && file.bucket === "documents";
  if (!(legacyPublic || currentPrivate) || (fileId && !currentPrivate)) return null;
  if (legacyKey && (!legacyPublic || storageService.getPublicUrl(file.objectKey, file.bucket) !== legacyUrl)) return null;
  return file;
}

export async function authorizeChatAttachment(messageId: string, caller: { id: string; role: string }) {
  const [row] = await db.select({
    attachmentUrl: messages.attachmentUrl,
    senderId: messages.senderId,
    customerId: conversations.customerId,
    specialistUserId: specialistProfiles.userId,
  }).from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .leftJoin(specialistProfiles, eq(conversations.specialistId, specialistProfiles.id))
    .where(and(eq(messages.id, messageId), visibleChatMessage(caller.id, await chatPrivacyFiltersEnabled()))).limit(1);
  if (!row?.attachmentUrl || (row.customerId !== caller.id && !(caller.role === "specialist" && row.specialistUserId === caller.id))) return null;
  return resolveChatFile(row.senderId, null, row.attachmentUrl);
}
