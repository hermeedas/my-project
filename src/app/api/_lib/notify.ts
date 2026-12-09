// ─── KARIXO NOTIFICATION SERVICE (server-side) ────────────────────────────
// Persistence layer for user notifications. Notification insertion is signed
// over the complete row and active PostgreSQL transaction; table INSERT is not
// granted to the application role. All reads/mutations remain recipient-bound.

import { createHmac, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import { notifications } from "@/db/schema";
import type { NotificationOperation, NotificationType } from "./notify-types";

export interface NotificationOutput {
  id: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  isRead: boolean;
  createdAt: string;
}

type NotificationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface CreateNotificationInput {
  userId: string;
  actorUserId?: string;
  operation: NotificationOperation;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  metadata?: Record<string, unknown>;
}

function notificationSigningKey(): Buffer {
  const value = process.env.DATABASE_RLS_CONTEXT_SECRET;
  if (!value || !/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error("DATABASE_RLS_CONTEXT_SECRET must be a dedicated 256-bit hex secret");
  }
  return Buffer.from(value, "hex");
}

async function insertSignedNotification(input: CreateNotificationInput, connection?: NotificationTransaction): Promise<NotificationOutput | null> {
  const id = randomUUID();
  const nonce = randomUUID();
  const body = input.body ?? null;
  const link = input.link ?? null;
  const metadata = input.metadata ?? {};
  const write = async (tx: NotificationTransaction) => {
    // Let PostgreSQL serialize the canonical JSONB representation and transaction
    // id; the HMAC then binds every inserted field to this one transaction.
    const payloadResult = await tx.execute(sql`SELECT txid_current()::text AS xid,
      jsonb_build_array('karixo.notification.v1'::text, txid_current()::text, ${nonce}::text,
        ${id}::text, ${input.userId}::text, ${input.type}::text, ${input.title}::text,
        ${body}::text, ${link}::text, ${JSON.stringify(metadata)}::jsonb, ${input.operation}::text)::text AS payload`);
    const proof = payloadResult.rows[0] as { xid?: string; payload?: string } | undefined;
    if (!proof?.xid || !proof.payload) throw new Error("Notification transaction proof unavailable");
    const signature = createHmac("sha256", notificationSigningKey()).update(proof.payload, "utf8").digest("hex");
    const result = await tx.execute(sql`SELECT id,type,title,body,link,is_read,created_at
      FROM public.karixo_rls_create_notification(
        ${id}::uuid, ${input.userId}, ${input.type}::public.notification_type,
        ${input.title}, ${body}, ${link}, ${JSON.stringify(metadata)}::jsonb,
        ${input.operation}, ${nonce}::uuid, ${proof.xid}::bigint, ${signature}
      )`);
    const row = result.rows[0] as {
      id: string; type: string; title: string; body: string | null; link: string | null;
      is_read: boolean; created_at: Date | string;
    } | undefined;
    if (!row) return null;
    return {
      id: row.id, type: row.type, title: row.title, body: row.body ?? undefined,
      link: row.link ?? undefined, isRead: row.is_read,
      createdAt: new Date(row.created_at).toISOString(),
    };
  };
  const operation = () => connection ? write(connection) : db.transaction(write);

  return input.actorUserId
    ? runWithRlsUserIdentity({ kind: "user", subject: input.actorUserId }, operation)
    : operation();
}

export async function createNotification(
  input: CreateNotificationInput,
  connection?: NotificationTransaction,
): Promise<NotificationOutput | null> {
  if (!input.userId || !input.title || (!input.actorUserId && input.operation !== "ticket_routing_system")) return null;
  try {
    return await insertSignedNotification(input, connection);
  } catch (error) {
    // The chat message workflow deliberately shares its transaction with the
    // notification. Re-throw there so message+inbox remain atomic; other event
    // delivery keeps its established non-fatal behavior.
    if (connection) throw error;
    return null;
  }
}

export async function getUserNotifications(userId: string): Promise<NotificationOutput[]> {
  const rows = await db.select().from(notifications).where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt));
  return rows.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body ?? undefined,
    link: n.link ?? undefined, isRead: n.isRead, createdAt: n.createdAt.toISOString() }));
}

export async function markNotificationRead(userId: string, id: string): Promise<boolean> {
  const [row] = await db.update(notifications)
    .set({ isRead: true, readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
    .returning({ id: notifications.id });
  return !!row;
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  await db.update(notifications).set({ isRead: true, readAt: new Date() })
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
}
