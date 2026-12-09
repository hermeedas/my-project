import { z } from "zod";
export const reviewReason = z.enum(["SCOPE", "EVIDENCE", "OWNERSHIP", "SECURITY", "IDENTITY", "INCOMPLETE", "OTHER"]);
export const reviewActions = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("case"), id: z.uuid(), action: z.enum(["ACCEPT_DOCUMENT","REJECT","REFER","SUSPEND"]), reason: reviewReason }),
  z.strictObject({ type: z.literal("change"), id: z.uuid(), action: z.enum(["RECOMMEND_CHANGE","CONFIRM_CHANGE","REJECT","SUSPEND"]), reason: reviewReason }),
  z.strictObject({ type: z.literal("case-read"), id: z.uuid() }),
  z.strictObject({ type: z.literal("change-read"), id: z.uuid() }),
  z.strictObject({ type: z.literal("document"), id: z.uuid() }),
  z.strictObject({ type: z.literal("policy"), slug: z.string().min(1).max(200), reason: z.enum(["REGULATORY","FRAUD_RISK","SAFETY"]) }),
]);
export type ReviewAction = z.infer<typeof reviewActions>;
