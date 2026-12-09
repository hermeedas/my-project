-- KARIXO Migration 0030: one open dispute per request (dispute hardening)
-- Additive, idempotent.
--
-- A request may have at most ONE open arbitration case at a time. The
-- application enforces this with a pre-check inside the ticket->dispute
-- promotion transaction; this partial unique index makes it a hard DB
-- invariant even under concurrent filings (the same check is also what the
-- escrow DISPUTE_HOLD path queries, so the index doubles as its hot path).
-- Closed/settled cases are excluded so a request can be re-filed later.

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_disputes_one_open_per_request"
ON "disputes" ("request_id")
WHERE "status" <> 'closed';
