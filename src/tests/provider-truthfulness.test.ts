import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FailClosedStorageProvider, MockStorageProvider } from "@/services/storage/storage-provider";

const check = (label: string, ok: boolean) => {
  console.log(`${ok ? "✅" : "❌"} ${label}`);
  if (!ok) throw new Error(label);
};

async function main() {
  const failClosed = new FailClosedStorageProvider();
  const rejectedUpload = await failClosed.upload({ key: "documents/test.pdf", data: Buffer.from("test") });
  check("fail-closed storage cannot claim upload success or fabricate a URL", !rejectedUpload.success && !rejectedUpload.publicUrl && failClosed.getPublicUrl("documents/test.pdf") === null && await failClosed.getSignedUrl("documents/test.pdf") === null);

  const mock = new MockStorageProvider();
  const mockResult = await mock.upload({ key: "documents/test.pdf", data: Buffer.from("test"), public: true });
  check("the explicit local mock storage test double remains available", mockResult.success && mockResult.publicUrl?.startsWith("/mock-storage/") === true);

  const env = process.env as Record<string, string | undefined>;
  const previousEnv = {
    nodeEnv: env.NODE_ENV,
    context: env.CONTEXT,
    storageProvider: env.STORAGE_PROVIDER,
  };
  env.NODE_ENV = "production";
  env.CONTEXT = "production";
  env.STORAGE_PROVIDER = "mock";
  const { storageService: productionStorage } = await import("@/services/storage/storage-service");
  check("production runtime resolves STORAGE_PROVIDER=mock to fail-closed", productionStorage.activeProviderName === "fail_closed");
  if (previousEnv.nodeEnv === undefined) delete env.NODE_ENV; else env.NODE_ENV = previousEnv.nodeEnv;
  if (previousEnv.context === undefined) delete env.CONTEXT; else env.CONTEXT = previousEnv.context;
  if (previousEnv.storageProvider === undefined) delete env.STORAGE_PROVIDER; else env.STORAGE_PROVIDER = previousEnv.storageProvider;

  const storageService = readFileSync(join(process.cwd(), "src/services/storage/storage-service.ts"), "utf8");
  const otpProvider = readFileSync(join(process.cwd(), "src/services/otp/melipayamak-provider.ts"), "utf8");
  const notificationChannels = readFileSync(join(process.cwd(), "src/services/notification/notification-channels.ts"), "utf8");
  const systemStatus = readFileSync(join(process.cwd(), "src/app/api/system/status/route.ts"), "utf8");
  const adminDashboard = readFileSync(join(process.cwd(), "src/app/api/admin/dashboard/route.ts"), "utf8");
  const authorization = readFileSync(join(process.cwd(), "src/app/api/_lib/authorization.ts"), "utf8");
  const adminAnalytics = readFileSync(join(process.cwd(), "src/app/api/admin/analytics/route.ts"), "utf8");

  check("production storage mock is replaced with fail-closed provider", storageService.includes("isProductionRuntime() ? new FailClosedStorageProvider() : new MockStorageProvider()"));
  check("unknown storage provider names fail closed", storageService.includes("default:\n      return new FailClosedStorageProvider()"));
  check("OTP requires the configured pattern ID as well as credentials", otpProvider.includes("Boolean(this.username && this.password && this.patternId)"));
  check("SMS and email notification channels do not claim delivery without provider receipts", !notificationChannels.includes("return { delivered: true, channel: this.name }"));
  check("system status distinguishes healthy, configured, simulated, and unconfigured providers", systemStatus.includes('"healthy" | "configured" | "simulated" | "unconfigured"') && systemStatus.includes('state: "simulated"'));
  check("admin dashboard query errors are not returned as successful zero-valued KPIs", adminDashboard.includes('success: false') && adminDashboard.includes('status: 503') && !adminDashboard.includes("totalUsers: 0"));
  check("global admin dashboard access is limited to admin and super_admin roles", authorization.includes('auth.ctx.user.role !== "admin" && auth.ctx.user.role !== "super_admin"') && adminDashboard.includes("guardAdminDashboard(req)"));
  check("global analytics uses the platform-admin-only guard", /withPlatformAdminAccess\(req,/.test(adminAnalytics) && authorization.includes("export async function withPlatformAdminAccess"));
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
