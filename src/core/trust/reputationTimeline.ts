// ─── REPUTATION TIMELINE — IMMUTABLE, AUDITABLE, FACTUAL ──────────────────
// No user can edit historical events.

import { db } from "@/db";
import { reputationEvents } from "@/db/schema";

export type ReputationEventType =
  | "project_completed"
  | "booking_completed"
  | "rating_received"
  | "verification_done"
  | "badge_earned"
  | "cancellation"
  | "no_show"
  | "dispute_opened"
  | "dispute_resolved"
  | "trust_level_changed"
  | "appeal_submitted"
  | "appeal_resolved";

export interface ReputationEventInput {
  specialistId: string;
  userId?: string | null;
  eventType: ReputationEventType;
  title: string;
  titleFa: string;
  description?: string;
  descriptionFa?: string;
  relatedId?: string | null;
  relatedType?: string | null;
  isPublic?: boolean;
  metadata?: Record<string, any>;
}

export async function createReputationEvent(input: ReputationEventInput) {
  const [event] = await db.insert(reputationEvents).values({
    specialistId: input.specialistId,
    userId: input.userId || null,
    eventType: input.eventType,
    title: input.title,
    titleFa: input.titleFa,
    description: input.description || null,
    descriptionFa: input.descriptionFa || null,
    relatedId: input.relatedId || null,
    relatedType: input.relatedType || null,
    isPublic: input.isPublic ?? true,
    metadata: input.metadata || {},
  } as any).returning();
  return event;
}

// Convenience helpers
export async function logProjectCompleted(specialistId: string, projectId: string) {
  return createReputationEvent({
    specialistId,
    eventType: "project_completed",
    title: "Successful Project",
    titleFa: "پروژه موفق",
    description: `Project ${projectId} completed successfully`,
    descriptionFa: `پروژه ${projectId} با موفقیت تکمیل شد`,
    relatedId: projectId,
    relatedType: "project",
  });
}

export async function logBookingCompleted(specialistId: string, bookingId: string) {
  return createReputationEvent({
    specialistId,
    eventType: "booking_completed",
    title: "Successful Booking",
    titleFa: "رزرو موفق",
    relatedId: bookingId,
    relatedType: "booking",
  });
}

export async function logVerification(specialistId: string, level: string) {
  return createReputationEvent({
    specialistId,
    eventType: "verification_done",
    title: `Verification: ${level}`,
    titleFa: `احراز هویت: ${level}`,
    relatedType: "verification",
  });
}

export async function logBadgeEarned(specialistId: string, badgeType: string, labelFa: string) {
  return createReputationEvent({
    specialistId,
    eventType: "badge_earned",
    title: `Badge Earned: ${badgeType}`,
    titleFa: `نشان کسب شد: ${labelFa}`,
    relatedType: "badge",
    metadata: { badgeType },
  });
}

export async function logCancellation(specialistId: string, bookingId: string, isNoShow: boolean = false) {
  return createReputationEvent({
    specialistId,
    eventType: isNoShow ? "no_show" : "cancellation",
    title: isNoShow ? "No Show" : "Cancellation",
    titleFa: isNoShow ? "عدم حضور" : "لغو",
    relatedId: bookingId,
    relatedType: "booking",
    isPublic: false, // private for internal, but factual
  });
}
