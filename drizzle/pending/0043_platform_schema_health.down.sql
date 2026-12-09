-- Keep supporting indexes and the audit table during application rollback.
-- Up is IF NOT EXISTS: it cannot prove whether a given relation predated it,
-- and an empty audit table can still be required by an older binary. A later,
-- explicitly approved cleanup must compare pre/post catalog snapshots and
-- remove only candidate-owned indexes. Never drop audit evidence here.
SELECT 1;
