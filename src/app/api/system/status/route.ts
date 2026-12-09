import { NextRequest, NextResponse } from "next/server";
import { guardSystemStatus } from "../../_lib/guards";
import { pool } from "@/db";
import { isProductionRuntime } from "@/core/dev/devMode";
import { configuredS3Provider, isS3WriteProvider } from "@/services/storage/arvan-s3";
import { allowMockPaymentProvider } from "@/services/payment/payment-provider";

type ReadinessState = "healthy" | "configured" | "simulated" | "unconfigured";
type ServiceStatus = { ok: boolean; state: ReadinessState; message: string; latencyMs?: number };

export async function GET(req: NextRequest) {
  const guard = await guardSystemStatus(req);
  if (!guard.ok) return guard.res;

  const startedAt = Date.now();
  let database: ServiceStatus = { ok: false, state: "unconfigured", message: "اتصال برقرار نشد" };
  try {
    const dbStart = Date.now();
    await pool.query("select 1 as ok");
    database = {
      ok: true,
      state: "healthy",
      latencyMs: Date.now() - dbStart,
      message: "اتصال پایگاه داده با query واقعی بررسی شد",
    };
  } catch {
    database = {
      ok: false,
      state: "unconfigured",
      latencyMs: Date.now() - startedAt,
      message: "اتصال پایگاه داده برقرار نشد",
    };
  }

  const production = isProductionRuntime();
  const otpConfigured = Boolean(
    process.env.MELIPAYAMAK_USERNAME &&
    process.env.MELIPAYAMAK_PASSWORD &&
    process.env.MELIPAYAMAK_PATTERN_ID
  );
  const storageProvider = (process.env.STORAGE_PROVIDER || "mock").trim().toLowerCase();
  const storageConfigured = Boolean(
    storageProvider === "supabase" &&
    process.env.SUPABASE_URL &&
    (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)
  );
  const s3Healthy = isS3WriteProvider(storageProvider) && await configuredS3Provider().ready();
  const realtimeConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  const requestedGateway = (process.env.PAYMENT_GATEWAY || "").trim().toLowerCase();
  const hasGatewayCredentials = Boolean(process.env.ZIBAL_MERCHANT_KEY || process.env.ZARINPAL_MERCHANT_ID);
  const paymentMock = allowMockPaymentProvider() &&
    (requestedGateway === "mock" || (!requestedGateway && !hasGatewayCredentials));

  const services: Record<string, ServiceStatus> = {
    api: { ok: true, state: "healthy", latencyMs: Date.now() - startedAt, message: "این endpoint پاسخ داد؛ سلامت سایر مسیرها جداگانه پایش نشده است" },
    database,
    auth: otpConfigured
      ? { ok: true, state: "configured", message: "اعتبارنامه و الگوی پیامک تنظیم شده‌اند؛ ارسال واقعی اینجا آزمایش نمی‌شود" }
      : { ok: false, state: "unconfigured", message: "اعتبارنامه یا شناسه الگوی ملی‌پیامک کامل نیست؛ در هیچ محیطی بر ارسال واقعی ادعا نمی‌شود" },
    payment: paymentMock
      ? { ok: false, state: "simulated", message: "درگاه پرداخت شبیه‌سازی‌شده است و اثبات پرداخت واقعی نیست" }
      : { ok: false, state: "unconfigured", message: "اتصال پرداخت واقعی تا تأیید قرارداد رسمی provider فعال نیست" },
    chat: realtimeConfigured
      ? { ok: true, state: "configured", message: "تنظیمات Supabase Realtime موجود است؛ اتصال زنده اینجا probe نمی‌شود" }
      : { ok: false, state: "unconfigured", message: "تنظیمات Supabase Realtime کامل نیست" },
    storage: s3Healthy
      ? { ok: true, state: "healthy", message: "پاسخ باکت‌های S3 با HEAD احرازشده بررسی شد؛ ACL و بازیابی جداگانه آزمون می‌شوند" }
      : storageConfigured
      ? { ok: true, state: "configured", message: "تنظیمات Supabase Storage موجود است؛ اتصال زنده اینجا probe نمی‌شود" }
      : production
        ? { ok: false, state: "unconfigured", message: "ذخیره‌سازی پایدار تنظیم نشده؛ mock در production غیرفعال است" }
        : { ok: false, state: "simulated", message: "ذخیره‌سازی mock است و فایل‌ها را پایدار نگه نمی‌دارد" },
  };
  const healthy = Object.values(services).every((service) => service.state === "healthy");

  return NextResponse.json({
    success: true,
    data: {
      status: healthy ? "operational" : "degraded",
      checkedAt: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      services,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
