# نام متغیرها — بدون مقدار

> **بازتولید ۲۰۲۶-۱۲-۰۲:** ردیف‌های مربوط به Netlify/Vercel و `KARIXO_MAINTENANCE_SECRET` (endpoint حذف‌شده) از این فهرست حذف شدند؛ برای فهرست کامل به `.env.example` و `scripts/tests/run-local-*.sh` مراجعه کنید.


فقط ارجاع ثابت و نمونه؛ دسترسی پویا/destructuring و محیط اجرایی ممکن است خارج از این فهرست باشد. `NEXT_PUBLIC_` قابل انتشار است؛ نه محل نگهداری راز.

| نام | شاهدها |
|---|---|
| `AI_API_KEY` | `code: src/core/agent/KarixoAgentCore.ts; code: src/core/agent/realAiAgent.ts` |
| `AI_ENDPOINT` | `code: src/core/agent/KarixoAgentCore.ts` |
| `AI_MODEL` | `code: src/core/agent/KarixoAgentCore.ts; code: src/core/agent/realAiAgent.ts` |
| `ALLOW_TEST_AUTH` | `code: src/core/dev/devMode.ts` |
| `ALLOW_TEST_SEED` | `code: src/db/seed-db.ts` |
| `AUTH_PASSWORD_PEPPER` | `code: src/core/security/password.ts; code: src/tests/staff-password-auth.test.ts; code: scripts/hash-password.mjs; example: .env.example` |
| `BANK_PROVIDER` | `code: src/services/bank/bank-service.ts; example: .env.example` |
| `CONTEXT` | `code: src/core/dev/devMode.ts; code: src/db/seed-db.ts; code: src/tests/dev-mode-security.test.ts` |
| `DATABASE_SSL` | `code: src/db/index.ts; example: .env.example` |
| `DATABASE_URL` | `code: src/core/security/rateLimiter.ts; code: src/db/index.ts; code: src/services/otp/otp-crypto.ts; code: src/tests/api-robustness.test.ts; code: src/tests/auth-redirect.test.ts; code: src/tests/capability-engine.test.ts; code: src/tests/concurrency-safety.test.ts; code: src/tests/durable-rate-limit.test.ts; code: src/tests/identity-vocabulary.test.ts; code: src/tests/input-hardening.test.ts; code: src/tests/pool-resilience.test.ts; code: src/tests/production-hardening.test.ts; code: src/tests/rbac-drift.test.ts; code: src/tests/realtime.test.ts; code: src/tests/recovery-codes.test.ts; code: src/tests/scheduled-jobs.test.ts; code: src/tests/schema-health.test.ts; code: src/tests/search-consistency.test.ts; code: src/tests/seo-indexability.test.ts; code: src/tests/seo-local-and-opportunity.test.ts; code: src/tests/service-workflow.test.ts; code: src/tests/session-management.test.ts; code: src/tests/slot-reservation.test.ts; code: src/tests/step-up.test.ts; code: src/tests/super-admin-bootstrap.test.ts; code: src/tests/taxonomy-integrity.test.ts; code: src/tests/ticket-system.test.ts; code: src/tests/totp.test.ts; code: src/tests/webauthn.test.ts; code: scripts/migrate-kiv.ts; code: scripts/migrate.mjs; code: scripts/run-maintenance.ts; code: scripts/sync-rbac.mjs; code: scripts/sync-service-workflow.mjs; code: e2e/helpers/seed.ts; example: .env.example` |
| `DEEPSEEK_API_KEY` | `code: src/core/agent/realAiAgent.ts` |
| `E2E_BASE_URL` | `code: e2e/helpers/isolated-auth.ts; example: .env.example` |
| `GROQ_API_KEY` | `code: src/core/agent/KarixoAgentCore.ts; code: src/core/agent/realAiAgent.ts` |
| `KIV_ACTIVE_KEY_VERSION` | `example: .env.example` |
| `KIV_APP_SELF_HOSTED` | `example: .env.example` |
| `KIV_ARTIFACT_RETENTION_DAYS` | `example: .env.example` |
| `KIV_CAPTURE_ENABLED` | `example: .env.example` |
| `KIV_CASES_ENABLED` | `example: .env.example` |
| `KIV_CONSENT_VERSION` | `example: .env.example` |
| `KIV_DATABASE_SELF_HOSTED` | `example: .env.example` |
| `KIV_DATABASE_URL` | `example: .env.example` |
| `KIV_KEYRING_JSON` | `example: .env.example` |
| `KIV_MIGRATION_ALLOW_PRODUCTION` | `code: scripts/migrate-kiv.ts` |
| `KIV_POLICY_VERSION` | `example: .env.example` |
| `KIV_RATE_LIMIT_HMAC_SECRET` | `code: src/core/kiv/rate-limit.ts; example: .env.example` |
| `KIV_RETENTION_POLICY_VERSION` | `example: .env.example` |
| `KIV_STORAGE_MODE` | `example: .env.example` |
| `KIV_STORAGE_ROOT` | `example: .env.example` |
| `MELIPAYAMAK_API_URL` | `code: src/services/otp/melipayamak-provider.ts; example: .env.example` |
| `MELIPAYAMAK_PASSWORD` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/otp/melipayamak-provider.ts; code: src/services/otp/otp-crypto.ts; code: src/services/otp/otp-service.ts; example: .env.example` |
| `MELIPAYAMAK_PATTERN_ID` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/otp/melipayamak-provider.ts; code: src/services/otp/otp-service.ts; example: .env.example` |
| `MELIPAYAMAK_USERNAME` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/otp/melipayamak-provider.ts; code: src/services/otp/otp-crypto.ts; code: src/services/otp/otp-service.ts; example: .env.example` |
| `NEXT_PUBLIC_API_URL` | `code: src/core/services/apiService.ts; code: src/core/services/storageService.ts; example: .env.example` |
| `NEXT_PUBLIC_BRAND_SAMEAS` | `code: src/app/layout.tsx` |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | `code: src/app/layout.tsx` |
| `NEXT_PUBLIC_REALTIME_ENABLED` | `code: src/core/services/wsService.ts; example: .env.example` |
| `NEXT_PUBLIC_SENTRY_DSN` | `example: .env.example` |
| `NEXT_PUBLIC_SITE_URL` | `code: src/app/about/page.tsx; code: src/app/api/_lib/payments.ts; code: src/app/api/payments/callback/route.ts; code: src/app/contact/layout.tsx; code: src/app/explore/layout.tsx; code: src/app/faq/layout.tsx; code: src/app/layout.tsx; code: src/app/page.tsx; code: src/app/privacy/page.tsx; code: src/app/robots.ts; code: src/app/service/[slug]/[province]/[city]/page.tsx; code: src/app/service/[slug]/[province]/page.tsx; code: src/app/service/[slug]/page.tsx; code: src/app/services/[slug]/page.tsx; code: src/app/services/layout.tsx; code: src/app/sitemap.ts; code: src/app/specialists/[id]/layout.tsx; code: src/app/specialists/compare/layout.tsx; code: src/app/specialists/layout.tsx; code: src/app/terms/page.tsx; code: src/components/seo/ServiceSeoPage.tsx; code: src/services/payment/zarinpal-provider.ts; code: src/services/payment/zibal-provider.ts; code: src/services/seo/jsonLd.ts; code: src/services/seo/serviceSeo.ts; code: src/services/webauthn/webauthn-service.ts; code: src/tests/seo-indexability.test.ts; code: src/tests/seo-local-and-opportunity.test.ts; example: .env.example` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `code: src/app/api/system/status/route.ts; code: src/core/services/wsService.ts; example: .env.example` |
| `NEXT_PUBLIC_SUPABASE_URL` | `code: src/app/api/system/status/route.ts; code: src/core/services/wsService.ts; example: .env.example` |
| `NEXT_PUBLIC_USE_MOCK_API` | `code: src/core/services/apiService.ts; code: src/core/services/storageService.ts; code: src/services/payment/payment-provider.ts; code: src/tests/stability.test.ts; example: .env.example` |
| `NEXT_RUNTIME` | `code: src/instrumentation.ts` |
| `NODE_ENV` | `code: src/app/api/_lib/session-manager.ts; code: src/app/api/auth/logout/route.ts; code: src/app/api/payments/webhook/route.ts; code: src/app/api/users/profile/delete/route.ts; code: src/components/pwa/PWAInstallPrompt.tsx; code: src/core/dev/devMode.ts; code: src/core/security/password.ts; code: src/core/security/rateLimiter.ts; code: src/core/services/aiService.ts; code: src/core/services/loggerService.ts; code: src/db/index.ts; code: src/db/specialist-seed-data.ts; code: src/services/otp/melipayamak-provider.ts; code: src/services/otp/otp-crypto.ts; code: src/services/otp/otp-provider.ts; code: src/services/payment/payment-provider.ts; code: src/tests/dev-mode-security.test.ts; code: src/tests/financial-architecture.test.ts; code: src/tests/production-mock-payment.test.ts; code: src/tests/stability.test.ts; code: scripts/hash-password.mjs; code: scripts/migrate-kiv.ts; code: next.config.ts` |
| `NOTIFICATION_CHANNELS` | `code: src/services/notification/notification-service.ts; example: .env.example` |
| `OPENAI_API_KEY` | `code: src/core/agent/KarixoAgentCore.ts; code: src/core/agent/realAiAgent.ts` |
| `OPENROUTER_API_KEY` | `code: src/core/agent/KarixoAgentCore.ts; code: src/core/agent/realAiAgent.ts` |
| `OTP_HMAC_SECRET` | `code: src/services/otp/otp-crypto.ts; example: .env.example` |
| `OTP_PROVIDER` | `code: src/services/otp/otp-service.ts; example: .env.example` |
| `PAYMENT_GATEWAY` | `code: src/app/api/_lib/payments.ts; code: src/app/api/system/status/route.ts; code: src/services/payment/payment-service.ts; code: src/tests/financial-payment-hardening.test.ts; example: .env.example` |
| `PAYMENT_WEBHOOK_SECRET` | `code: src/app/api/payments/webhook/route.ts; code: src/services/otp/otp-crypto.ts; example: .env.example` |
| `RATE_LIMIT_BACKEND` | `code: src/core/security/rateLimiter.ts; code: src/tests/durable-rate-limit.test.ts; example: .env.example` |
| `RBAC_SYNC_ONLY` | `code: src/app/api/admin/roles/[id]/route.ts; code: src/app/api/admin/roles/route.ts; example: .env.example` |
| `RECOVERY_CODES_ENABLED` | `code: src/app/api/auth/recovery/generate/route.ts` |
| `SENTRY_AUTH_TOKEN` | `example: .env.example` |
| `SENTRY_DSN` | `code: src/core/services/loggerService.ts; example: .env.example` |
| `SENTRY_ENVIRONMENT` | `example: .env.example` |
| `SENTRY_ORG` | `code: next.config.ts; example: .env.example` |
| `SENTRY_PROJECT` | `code: next.config.ts; example: .env.example` |
| `STAFF_PASSKEY_LOGIN` | `code: src/services/webauthn/webauthn-service.ts; code: src/tests/webauthn.test.ts; example: .env.example` |
| `STAFF_TOTP_REQUIRED` | `code: src/services/otp/totp.ts; code: src/tests/totp.test.ts; example: .env.example` |
| `STEP_UP_WINDOW_SECONDS` | `code: src/services/auth/step-up-service.ts` |
| `STORAGE_PROVIDER` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/storage/storage-service.ts; example: .env.example` |
| `SUPABASE_ANON_KEY` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/storage/storage-provider.ts; example: .env.example` |
| `SUPABASE_JWT_SECRET` | `code: src/core/realtime/supabaseJwt.ts; example: .env.example` |
| `SUPABASE_SERVICE_ROLE_KEY` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/storage/storage-provider.ts; example: .env.example` |
| `SUPABASE_URL` | `code: src/app/api/admin/dashboard/route.ts; code: src/app/api/system/status/route.ts; code: src/services/storage/storage-provider.ts; example: .env.example` |
| `SUPER_ADMIN_FIRST_NAME` | `example: .env.example` |
| `SUPER_ADMIN_LAST_NAME` | `example: .env.example` |
| `SUPER_ADMIN_PASSWORD` | `code: src/tests/staff-password-auth.test.ts; example: .env.example` |
| `SUPER_ADMIN_PASSWORD_HASH` | `code: src/tests/staff-password-auth.test.ts; code: src/tests/super-admin-bootstrap.test.ts; example: .env.example` |
| `SUPER_ADMIN_PHONE` | `example: .env.example` |
| `SUPER_ADMIN_USERNAME` | `code: src/services/auth/staff-provisioning.ts; code: src/tests/staff-password-auth.test.ts; code: src/tests/super-admin-bootstrap.test.ts; example: .env.example` |
| `UPSTASH_REDIS_REST_TOKEN` | `code: src/core/security/rateLimiter.ts; example: .env.example` |
| `UPSTASH_REDIS_REST_URL` | `code: src/core/security/rateLimiter.ts; example: .env.example` |
| `WEB_AUTHN_ORIGIN` | `code: src/services/webauthn/webauthn-service.ts` |
| `WEB_AUTHN_RP_ID` | `code: src/services/webauthn/webauthn-service.ts` |
| `WEB_AUTHN_RP_NAME` | `code: src/services/webauthn/webauthn-service.ts` |
| `ZARINPAL_CALLBACK_URL` | `code: src/services/payment/zarinpal-provider.ts` |
| `ZARINPAL_MERCHANT_ID` | `code: src/app/api/system/status/route.ts; code: src/services/payment/payment-service.ts; code: src/services/payment/zarinpal-provider.ts; code: src/tests/financial-payment-hardening.test.ts; example: .env.example` |
| `ZARINPAL_SANDBOX` | `code: src/app/api/_lib/payments.ts; code: src/services/payment/payment-service.ts; code: src/services/payment/zarinpal-provider.ts; example: .env.example` |
| `ZIBAL_CALLBACK_URL` | `code: src/services/payment/zibal-provider.ts` |
| `ZIBAL_MERCHANT_KEY` | `code: src/app/api/system/status/route.ts; code: src/services/payment/payment-service.ts; code: src/services/payment/zibal-provider.ts; code: src/tests/financial-payment-hardening.test.ts; example: .env.example` |
