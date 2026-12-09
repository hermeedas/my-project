-- Non-destructive rollback: disable CHAT_UPLOAD_QUOTA_ENABLED consistently
-- before switching binaries. Retain unresolved object keys for reconciliation.
SELECT 1;
