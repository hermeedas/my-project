-- Keep an uncertain/in-flight provider refund from being accompanied by a
-- second active refund request for the same request. Refuse to hide any
-- pre-existing duplicate in-flight rows; an operator must reconcile those
-- records before this uniqueness constraint can be safely installed.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "refunds"
    WHERE "status" IN ('requested', 'under_review', 'approved', 'processing')
    GROUP BY "request_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot install refund active-request index: duplicate active refunds require reconciliation';
  END IF;
END $$;

DROP INDEX IF EXISTS "idx_refunds_one_active_per_request";
CREATE UNIQUE INDEX "idx_refunds_one_active_per_request"
  ON "refunds" ("request_id")
  WHERE "status" IN ('requested', 'under_review', 'approved', 'processing');
