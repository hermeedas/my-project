// ─── DOCUMENT VALIDITY — the ONE definition of "this document is usable" ────
// A verification document historically counted as "approved" forever once an
// admin approved it. `verification_documents.expires_at` existed but nothing
// read it. From now on (fail-closed):
//
//   approved + (no expires_at OR expires_at > now)  → effective "approved"
//   approved + expires_at <= now                     → effective "expired"
//   anything else                                    → its own status
//
// Expiry NEVER rewrites history: the row keeps status='approved' and its past
// review (reviewed_by/at/note). Only the effective, current usability changes.
// Every gate (identity recompute, verification policy, capability context,
// admin review, UI badges) must derive usability from this helper instead of
// comparing raw status strings.

export type DocumentStatusValue =
  | "pending"
  | "approved"
  | "rejected"
  | "suspended"
  | "expired"
  | (string & {});

export interface DocumentLike {
  status: string;
  expiresAt?: Date | string | null;
}

/** The effective status of a document at `now` (defaults to current time). */
export function effectiveDocumentStatus(
  doc: DocumentLike,
  now: Date = new Date()
): DocumentStatusValue {
  if (doc.status !== "approved") return doc.status;
  if (!doc.expiresAt) return "approved";
  const expiry = doc.expiresAt instanceof Date ? doc.expiresAt : new Date(doc.expiresAt);
  if (Number.isNaN(expiry.getTime())) return "approved"; // unparsable legacy value → keep, never crash
  return expiry.getTime() > now.getTime() ? "approved" : "expired";
}

/** True only when the document counts as usable evidence right now. */
export function isDocumentEffective(
  doc: DocumentLike,
  now: Date = new Date()
): boolean {
  return effectiveDocumentStatus(doc, now) === "approved";
}

/**
 * Latest-effective-status-per-document-type map. Input rows must be newest
 * first (the callers order by submitted_at desc). An approved-but-expired
 * newest row yields "expired" — gates treat it as not approved, while the UI
 * can render the expiry state instead of silently dropping the slot.
 */
export function latestEffectiveByType(
  docs: readonly (DocumentLike & { documentType: string })[],
  now: Date = new Date()
): Record<string, DocumentStatusValue> {
  const map: Record<string, DocumentStatusValue> = {};
  for (const doc of docs) {
    if (doc.documentType in map) continue;
    map[doc.documentType] = effectiveDocumentStatus(doc, now);
  }
  return map;
}

/**
 * Parses the optional `expiresAt` field from an admin review payload.
 *   undefined → "leave unchanged"   null → "clear expiry"
 *   string    → ISO date/datetime, must be a valid date strictly in the future
 */
export function parseExpiresAtInput(
  value: unknown
): { ok: true; value: Date | null | undefined } | { ok: false; message: string } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === "") return { ok: true, value: null };
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    return { ok: false, message: "تاریخ انقضا معتبر نیست" };
  }
  if (date.getTime() <= Date.now()) {
    return { ok: false, message: "تاریخ انقضا باید در آینده باشد" };
  }
  return { ok: true, value: date };
}
