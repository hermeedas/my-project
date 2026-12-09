-- Read-only audit for known development/demo rows and records linked to them.
-- Run only with an authorized read-only PostgreSQL role, e.g.:
--   psql "$READ_ONLY_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/audit-demo-fixtures.sql
-- Counts only are returned; this script performs no writes or deletions.

BEGIN TRANSACTION READ ONLY;

WITH
  demo_users(id) AS (VALUES
    ('usr_superadmin_dev'),
    ('usr_verified_specialist_dev'),
    ('usr_unverified_specialist_dev'),
    ('usr_customer_dev'),
    ('usr_support_dev'),
    ('usr_spc_001'), ('usr_spc_002'), ('usr_spc_003'), ('usr_spc_004'),
    ('usr_spc_005'), ('usr_spc_006'), ('usr_spc_007'), ('usr_spc_008'),
    ('usr_spc_009'), ('usr_spc_010'), ('usr_spc_011'), ('usr_spc_012'),
    ('usr_spc_013'), ('usr_spc_014'), ('usr_spc_015'), ('usr_spc_016')
  ),
  demo_specialists(id) AS (VALUES
    ('spc_001'), ('spc_002'), ('spc_003'), ('spc_004'),
    ('spc_005'), ('spc_006'), ('spc_007'), ('spc_008'),
    ('spc_009'), ('spc_010'), ('spc_011'), ('spc_012'),
    ('spc_013'), ('spc_014'), ('spc_015'), ('spc_016'),
    ('spc_verified_dev'), ('spc_unverified_dev')
  ),
  demo_requests(id) AS (VALUES ('req_001')),
  demo_clients(id) AS (VALUES ('cli_usr_customer_dev')),
  demo_staff_phones(phone) AS (VALUES
    ('09120000001'), ('09120000002'), ('09120000003'), ('09120000004'), ('09120000005')
  ),
  demo_notification_bodies(body) AS (VALUES
    ('TIC-004 — مشکل در ثبت درخواست'),
    ('کاربر از تاخیر متخصص شکایت کرده است'),
    ('حسین رضایی — ۴۰۵,۰۰۰ تومان'),
    ('TXN-118 در درگاه ناموفق بود'),
    ('۸ پرونده احراز هویت در صف بررسی است'),
    ('DSP-003 — خدمات ناقص'),
    ('نظر گزارش‌شده در انتظار بررسی'),
    ('۳ تلاش ناموفق ورود از IP ناشناس'),
    ('نسخه پشتیبان شبانه با موفقیت ذخیره شد'),
    ('افزایش تاخیر پاسخ در سرویس پیامک')
  )
)
SELECT 'development_or_curated_users' AS surface, count(*)::bigint AS matching_rows
FROM users WHERE id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'development_or_curated_specialist_profiles', count(*)::bigint
FROM specialist_profiles WHERE id IN (SELECT id FROM demo_specialists)
UNION ALL
SELECT 'development_requests', count(*)::bigint
FROM requests WHERE id IN (SELECT id FROM demo_requests) OR user_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_offers', count(*)::bigint
FROM offers
WHERE request_id IN (SELECT id FROM demo_requests)
   OR user_id IN (SELECT id FROM demo_users)
   OR specialist_id IN (SELECT id FROM demo_specialists)
UNION ALL
SELECT 'related_payments', count(*)::bigint
FROM payments
WHERE request_id IN (SELECT id FROM demo_requests)
   OR user_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_transactions', count(*)::bigint
FROM transactions
WHERE request_id IN (SELECT id FROM demo_requests)
   OR user_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_escrows', count(*)::bigint
FROM escrows
WHERE request_id IN (SELECT id FROM demo_requests)
   OR specialist_id IN (SELECT id FROM demo_specialists)
   OR client_id IN (SELECT id FROM demo_clients)
UNION ALL
SELECT 'related_bookings', count(*)::bigint
FROM bookings
WHERE request_id IN (SELECT id FROM demo_requests)
   OR user_id IN (SELECT id FROM demo_users)
   OR specialist_id IN (SELECT id FROM demo_specialists)
   OR client_id IN (SELECT id FROM demo_clients)
UNION ALL
SELECT 'related_reviews', count(*)::bigint
FROM reviews
WHERE request_id IN (SELECT id FROM demo_requests)
   OR specialist_id IN (SELECT id FROM demo_specialists)
   OR reviewer_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_conversations', count(*)::bigint
FROM conversations
WHERE request_id IN (SELECT id FROM demo_requests)
   OR customer_id IN (SELECT id FROM demo_users)
   OR specialist_id IN (SELECT id FROM demo_specialists)
UNION ALL
SELECT 'related_messages', count(*)::bigint
FROM messages
WHERE sender_id IN (SELECT id FROM demo_users)
   OR conversation_id IN (
     SELECT id FROM conversations
     WHERE request_id IN (SELECT id FROM demo_requests)
        OR customer_id IN (SELECT id FROM demo_users)
        OR specialist_id IN (SELECT id FROM demo_specialists)
   )
UNION ALL
SELECT 'related_user_notifications', count(*)::bigint
FROM notifications WHERE user_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_user_activity', count(*)::bigint
FROM user_activity_logs WHERE user_id IN (SELECT id FROM demo_users)
UNION ALL
SELECT 'related_agent_audit_logs', count(*)::bigint
FROM agent_audit_logs
WHERE user_id IN (SELECT id FROM demo_users)
   OR entity_id IN (SELECT id FROM demo_requests)
   OR entity_id IN (SELECT id FROM demo_specialists)
UNION ALL
SELECT 'curated_specialist_service_links', count(*)::bigint
FROM specialist_services WHERE specialist_id IN (SELECT id FROM demo_specialists)
UNION ALL
SELECT 'legacy_demo_staff_notifications', count(*)::bigint
FROM staff_notifications WHERE body IN (SELECT body FROM demo_notification_bodies)
UNION ALL
SELECT 'legacy_demo_system_users', count(*)::bigint
FROM system_users WHERE phone IN (SELECT phone FROM demo_staff_phones);

ROLLBACK;
