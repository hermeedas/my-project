# مسیرها و متدهای صریح Next.js

ردپای ایستا؛ تابع کمکی، تصمیم مجوز یا پاسخ عملی را اثبات نمی‌کند. OPTIONS/HEAD ضمنی Next شمرده نشده‌اند.

| URL | متدهای صریح | نشانه کنترل در فایل (نه اثبات RBAC) | فایل |
|---|---|---|---|
| `/api/admin/activity-log/export` | GET | requireRecentStepUp | `src/app/api/admin/activity-log/export/route.ts` |
| `/api/admin/activity-log` | GET | — | `src/app/api/admin/activity-log/route.ts` |
| `/api/admin/analytics` | GET | requirePlatformAdminAccess | `src/app/api/admin/analytics/route.ts` |
| `/api/admin/dashboard` | GET | — | `src/app/api/admin/dashboard/route.ts` |
| `/api/admin/disputes/[id]/decision` | POST | requireRecentStepUp | `src/app/api/admin/disputes/[id]/decision/route.ts` |
| `/api/admin/disputes/[id]` | GET | — | `src/app/api/admin/disputes/[id]/route.ts` |
| `/api/admin/disputes` | GET | — | `src/app/api/admin/disputes/route.ts` |
| `/api/admin/finance/adjustments` | GET, POST | requireRecentStepUp | `src/app/api/admin/finance/adjustments/route.ts` |
| `/api/admin/finance/fee-policies` | GET, POST | requireRecentStepUp | `src/app/api/admin/finance/fee-policies/route.ts` |
| `/api/admin/finance/payment-policies` | GET, POST | requireRecentStepUp | `src/app/api/admin/finance/payment-policies/route.ts` |
| `/api/admin/finance` | GET | — | `src/app/api/admin/finance/route.ts` |
| `/api/admin/permissions` | GET | — | `src/app/api/admin/permissions/route.ts` |
| `/api/admin/qualifications/[id]/review` | POST | — | `src/app/api/admin/qualifications/[id]/review/route.ts` |
| `/api/admin/reconciliation` | POST | requireRecentStepUp | `src/app/api/admin/reconciliation/route.ts` |
| `/api/admin/reports/[id]` | GET, POST | — | `src/app/api/admin/reports/[id]/route.ts` |
| `/api/admin/reports` | GET | — | `src/app/api/admin/reports/route.ts` |
| `/api/admin/roles/[id]` | PATCH, DELETE | requireRecentStepUp | `src/app/api/admin/roles/[id]/route.ts` |
| `/api/admin/roles/[id]/users` | GET | — | `src/app/api/admin/roles/[id]/users/route.ts` |
| `/api/admin/roles` | GET, POST | requireRecentStepUp | `src/app/api/admin/roles/route.ts` |
| `/api/admin/specialists/[id]/documents/[docId]/review` | POST | — | `src/app/api/admin/specialists/[id]/documents/[docId]/review/route.ts` |
| `/api/admin/specialists/[id]/qualifications` | GET | — | `src/app/api/admin/specialists/[id]/qualifications/route.ts` |
| `/api/admin/specialists` | GET | — | `src/app/api/admin/specialists/route.ts` |
| `/api/admin/system-users/[id]/activity` | GET | — | `src/app/api/admin/system-users/[id]/activity/route.ts` |
| `/api/admin/system-users/[id]` | GET, PATCH, DELETE | requireRecentStepUp | `src/app/api/admin/system-users/[id]/route.ts` |
| `/api/admin/system-users` | GET, POST | requireRecentStepUp | `src/app/api/admin/system-users/route.ts` |
| `/api/admin/users/[id]` | GET, PATCH | requirePlatformAdminAccess | `src/app/api/admin/users/[id]/route.ts` |
| `/api/admin/users` | GET | requirePlatformAdminAccess | `src/app/api/admin/users/route.ts` |
| `/api/admin/verification/review` | POST | — | `src/app/api/admin/verification/review/route.ts` |
| `/api/agent/logs/[id]/review` | POST | — | `src/app/api/agent/logs/[id]/review/route.ts` |
| `/api/agent/logs` | GET | — | `src/app/api/agent/logs/route.ts` |
| `/api/agent/matchmake` | POST | requireCallerUser | `src/app/api/agent/matchmake/route.ts` |
| `/api/agent/search` | POST | — | `src/app/api/agent/search/route.ts` |
| `/api/agent/support` | POST | requireCallerUser | `src/app/api/agent/support/route.ts` |
| `/api/ai/category` | POST | requireCallerUser | `src/app/api/ai/category/route.ts` |
| `/api/ai/price-estimate` | POST | requireCallerUser | `src/app/api/ai/price-estimate/route.ts` |
| `/api/appeals` | GET, POST | requireCallerUser | `src/app/api/appeals/route.ts` |
| `/api/auth/logout` | POST | — | `src/app/api/auth/logout/route.ts` |
| `/api/auth/otp/request` | POST | — | `src/app/api/auth/otp/request/route.ts` |
| `/api/auth/otp/verify` | POST | — | `src/app/api/auth/otp/verify/route.ts` |
| `/api/auth/recovery/generate` | POST, GET | requireCallerUser | `src/app/api/auth/recovery/generate/route.ts` |
| `/api/auth/recovery/verify` | POST | — | `src/app/api/auth/recovery/verify/route.ts` |
| `/api/auth/session` | GET | — | `src/app/api/auth/session/route.ts` |
| `/api/auth/sessions/[id]/revoke` | POST | requireCallerUser | `src/app/api/auth/sessions/[id]/revoke/route.ts` |
| `/api/auth/sessions` | GET, POST | requireCallerUser | `src/app/api/auth/sessions/route.ts` |
| `/api/auth/staff/login` | POST | — | `src/app/api/auth/staff/login/route.ts` |
| `/api/auth/staff/password` | POST | requireCallerUser | `src/app/api/auth/staff/password/route.ts` |
| `/api/auth/stepup/status` | GET | requireCallerUser | `src/app/api/auth/stepup/status/route.ts` |
| `/api/auth/stepup/totp/verify` | POST | requireCallerUser | `src/app/api/auth/stepup/totp/verify/route.ts` |
| `/api/auth/stepup/webauthn/options` | POST | requireCallerUser | `src/app/api/auth/stepup/webauthn/options/route.ts` |
| `/api/auth/stepup/webauthn/verify` | POST | requireCallerUser | `src/app/api/auth/stepup/webauthn/verify/route.ts` |
| `/api/auth/super-admin/bootstrap` | POST | — | `src/app/api/auth/super-admin/bootstrap/route.ts` |
| `/api/auth/totp/enroll` | POST | requireCallerUser | `src/app/api/auth/totp/enroll/route.ts` |
| `/api/auth/totp/verify` | POST | requireCallerUser | `src/app/api/auth/totp/verify/route.ts` |
| `/api/auth/webauthn/credentials` | GET, DELETE | requireCallerUser | `src/app/api/auth/webauthn/credentials/route.ts` |
| `/api/auth/webauthn/login/options` | POST | — | `src/app/api/auth/webauthn/login/options/route.ts` |
| `/api/auth/webauthn/login/verify` | POST | — | `src/app/api/auth/webauthn/login/verify/route.ts` |
| `/api/auth/webauthn/register/options` | POST | requireCallerUser | `src/app/api/auth/webauthn/register/options/route.ts` |
| `/api/auth/webauthn/register/verify` | POST | requireCallerUser | `src/app/api/auth/webauthn/register/verify/route.ts` |
| `/api/bookings/[id]` | GET, PATCH | requireCallerUser | `src/app/api/bookings/[id]/route.ts` |
| `/api/bookings/auto-release` | POST, GET | requireCallerUser | `src/app/api/bookings/auto-release/route.ts` |
| `/api/bookings` | GET, POST | requireCallerUser | `src/app/api/bookings/route.ts` |
| `/api/bookings/slots/release` | POST | requireCallerUser | `src/app/api/bookings/slots/release/route.ts` |
| `/api/bookings/slots/reserve` | POST | requireCallerUser | `src/app/api/bookings/slots/reserve/route.ts` |
| `/api/categories` | GET | — | `src/app/api/categories/route.ts` |
| `/api/chat/block` | POST | requireCallerUser | `src/app/api/chat/block/route.ts` |
| `/api/chat/conversations/[id]/clear` | POST | requireCallerUser | `src/app/api/chat/conversations/[id]/clear/route.ts` |
| `/api/chat/conversations` | GET, POST | requireCallerUser | `src/app/api/chat/conversations/route.ts` |
| `/api/chat/messages` | GET, POST | requireCallerUser | `src/app/api/chat/messages/route.ts` |
| `/api/chat/unblock` | POST | requireCallerUser | `src/app/api/chat/unblock/route.ts` |
| `/api/client/trust` | GET | requireCallerUser | `src/app/api/client/trust/route.ts` |
| `/api/explore/categories` | GET | — | `src/app/api/explore/categories/route.ts` |
| `/api/explore/requests/[id]` | GET | — | `src/app/api/explore/requests/[id]/route.ts` |
| `/api/explore/requests` | GET | — | `src/app/api/explore/requests/route.ts` |
| `/api/explore/specialists/[id]` | GET | — | `src/app/api/explore/specialists/[id]/route.ts` |
| `/api/explore/specialists` | GET | — | `src/app/api/explore/specialists/route.ts` |
| `/api/favorites` | GET, POST, DELETE | requireCallerUser | `src/app/api/favorites/route.ts` |
| `/api/feature-flags` | GET, PATCH | requireRecentStepUp | `src/app/api/feature-flags/route.ts` |
| `/api/files/[id]` | GET | requireCallerUser | `src/app/api/files/[id]/route.ts` |
| `/api/files/upload` | POST | requireCallerUser | `src/app/api/files/upload/route.ts` |
| `/api/finance/escrows/[id]/process` | POST | requireRecentStepUp | `src/app/api/finance/escrows/[id]/process/route.ts` |
| `/api/finance/export` | GET | requireRecentStepUp | `src/app/api/finance/export/route.ts` |
| `/api/finance/withdrawals/[id]/process` | POST | requireRecentStepUp | `src/app/api/finance/withdrawals/[id]/process/route.ts` |
| `/api/finance/withdrawals` | GET | — | `src/app/api/finance/withdrawals/route.ts` |
| `/api/health` | GET | — | `src/app/api/health/route.ts` |
| `/api/live` | GET | — | `src/app/api/live/route.ts` |
| `/api/locations` | GET | — | `src/app/api/locations/route.ts` |
| `/api/notifications/[id]/read` | PATCH | requireCallerUser | `src/app/api/notifications/[id]/read/route.ts` |
| `/api/notifications/read-all` | PATCH | requireCallerUser | `src/app/api/notifications/read-all/route.ts` |
| `/api/notifications` | GET | requireCallerUser | `src/app/api/notifications/route.ts` |
| `/api/offers/[id]/accept` | POST | requireCallerUser | `src/app/api/offers/[id]/accept/route.ts` |
| `/api/offers/[id]/cancel` | POST | requireCallerUser | `src/app/api/offers/[id]/cancel/route.ts` |
| `/api/offers/[id]` | PATCH | requireCallerUser | `src/app/api/offers/[id]/route.ts` |
| `/api/offers` | GET, POST | requireCallerUser | `src/app/api/offers/route.ts` |
| `/api/payments/callback` | GET | — | `src/app/api/payments/callback/route.ts` |
| `/api/payments/commission` | POST | requireCallerUser | `src/app/api/payments/commission/route.ts` |
| `/api/payments/create` | POST | requireCallerUser | `src/app/api/payments/create/route.ts` |
| `/api/payments/escrow/[requestId]` | GET | requireCallerUser | `src/app/api/payments/escrow/[requestId]/route.ts` |
| `/api/payments/quote` | GET | requireCallerUser | `src/app/api/payments/quote/route.ts` |
| `/api/payments/refund` | POST | requireCallerUser | `src/app/api/payments/refund/route.ts` |
| `/api/payments` | GET | requireCallerUser | `src/app/api/payments/route.ts` |
| `/api/payments/rules` | GET | — | `src/app/api/payments/rules/route.ts` |
| `/api/payments/verify` | POST | requireCallerUser | `src/app/api/payments/verify/route.ts` |
| `/api/payments/webhook` | POST | — | `src/app/api/payments/webhook/route.ts` |
| `/api/realtime/token` | POST | requireCallerUser | `src/app/api/realtime/token/route.ts` |
| `/api/refunds/[id]/process` | POST | requireRecentStepUp | `src/app/api/refunds/[id]/process/route.ts` |
| `/api/refunds` | GET | requireCallerUser | `src/app/api/refunds/route.ts` |
| `/api/reports` | POST | requireCallerUser | `src/app/api/reports/route.ts` |
| `/api/requests/[id]` | GET, PATCH | requireCallerUser | `src/app/api/requests/[id]/route.ts` |
| `/api/requests` | GET, POST | requireCallerUser | `src/app/api/requests/route.ts` |
| `/api/reviews` | GET, POST | — | `src/app/api/reviews/route.ts` |
| `/api/search` | GET | — | `src/app/api/search/route.ts` |
| `/api/seed` | GET | — | `src/app/api/seed/route.ts` |
| `/api/specialists/[id]/availability` | GET | — | `src/app/api/specialists/[id]/availability/route.ts` |
| `/api/specialists/me/booking-settings` | GET, POST, PUT | requireCallerUser | `src/app/api/specialists/me/booking-settings/route.ts` |
| `/api/specialists/me/booking-stats` | GET | requireCallerUser | `src/app/api/specialists/me/booking-stats/route.ts` |
| `/api/specialists/me/capabilities` | GET | requireCallerUser | `src/app/api/specialists/me/capabilities/route.ts` |
| `/api/specialists/me/cards/[id]` | PATCH, DELETE | requireCallerUser | `src/app/api/specialists/me/cards/[id]/route.ts` |
| `/api/specialists/me/cards` | GET, POST | requireCallerUser | `src/app/api/specialists/me/cards/route.ts` |
| `/api/specialists/me/documents` | POST | requireCallerUser | `src/app/api/specialists/me/documents/route.ts` |
| `/api/specialists/me/earnings` | GET | requireCallerUser | `src/app/api/specialists/me/earnings/route.ts` |
| `/api/specialists/me/escrow-release` | POST | requireCallerUser | `src/app/api/specialists/me/escrow-release/route.ts` |
| `/api/specialists/me/identity-cases/[caseId]/artifacts` | POST | requireCallerUser | `src/app/api/specialists/me/identity-cases/[caseId]/artifacts/route.ts` |
| `/api/specialists/me/identity-cases/[caseId]/challenge` | POST | requireCallerUser | `src/app/api/specialists/me/identity-cases/[caseId]/challenge/route.ts` |
| `/api/specialists/me/identity-cases/[caseId]` | GET, DELETE | requireCallerUser | `src/app/api/specialists/me/identity-cases/[caseId]/route.ts` |
| `/api/specialists/me/identity-cases` | POST | requireCallerUser | `src/app/api/specialists/me/identity-cases/route.ts` |
| `/api/specialists/me/onboarding` | GET, PATCH | requireCallerUser | `src/app/api/specialists/me/onboarding/route.ts` |
| `/api/specialists/me/portfolio/[id]` | DELETE | requireCallerUser | `src/app/api/specialists/me/portfolio/[id]/route.ts` |
| `/api/specialists/me/portfolio` | POST | requireCallerUser | `src/app/api/specialists/me/portfolio/route.ts` |
| `/api/specialists/me/qualifications` | GET | requireCallerUser | `src/app/api/specialists/me/qualifications/route.ts` |
| `/api/specialists/me` | GET, PATCH | requireCallerUser | `src/app/api/specialists/me/route.ts` |
| `/api/specialists/me/service-booking-configs` | GET, POST, PUT | requireCallerUser | `src/app/api/specialists/me/service-booking-configs/route.ts` |
| `/api/specialists/me/summary` | GET | requireCallerUser | `src/app/api/specialists/me/summary/route.ts` |
| `/api/specialists/me/trust` | GET | requireCallerUser | `src/app/api/specialists/me/trust/route.ts` |
| `/api/specialists/me/withdrawals` | GET, POST | requireCallerUser | `src/app/api/specialists/me/withdrawals/route.ts` |
| `/api/specialists` | GET | — | `src/app/api/specialists/route.ts` |
| `/api/staff/dashboard` | GET | — | `src/app/api/staff/dashboard/route.ts` |
| `/api/staff/notifications` | GET, PATCH | — | `src/app/api/staff/notifications/route.ts` |
| `/api/staff/tickets/[id]/messages` | POST | — | `src/app/api/staff/tickets/[id]/messages/route.ts` |
| `/api/staff/tickets/[id]` | GET, PATCH | — | `src/app/api/staff/tickets/[id]/route.ts` |
| `/api/staff/tickets/oversight` | GET | — | `src/app/api/staff/tickets/oversight/route.ts` |
| `/api/staff/tickets/rebalance` | POST | — | `src/app/api/staff/tickets/rebalance/route.ts` |
| `/api/staff/tickets` | GET | — | `src/app/api/staff/tickets/route.ts` |
| `/api/system/status` | GET | — | `src/app/api/system/status/route.ts` |
| `/api/tickets/[id]` | GET, POST | requireCallerUser | `src/app/api/tickets/[id]/route.ts` |
| `/api/tickets` | GET, POST | requireCallerUser | `src/app/api/tickets/route.ts` |
| `/api/users/payment-methods/[id]` | PATCH, DELETE | requireCallerUser | `src/app/api/users/payment-methods/[id]/route.ts` |
| `/api/users/payment-methods` | GET, POST | requireCallerUser | `src/app/api/users/payment-methods/route.ts` |
| `/api/users/profile/delete` | POST | requireCallerUser | `src/app/api/users/profile/delete/route.ts` |
| `/api/users/profile` | GET, PATCH | requireCallerUser | `src/app/api/users/profile/route.ts` |
| `/api/workflows/request-transition` | POST | requireCallerUser | `src/app/api/workflows/request-transition/route.ts` |
| `/download` | GET | — | `src/app/download/route.ts` |

**153 فایل / 196 متد صریح**.
