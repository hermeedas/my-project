import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const listRoute = read("src/app/api/admin/users/route.ts");
const detailRoute = read("src/app/api/admin/users/[id]/route.ts");
const auth = read("src/app/api/_lib/authorization.ts");
const builtinPermissions = auth.split("const ROLE_BUILTIN_PERMISSIONS")[1]?.split("};")[0] ?? "";
const builtinModerator = builtinPermissions.split("moderator:")[1]?.split("support_agent:")[0] ?? "";
const builtinSupport = builtinPermissions.split("support_agent:")[1]?.split("financial_manager:")[0] ?? "";
const builtinFinance = builtinPermissions.split("financial_manager:")[1]?.split("moderator:")[0] ?? "";
const agentLogs = read("src/app/api/agent/logs/route.ts");
const agentLogReview = read("src/app/api/agent/logs/[id]/review/route.ts");
const reportsList = read("src/app/api/admin/reports/route.ts");
const reportDetail = read("src/app/api/admin/reports/[id]/route.ts");
const disputeDetail = read("src/app/api/admin/disputes/[id]/route.ts");
const disputeList = read("src/app/api/admin/disputes/route.ts");
const disputeDecision = read("src/app/api/admin/disputes/[id]/decision/route.ts");
const permissionMatrix = read("src/core/auth/rbac.ts");
const staffPermissionCatalog = read("src/db/rbacSeed.ts");
const matrixModerator = permissionMatrix.split("  moderator:")[1]?.split("  support_agent:")[0] ?? "";
const matrixSupport = permissionMatrix.split("  support_agent:")[1]?.split("  financial_manager:")[0] ?? "";
const seedAdmin = staffPermissionCatalog.split('key: "admin"')[1]?.split('key: "support_agent"')[0] ?? "";
const seedModerator = staffPermissionCatalog.split('key: "moderator"')[1] ?? "";
const seedSupport = staffPermissionCatalog.split('key: "support_agent"')[1]?.split('key: "financial_manager"')[0] ?? "";
const checks: Array<[string, boolean]> = [
  ["platform-admin API guard explicitly excludes moderator, support and finance roles", auth.includes('auth.ctx.user.role !== "admin" && auth.ctx.user.role !== "super_admin"')],
  ["RBAC storage errors fail closed rather than falling back to built-in staff permissions", auth.includes("// A failed RBAC read is not equivalent to an absent user_roles row.") && auth.includes("    return [];\n  }\n\n  // 2) Built-in permission set for staff enum roles.")],
  ["cross-user agent logs are restricted to platform admins", agentLogs.includes("requirePlatformAdminAccess(req)")],
  ["agent-log review mutation is restricted to platform admins", agentLogReview.includes("requirePlatformAdminAccess(req)")],
  ["cross-user report list uses its dedicated moderation permission", reportsList.includes('requireStaffAccess(req, "reports.manage")')],
  ["staff report list and detail/action queries run under the verified staff RLS identity", reportsList.includes('runWithRlsUserIdentity({ kind: "user", subject: staff.ctx.user.id }') && (reportDetail.match(/runWithRlsUserIdentity\(\{ kind: "user", subject: staff.ctx.user.id \}/g) || []).length === 2],
  ["report list query excludes phone, evidence, and detail-only audit fields", reportsList.includes("id: reports.id") && !reportsList.includes("report: reports") && !reportsList.includes("reporterPhone") && !reportsList.includes("evidence: reports.evidence") && !reportsList.includes("reviewNote: reports.reviewNote")],
  ["report detail and evidence actions use the dedicated moderation permission", (reportDetail.match(/requireStaffAccess\(req, "reports.manage"\)/g) || []).length === 2],
  ["report detail and action queries select only fields needed for their response/transition", reportDetail.includes("id: reports.id") && !/\.select\(\)\s*\.from\(reports\)/.test(reportDetail)],
  ["dispute list/detail select explicit dispute fields and narrow request/escrow reads", disputeList.includes("id: disputes.id") && !disputeList.includes("dispute: disputes") && disputeDetail.includes("clientId: requests.clientId") && disputeDetail.includes("status: escrows.status") && !/\.select\(\)\s*\.from\((?:requests|escrows)\)/.test(disputeDetail)],
  ["moderators receive report moderation while support agents do not in the canonical matrix", matrixModerator.includes("reports.manage") && !matrixSupport.includes("reports.manage")],
  ["the seeded moderator role receives dispute adjudication and report moderation permissions", seedModerator.includes("reports.manage") && seedModerator.includes("disputes.manage") && seedAdmin.includes("disputes.manage")],
  ["built-in route permissions grant report moderation to moderators, not support or finance", builtinModerator.includes("reports.manage") && !builtinSupport.includes("reports.manage") && !builtinFinance.includes("reports.manage")],
  ["dispute details and decisions require disputes.manage, granted to moderators but not support/finance", builtinModerator.includes("disputes.manage") && !builtinSupport.includes("disputes.manage") && !builtinFinance.includes("disputes.manage") && disputeDetail.includes('withStaffAccess(req, "disputes.manage"') && disputeList.includes('withStaffAccess(req, "disputes.manage"') && disputeDecision.includes('withStaffAccess(req, "disputes.manage"')],
  ["support and finance built-ins cannot read or decide disputes", !builtinSupport.includes("disputes.manage") && !builtinFinance.includes("disputes.manage")],
  ["dispute closure requires step-up and refuses financial actions without writing money tables", disputeDecision.includes("requireRecentStepUp(req, staff.ctx.user.id)") && disputeDecision.includes('action !== "close"') && disputeDecision.includes('kind: "review_required"') && !/\.update\((?:escrows|payments|refunds|transactions|ledgerEntries)\)/.test(disputeDecision)],
  ["the mirrored staff permission catalog seeds report moderation for moderator/admin only", staffPermissionCatalog.includes('{ key: "reports.manage"') && seedAdmin.includes("reports.manage") && seedModerator.includes("reports.manage") && !seedSupport.includes("reports.manage")],
  ["user directory read is restricted to platform administrators", listRoute.includes("withPlatformAdminAccess(req,") && !listRoute.includes("requireStaffAccess(req,")],
  // 0102 made `users` identity-bound, so the admin wrappers must both enforce
  // the platform-admin gate and bind the verified caller identity before any
  // query runs. Assert the helper contract once here rather than per route.
  ["the platform-admin wrapper enforces the admin gate and binds the RLS identity", auth.includes("const staff = await requirePlatformAdminAccess(req);") && auth.includes("return runWithRlsUserIdentity({ kind: \"user\", subject: staff.ctx.user.id }, () => work(staff));")],
  ["the staff wrapper binds the RLS identity after its permission check", auth.includes("const staff = await requireStaffAccess(req, permissionKey);") && /export async function withStaffAccess<T>\([\s\S]*?runWithRlsUserIdentity\(\{ kind: "user", subject: staff\.ctx\.user\.id \}, \(\) => work\(staff\)\);/.test(auth)],
  ["user detail read and mutation both require platform-admin access", (detailRoute.match(/withPlatformAdminAccess\(req,/g) || []).length === 2],
  ["PATCH never relies only on the broad admin.users.view permission", !detailRoute.includes("requireStaffAccess(req, \"admin.users.view\")")],
  ["user-list query does not select every users-table field", !listRoute.includes("user: users") && !listRoute.includes(".select().from(users)")],
  ["user-detail query selects an explicit allowlist of user columns", detailRoute.includes("user: {\n        id: users.id,") && !detailRoute.includes("user: users")],
  ["mutation precondition query selects only fields needed for safe update/audit", detailRoute.includes(".select({ id: users.id, role: users.role, isActive: users.isActive, isVerified: users.isVerified, suspendedAt: users.suspendedAt })")],
  ["the general editor can only assign marketplace roles", detailRoute.includes('const ASSIGNABLE_MARKETPLACE_ROLES = ["client", "specialist"] as const;')],
  ["a staff role is explicitly refused before the role mutation", detailRoute.indexOf('isStaffRole(body.role)') > -1 && detailRoute.indexOf('isStaffRole(body.role)') < detailRoute.indexOf("patch.role = body.role")],
  ["a staff identity cannot be edited from the general user editor", detailRoute.indexOf('if (isStaffRole(existing.role))') > detailRoute.indexOf("const [existing] = await db") && detailRoute.indexOf('if (isStaffRole(existing.role))') < detailRoute.indexOf("const patch:")],
  ["every user mutation requires a fresh session-bound step-up", detailRoute.includes("requireRecentStepUp(req, auth.ctx.user.id)") && detailRoute.indexOf("requireRecentStepUp") < detailRoute.indexOf("const { id } = await params")],
  ["the user editor points staff changes at the staff panel", detailRoute.includes("مدیریت کارکنان")],
];
for (const [label, passed] of checks) {
  console.log(`${passed ? "✅" : "❌"} ${label}`);
  if (!passed) process.exitCode = 1;
}
console.log(`Admin user data access: ${checks.filter(([, p]) => p).length}/${checks.length}`);
