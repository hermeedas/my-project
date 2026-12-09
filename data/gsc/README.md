# Google Search Console data for the KARIXO SEO opportunity model

The SEO opportunity model (`src/services/seo/opportunityModel.ts`) reads **real**
Google Search Console (GSC) performance data from this folder when it is present,
and prioritizes SEO work based on actual demand + real KARIXO marketplace supply.
It never fabricates search volume, CTR, or positions.

## How to connect your real data

Pick **either** path — no code changes required.

### Option 1 — CSV export (easiest)

1. Open Google Search Console → **Performance** → set your date range.
2. Click **Export → Download CSV** (you get a ZIP).
3. Unzip it and copy these two files into this folder, keeping their names:
   - `Queries.csv` — columns: `Query, Clicks, Impressions, CTR, Position`
   - `Pages.csv` — columns: `Page, Clicks, Impressions, CTR, Position`

### Option 2 — JSON (Search Console API)

Write `performance.json` here, shaped like `performance.example.json`
(the same shape the Search Console API `searchanalytics.query` returns, mapped to
`{ queries: [...], pages: [...] }`).

## Privacy

Real exports (`*.csv`, `*.json`) in this folder are **git-ignored** — they are
private search data and must never be committed. Only this README and
`performance.example.json` are tracked.

## What happens without data

Until you drop a real export here, the opportunity model runs in
**supply-driven** mode: it prioritizes services and locations where KARIXO has
genuine, eligible specialist supply (and broad real Persian synonym coverage),
inventing no search volume. When you later add a GSC export, the model
automatically switches to **GSC-driven** mode and augments the same supply gate
with real query demand.

## Verifying your site in Google Search Console

Set `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` in your environment to the token
Google gives you (Search Console → Settings → Ownership verification → HTML tag).
It is rendered into `<head>` by the root layout so Google can verify ownership.
