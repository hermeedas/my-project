// ─── KARIXO MULTI-CHANNEL NOTIFICATION SYSTEM ──────────────────────────────
// Fans out business notifications to In-App, Melipayamak (SMS), and Email channels.
// Robust delivery with zero blocking on failures.

import type { NotificationOperation, NotificationType } from "@/app/api/_lib/notify-types";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export interface NotificationChannelInput {
  userId: string;
  actorUserId: string;
  operation: NotificationOperation;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  metadata?: Record<string, unknown>;
}

export interface ChannelResult {
  delivered: boolean;
  channel: string;
  error?: string;
}

export interface NotificationChannel {
  readonly name: string;
  deliver(input: NotificationChannelInput): Promise<ChannelResult>;
}

/**
 * In-App Notification Channel (PostgreSQL Database persistence)
 */
export class InAppNotificationChannel implements NotificationChannel {
  readonly name = "in_app";

  async deliver(input: NotificationChannelInput): Promise<ChannelResult> {
    try {
      const { createNotification } = await import("@/app/api/_lib/notify");
      const created = await createNotification({
        userId: input.userId,
        actorUserId: input.actorUserId,
        operation: input.operation,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
        metadata: input.metadata,
      });
      return { delivered: Boolean(created), channel: this.name };
    } catch (err) {
      return {
        delivered: false,
        channel: this.name,
        error: err instanceof Error ? err.message : "unknown",
      };
    }
  }
}

/**
 * SMS Notification Channel (Melipayamak Integration)
 */
export class SmsNotificationChannel implements NotificationChannel {
  readonly name = "sms";

  async deliver(input: NotificationChannelInput): Promise<ChannelResult> {
    try {
      // In production/dev, fetch user's phone to deliver critical transactional SMS
      const [user] = await db
        .select({ phone: users.phone })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);

      if (!user?.phone) {
        return { delivered: false, channel: this.name, error: "کاربر شماره همراه ثبت شده ندارد" };
      }

      // This adapter has no approved transactional-message template or sender
      // contract. Never report successful delivery until a real integration
      // returns a provider receipt.
      return { delivered: false, channel: this.name, error: "provider_unconfigured" };
    } catch (err) {
      return {
        delivered: false,
        channel: this.name,
        error: err instanceof Error ? err.message : "unknown",
      };
    }
  }
}

/**
 * Email Notification Channel
 */
export class EmailNotificationChannel implements NotificationChannel {
  readonly name = "email";

  async deliver(input: NotificationChannelInput): Promise<ChannelResult> {
    try {
      const [user] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);

      if (!user?.email) {
        return { delivered: false, channel: this.name, error: "کاربر ایمیل ثبت شده ندارد" };
      }

      // No email provider is configured in this codebase. Do not claim
      // delivery merely because the user has an email address.
      return { delivered: false, channel: this.name, error: "provider_unconfigured" };
    } catch (err) {
      return {
        delivered: false,
        channel: this.name,
        error: err instanceof Error ? err.message : "unknown",
      };
    }
  }
}
