import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const route = read("src/app/api/specialists/route.ts");
const page = read("src/components/specialists/SpecialistsPageClient.tsx");
const adminRoute = read("src/app/api/admin/specialists/route.ts");
const checks: Array<[string, boolean]> = [
  ["public search always filters for identity-approved specialists", route.includes("conditions.push(identityApprovedFilter())") && !route.includes("verifiedParam")],
  ["client-supplied verified=false cannot expose the review queue", !route.includes('url.searchParams.get("verified")') && route.includes("/api/admin/specialists")],
  ["unavailable profiles can be listed only as a deliberate availability filter permits", route.includes('if (availableParam === "true")') && route.includes("eq(specialistProfiles.isAvailable, true)")],
  ["pagination uses bounded shared page and limit parsers", route.includes("parsePage(url.searchParams.get(\"page\"))") && route.includes("parseLimit(")],
  ["public results do not expose the linked account user ID", !route.includes("userId: specialistProfiles.userId") && !route.includes("userId: r.userId")],
  ["public results do not expose internal verification-status vocabulary", route.includes("isVerified: isIdentityApproved(r.verificationStatus)") && !route.includes("verificationStatus: r.verificationStatus")],
  ["missing persisted trust scores use the shared derivation instead of fabricated zero", route.includes("computeTrustScore(r.rating, r.completedJobs, r.totalReviews)") && !route.includes("trustScore: r.trustScore ?? 0")],
  ["public UI has no administrator-only pending-verification filter", !page.includes("شامل در انتظار تایید (ادمین)") && !page.includes('params.set("verified", "false")')],
  ["administrator listing remains separately permission-guarded", adminRoute.includes('requireStaffAccess(req, "admin.specialists.view")')],
];
for (const [label, passed] of checks) {
  console.log(`${passed ? "✅" : "❌"} ${label}`);
  if (!passed) process.exitCode = 1;
}
console.log(`Public specialist search: ${checks.filter(([, p]) => p).length}/${checks.length}`);
