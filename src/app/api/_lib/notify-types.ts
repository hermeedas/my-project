// ─── KARIXO NOTIFICATION TYPES ─────────────────────────────────────────────
// Shared notification-type vocabulary (matches the DB enum).

export type NotificationOperation =
  | "chat_message"
  | "request_lifecycle"
  | "review_event"
  | "offer_event"
  | "payment_event"
  | "withdrawal_event"
  | "ticket_event"
  | "ticket_routing_system"
  | "agent_matchmaking";

export type NotificationType =
  | "info"
  | "success"
  | "warning"
  | "error"
  | "chat"
  | "payment"
  | "verification"
  | "request"
  | "offer"
  | "system";
