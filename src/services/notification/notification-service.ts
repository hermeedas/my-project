// ─── KARIXO NOTIFICATION SERVICE ───────────────────────────────────────────
// Single entry point for creating notifications. Business events call this
// service — never a channel implementation directly.
//
// Channel model: NOTIFICATION_CHANNELS env selects the active channels
// (comma-separated, e.g. "in_app,sms"). Each channel is an implementation of
// NotificationChannel.

import type { NotificationOperation, NotificationType } from "@/app/api/_lib/notify-types";
import { getUserNotifications, markNotificationRead } from "@/app/api/_lib/notify";
import type {
  NotificationChannel,
  NotificationChannelInput,
  ChannelResult,
} from "./notification-channels";
import {
  InAppNotificationChannel,
  SmsNotificationChannel,
  EmailNotificationChannel,
} from "./notification-channels";

export interface SendNotificationInput {
  userId: string;
  actorUserId: string;
  operation: NotificationOperation;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  metadata?: Record<string, unknown>;
}

function resolveChannels(): NotificationChannel[] {
  const configured = (process.env.NOTIFICATION_CHANNELS || "in_app,sms")
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean);

  const channels: NotificationChannel[] = [];
  for (const name of configured) {
    switch (name) {
      case "in_app":
        channels.push(new InAppNotificationChannel());
        break;
      case "sms":
        channels.push(new SmsNotificationChannel());
        break;
      case "email":
        channels.push(new EmailNotificationChannel());
        break;
      default:
        break;
    }
  }

  // Always include in-app channel as baseline
  if (!channels.some((c) => c.name === "in_app")) {
    channels.unshift(new InAppNotificationChannel());
  }

  return channels;
}

export class NotificationService {
  private channels: NotificationChannel[] | null = null;

  private getChannels(): NotificationChannel[] {
    if (!this.channels) this.channels = resolveChannels();
    return this.channels;
  }

  setChannelsForTesting(c: NotificationChannel[] | null) {
    this.channels = c;
  }

  /** Fans out to every active channel in parallel. Failures are non-fatal. */
  async send(input: SendNotificationInput): Promise<ChannelResult[]> {
    const activeChannels = this.getChannels();
    const promises = activeChannels.map(async (channel) => {
      try {
        return await channel.deliver(input);
      } catch (err) {
        return {
          delivered: false,
          channel: channel.name,
          error: err instanceof Error ? err.message : "unknown",
        };
      }
    });

    return Promise.all(promises);
  }

  async create(input: SendNotificationInput): Promise<ChannelResult[]> {
    return this.send(input);
  }

  async broadcast(
    inputs: SendNotificationInput[]
  ): Promise<Array<{ userId: string; results: ChannelResult[] }>> {
    const all: Array<{ userId: string; results: ChannelResult[] }> = [];
    for (const input of inputs) {
      all.push({ userId: input.userId, results: await this.send(input) });
    }
    return all;
  }

  async listForUser(userId: string) {
    return getUserNotifications(userId);
  }

  async markRead(userId: string, notificationId: string) {
    return markNotificationRead(userId, notificationId);
  }
}

export const notificationService = new NotificationService();
export type { NotificationChannelInput, ChannelResult };
