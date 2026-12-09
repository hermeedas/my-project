import { sql } from "drizzle-orm";
import { db } from "@/db";
import { storedFiles } from "@/db/schema";

export const CHAT_UPLOAD_QUOTA_BYTES = 100 * 1024 * 1024;

type Reservation = { userId: string; key: string; byteSize: number };

/** Serialize admission per owner across replicas. No DB transaction spans the remote PUT. */
export async function reserveChatUpload({ userId, key, byteSize }: Reservation): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 719304102))`);
    const result = await tx.execute<{ admitted: number }>(sql`
      INSERT INTO public.chat_upload_reservations (object_key, owner_user_id, byte_size)
      SELECT ${key}, ${userId}, ${byteSize}
      WHERE ${byteSize}::bigint
        + (SELECT COALESCE(SUM(GREATEST(byte_size, 0)), 0) FROM public.stored_files WHERE owner_user_id = ${userId} AND lower(folder) = 'chat')
        + (SELECT COALESCE(SUM(byte_size), 0) FROM public.chat_upload_reservations WHERE owner_user_id = ${userId})
        <= ${CHAT_UPLOAD_QUOTA_BYTES}
      RETURNING 1 AS admitted`);
    return result.rows.length === 1;
  }, { isolationLevel: "read committed" });
}

export async function registerReservedChatUpload({ userId, key, byteSize }: Reservation, contentType: string) {
  return db.transaction(async (tx) => {
    const result = await tx.execute(sql`
      DELETE FROM public.chat_upload_reservations
      WHERE owner_user_id=${userId} AND object_key=${key} AND byte_size=${byteSize}
      RETURNING object_key`);
    if (result.rows.length !== 1) throw new Error("CHAT_UPLOAD_RESERVATION_MISSING");
    const [file] = await tx.insert(storedFiles).values({ ownerUserId: userId, objectKey: key, byteSize,
      contentType, bucket: "documents", folder: "chat", visibility: "private" }).returning({ id: storedFiles.id });
    return file;
  });
}

/** Only for a definitive rejection. Timeout/unknown and failed registration stay accounted for. */
export async function releaseRejectedChatUpload({ userId, key }: Reservation) {
  await db.execute(sql`DELETE FROM public.chat_upload_reservations WHERE owner_user_id=${userId} AND object_key=${key}`);
}
