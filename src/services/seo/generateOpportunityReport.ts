// ─── KARIXO SEO OPPORTUNITY REPORT GENERATOR ────────────────────────────────
// Run: npm run seo:report
//
// Builds the opportunity model from REAL GSC data (if present in data/gsc/) or
// the supply-driven fallback, and writes a human-readable Markdown report to
// SEO_OPPORTUNITY_REPORT.md. No fabricated numbers — every row traces to a real
// query and/or real marketplace supply.

import { promises as fs } from "node:fs";
import path from "node:path";
import { buildOpportunityReport, type SeoOpportunity } from "./opportunityModel";

function pct(n: number | undefined): string {
  return n == null ? "—" : `${(n * 100).toFixed(2)}%`;
}
function num(n: number | undefined): string {
  return n == null ? "—" : n.toLocaleString("en-US");
}

function table(rows: SeoOpportunity[], limit: number): string {
  const head =
    "| # | امتیاز | نوع | دلیل | کوئری/موجودیت | صفحهٔ هدف | تأمین واقعی | نمایش | کلیک | CTR | رتبه |\n" +
    "|---|-------|-----|------|----------------|-----------|-------------|-------|------|-----|------|";
  const body = rows.slice(0, limit).map((o, i) => {
    return `| ${i + 1} | ${o.score} | ${o.kind} | ${o.reason} | ${o.query ?? o.label} | ${
      o.targetPath ?? "—"
    } | ${o.hasSupply ? "✅" : "❌"} | ${num(o.impressions)} | ${num(o.clicks)} | ${pct(
      o.ctr
    )} | ${o.position?.toFixed(1) ?? "—"} |`;
  });
  return [head, ...body].join("\n");
}

async function main() {
  const report = await buildOpportunityReport();

  const lines: string[] = [];
  lines.push("# KARIXO — گزارش فرصت‌های سئو (Opportunity Model)");
  lines.push("");
  lines.push(
    `> حالت: **${report.mode === "gsc" ? "داده‌محور (Google Search Console)" : "تأمین‌محور (بدون داده GSC)"}** · ` +
      `منبع: \`${report.source}\` · تاریخ تولید: ${report.generatedAt}`
  );
  lines.push("");
  if (report.mode === "supply") {
    lines.push(
      "⚠️ هنوز خروجی واقعی Google Search Console در `data/gsc/` قرار نگرفته است. " +
        "این گزارش بر اساس **تأمین واقعی بازار** (متخصص واجد شرایط برای هر خدمت/مکان) و " +
        "گستردگی مترادف‌های واقعی فارسی اولویت‌بندی شده و هیچ حجم جست‌وجویی را جعل نمی‌کند. " +
        "برای فعال‌سازی حالت داده‌محور، راهنمای `data/gsc/README.md` را ببینید."
    );
    lines.push("");
  }
  lines.push("## خلاصه");
  lines.push("");
  lines.push(`- کوئری‌های تحلیل‌شده: **${num(report.totalQueriesAnalyzed)}**`);
  lines.push(`- فرصت خدمت: **${report.summary.services}**`);
  lines.push(`- فرصت خدمت×استان: **${report.summary.serviceProvince}**`);
  lines.push(`- فرصت خدمت×شهر: **${report.summary.serviceCity}**`);
  lines.push(`- فرصت برند: **${report.summary.brand}**`);
  lines.push(`- کوئری بدون نگاشت (فرصت محتوای جدید): **${report.summary.unmapped}**`);
  lines.push("");

  if (report.brandOpportunities.length > 0) {
    lines.push("## تقویت برند «کاریکسو / KARIXO»");
    lines.push("");
    lines.push(table(report.brandOpportunities, 40));
    lines.push("");
  }

  lines.push("## فرصت‌های اولویت‌دار");
  lines.push("");
  lines.push(table(report.opportunities, 100));
  lines.push("");

  const unmapped = report.opportunities.filter((o) => o.kind === "unmapped");
  if (unmapped.length > 0) {
    lines.push("## کوئری‌های بدون صفحهٔ متناظر (کاندیدای محتوای جدید)");
    lines.push("");
    lines.push(
      "این کوئری‌ها تقاضای واقعی دارند اما به موجودیت فعلی کاریکسو نگاشت نشدند — " +
        "پیش از ساخت صفحه، باید تأمین واقعی بازار برای آن‌ها بررسی شود (سیاست ضد‌اسپم)."
    );
    lines.push("");
    lines.push(table(unmapped, 50));
    lines.push("");
  }

  const outPath = path.join(process.cwd(), "SEO_OPPORTUNITY_REPORT.md");
  await fs.writeFile(outPath, lines.join("\n"), "utf8");
  console.log(`✅ SEO opportunity report written: ${outPath}`);
  console.log(
    `   mode=${report.mode} source=${report.source} ` +
      `opportunities=${report.opportunities.length} brand=${report.brandOpportunities.length}`
  );
}

main().catch((err) => {
  console.error("Opportunity report generation failed:", err);
  process.exit(1);
});
