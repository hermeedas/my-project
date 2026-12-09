# Karixo CI/CD Pipeline

## Pipeline Flow

```text
Code Push
  ↓
Install Dependencies
  ↓
Next Typegen
  ↓
TypeScript Check
  ↓
Unit / Business Rule Tests
  ↓
Build Validation
  ↓
Drizzle Schema Check
  ↓
Deploy
  ↓
Health Check
```

## Required Commands

```bash
npm ci
npx next typegen
npm exec tsc -- --noEmit --pretty false
npm run build
```

## Database Deployment

Production schema changes should be applied through reviewed migrations.

For fresh environments:

```bash
npx drizzle-kit push
curl https://example.com/api/seed
```

## Health Checks

- `/api/health` basic app health
- `/api/system/status` detailed service status
- `/sitemap.xml` SEO generation
- `/robots.txt` crawler configuration

## Security Gates

- No hardcoded secrets
- No direct frontend DB/SDK access
- All financial settings must come from SystemSetting/Admin configuration
- Protected actions must pass RBAC checks
- Payment callbacks must verify transaction idempotency

## Rollback

- Keep previous deployment artifact available
- Roll back application first
- Roll back database only when safe and after data impact analysis
- Log rollback in audit system
