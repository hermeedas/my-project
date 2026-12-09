# کاریکسو (Karixo)

پلتفرم حرفه‌ای بازار خدمات آنلاین — Persian RTL Service Marketplace.

## 🌟 Features

- 🇮🇷 **Persian-First:** 100% RTL, Vazirmatn font, Jalali dates, Persian numbers.
- 👥 **Multi-Role:** Client, Specialist, Moderator, Support Agent, Financial Manager, Admin, Super Admin.
- 🔐 **Two separate credential worlds:** clients/specialists sign in with phone + SMS OTP, while staff (moderator → super admin) sign in at their own URL with **username + password** (scrypt + pepper, lockout, TOTP second factor). See [`docs/staff-auth.md`](docs/staff-auth.md) and [`docs/auth-entries.md`](docs/auth-entries.md).
- 📋 **Request/Offer Marketplace:** Clients create requests, specialists submit offers.
- 💰 **Protected Payment:** Gateway-tracked payments, policy-based fees, refunds, disputes and settlement — KARIXO is not a custodial wallet.
- 🔒 **Contact Protection:** Direct contact unlocks according to contract and service policy, not payment alone.
- ⚖️ **Dynamic Commission Engine:** Fully configurable rates per category/specialist.
- 💬 **Secure Messaging:** Client ↔ Specialist messaging with unread counts (REST-based; realtime push delivery on the roadmap).
- ⭐ **Reviews & Ratings:** 5-star system with reputation tracking.
- 🛡️ **Verification System:** Document upload, admin approval workflow.
- 🎫 **Dispute Resolution:** Full dispute lifecycle with admin arbitration.
- 🎛️ **Feature Flags:** Enable/disable features without code changes.
- 📊 **Analytics & Audit Logs:** Full activity tracking.
- 🎨 **Premium Dark UI:** Apple-quality design with Tailwind v4.

## 🏗️ Architecture

```
src/
├── app/                    # Next.js 16 App Router pages
│   ├── (client)/          # Client dashboard, requests, payment
│   ├── (specialist)/      # Specialist dashboard, opportunities
│   ├── (admin)/           # Admin panel: users, finance, disputes
│   ├── chat/              # Messaging workspace (REST + polling)
│   ├── services/          # SEO-friendly service browsing
│   ├── login/, register/  # PUBLIC entry: phone + OTP (client/specialist)
│   ├── admin/login/       # organizational entries — one per staff audience:
│   ├── super-admin/login/ #   /admin/login, /super-admin/login, /moderator/login,
│   ├── moderator/login/   #   /finance/login, /support/desk/login
│   ├── finance/login/     #   (see docs/auth-entries.md, docs/staff-auth.md)
│   ├── support/desk/login/
│   └── api/               # REST API endpoints
│
├── components/            # Reusable UI components
│   ├── ui/                # Button, Input, Modal, Toast, etc.
│   └── layout/            # Navbar, Footer
│
├── core/
│   ├── services/          # API abstraction layer
│   │   ├── apiService.ts        # HTTP client
│   │   ├── authService.ts       # Auth + RBAC
│   │   ├── paymentService.ts    # Payment + commission engine
│   │   ├── storageService.ts    # File uploads
│   │   ├── notificationService.ts
│   │   ├── analyticsService.ts
│   │   └── loggerService.ts
│   └── utils/
│       ├── validation.ts        # Persian input validators
│       └── errorHandler.ts      # Centralized error handling
│
├── db/
│   ├── schema.ts          # Drizzle ORM schema (24 tables)
│   ├── seed.ts            # Iran provinces, cities, categories
│   └── index.ts           # Database client
│
└── tests/                 # Unit tests
```

## 🔑 Demo Accounts

There are none. The README previously listed demo credentials with a fixed
OTP — that was stale: no fixed OTP, bypass code, or seeded demo account exists
anywhere in the codebase. Every OTP is generated per request, stored only as
an HMAC digest, and delivered exclusively over SMS (Melipayamak); the code
never appears in any response, even in development. Local fixtures live in
`scripts/tests/` and `src/tests/`; hosted environments are verified only via
the staging pilot controls in `docs/OWNER-STAGING-SETUP.md`. Do not create
test accounts in production.

## 🚀 Getting Started

```bash
# Install dependencies
npm install

# Push database schema
npx drizzle-kit push

# Seed initial data (provinces, categories, settings)
curl http://localhost:3000/api/seed

# Development
npm run dev

# Production
npm run build && npm start
```

## 🔧 Environment Variables

Copy `.env.example` to `.env` and configure:

- `DATABASE_URL` — PostgreSQL connection string
- `NEXT_PUBLIC_SITE_URL` — Public URL for SEO/sitemap
- `NEXT_PUBLIC_API_URL` — API base URL (default: `/api`)

## 💰 Payment Rules (All Configurable)

- Default commission: **10%** (editable via admin panel)
- Payment mode: **policy-based** (full / milestone / post-completion)
- Min transaction: **50,000 toman**
- Max transaction: **100,000,000 toman**
- Settlement delay: **24 hours**

## 🎨 Design System

- **Colors:** Dark-first with `#09090b` background, `#3b82f6` accent.
- **Fonts:** Vazirmatn (300–900 weights).
- **Radius:** `rounded-3xl` (24px) for cards, `rounded-2xl` for buttons.
- **Icons:** Lucide React.
- **Effects:** Backdrop blur, soft shadows, subtle borders.

## 📱 Responsive

- Mobile-first design.
- Touch-friendly UI (min 44px tap targets).
- Optimized navigation for small screens.

## 🔐 Security

- Public accounts: phone + OTP. Organizational accounts: username + password
  (scrypt verifier + server-side pepper, per-account lockout + per-IP throttles,
  TOTP second factor, session regeneration on every login).
- The first super admin is defined by the environment
  (`SUPER_ADMIN_USERNAME` + `SUPER_ADMIN_PASSWORD_HASH`); every other staff
  account is provisioned from the panel with role + username + password.
- Role-based access control (RBAC).
- Contact information locked until payment confirmed.
- CSRF-protected API routes.
- Input validation on client and server.

## 🌐 SEO

- Semantic HTML5.
- Structured metadata per page.
- Dynamic sitemap.xml.
- robots.txt with proper allow/disallow.
- Service pages: `/services/{category-slug}` for SEO.

## Runflare (Docker)

[راهنمای استقرار Karixo روی Runflare](docs/RUNFLARE-DEPLOY-FA.md) شامل ساخت سرویس Docker، پورت 3000، متغیرهای محیطی، دستور استقرار یک‌مرحله‌ای (`node scripts/release-runflare.mjs` = migrate + دادهٔ مرجع + هم‌سانی workflow)، کدهای خطای preflight و چک‌لیست تأیید است. image پیش‌فرض همان سرویس وب است؛ برای انتخاب explicit، target `runflare-web` موجود است. [وضعیت معماری و اسناد](docs/ARCHITECTURE-STATUS-FA.md) روشن می‌کند کدام سند امروز معتبر است و اشاره‌های Netlify/Gerdoo/Supabase در گزارش‌های تاریخ‌دار چه شأنی دارند.
