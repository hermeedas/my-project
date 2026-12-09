import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const profile = read("src/app/api/explore/specialists/[id]/route.ts");
const reviews = read("src/app/api/reviews/route.ts");
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "✅" : "❌"} ${label}`);
  if (!ok) process.exitCode = 1;
};

check("direct profile lookup shares the authoritative public eligibility gate", profile.includes(".where(and(eq(specialistProfiles.id, id), ...PUBLIC_SPECIALIST_CONDITIONS))"));
check("excluded specialist is rejected before review and portfolio queries", profile.indexOf("if (!row)") < profile.indexOf("// Recent reviews (public)."));
check("public profile query avoids unused work-history data", !profile.includes("workHistory: specialistProfiles.workHistory"));
check("portfolio query selects only fields serialized publicly", profile.includes(".select({\n      id: specialistPortfolio.id,") && !profile.includes(".select()\n    .from(specialistPortfolio)"));
check("review ordering uses an unambiguous qualified timestamp", profile.includes("orderBy(desc(reviews.createdAt))") && !profile.includes("orderBy(sql`created_at desc`)") );
check("reported reviews are excluded from both public profile and general review lists", profile.includes("eq(reviews.isReported, false)") && reviews.includes("const conditions = [eq(reviews.isReported, false)]"));
check("general public review listing is paginated and capped at 50", reviews.includes("parsePage(url.searchParams.get(\"page\"))") && reviews.includes(".limit(50)") && reviews.includes(".offset((page - 1) * 50)"));
check("public endpoints never select or serialize reviewer phone/email", !profile.includes("users.phone") && !profile.includes("users.email") && !reviews.includes("users.phone") && !reviews.includes("users.email"));

console.log(`Public profile privacy: ${process.exitCode ? "failed" : "8 checks passed"}`);
