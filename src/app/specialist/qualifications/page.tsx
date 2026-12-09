"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  CheckCircle,
  Clock,
  AlertTriangle,
  XCircle,
  FileText,
  Plus,
  ChevronLeft,
  Ban,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Alert } from "@/components/ui/Alert";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { authHeaders } from "@/components/auth/session";
import { playClickTick } from "@/core/sound/soundEngine";

interface QualService {
  serviceId: string;
  serviceSlug: string;
  serviceName: string;
  categoryId: string;
  categoryName: string | null;
  claimActive: boolean;
  risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
  riskLabelFa: string | null;
  requiresLicense: boolean;
  allowExperiential?: boolean;
  evidenceHints: string[];
  status: string;
  statusLabelFa: string;
  path: string | null;
  pathLabelFa: string | null;
  qualified: boolean;
  eligibilityCode: string;
  nextActionFa: string;
  expiresAt: string | null;
}

interface QualData {
  identity: {
    status: string;
    state: string;
    approved: boolean;
    nationalCardApproved: boolean;
    selfieApproved: boolean;
    licenseApproved: boolean;
    certificateApproved: boolean;
  };
  summary: {
    totalServices: number;
    approved: number;
    pending: number;
    reviewRequired: number;
    rejected: number;
    suspended: number;
    needsLicense: number;
    actionRequired: number;
  };
  services: QualService[];
}

function statusVisual(svc: QualService): {
  variant: "success" | "warning" | "danger" | "info" | "default";
  icon: React.ReactNode;
} {
  if (svc.qualified) return { variant: "success", icon: <CheckCircle size={13} /> };
  if (svc.status === "rejected") return { variant: "danger", icon: <XCircle size={13} /> };
  if (svc.status === "suspended") return { variant: "danger", icon: <Ban size={13} /> };
  if (svc.status === "review_required") return { variant: "warning", icon: <AlertTriangle size={13} /> };
  return { variant: "warning", icon: <Clock size={13} /> };
}

export default function SpecialistQualificationsPage() {
  const [data, setData] = useState<QualData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/specialists/me/qualifications", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setData(d.data);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/specialist/dashboard"
          backLabel="بازگشت به میز کار"
          title="احراز صلاحیت خدمات"
          description="وضعیت هر خدمتی که انتخاب کرده‌اید، مدارک لازم و اقدام بعدی برای فعال‌سازی آن را اینجا دنبال کنید."
          actions={
            <Link href="/specialist/services" onClick={playClickTick}>
              <Button size="sm">
                <Plus size={15} />
                افزودن یا ویرایش خدمات
              </Button>
            </Link>
          }
        />

        {loading ? (
          <div className="space-y-3">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : !data ? (
          <Alert tone="danger" title="خطا در دریافت اطلاعات">
            دریافت وضعیت احراز صلاحیت با خطا مواجه شد. لطفاً دوباره تلاش کنید.
          </Alert>
        ) : (
          <>
            {/* ── Identity gate ── */}
            <div
              className={`rounded-2xl border p-5 ${
                data.identity.approved
                  ? "border-success/30 bg-success/8"
                  : "border-warning/30 bg-warning/8"
              }`}
            >
              <div className="flex items-start gap-4">
                <div
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                    data.identity.approved ? "bg-success/15 text-success" : "bg-warning/15 text-warning"
                  }`}
                >
                  {data.identity.approved ? <CheckCircle size={24} /> : <Clock size={24} />}
                </div>
                <div className="flex-1">
                  <h2 className="mb-1 text-sm font-bold text-text">
                    {data.identity.approved
                      ? "احراز هویت شما تایید شده است"
                      : "برای فعال‌سازی خدمات ابتدا احراز هویت را تکمیل کنید"}
                  </h2>
                  <p className="text-xs text-text-secondary">
                    {data.identity.approved
                      ? "خدمات کم‌ریسک شما پس از تایید هویت به‌صورت خودکار فعال می‌شوند."
                      : "کارت ملی و عکس سلفی، پایهٔ احراز صلاحیت همهٔ خدمات است."}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge variant={data.identity.nationalCardApproved ? "success" : "default"} size="sm">
                      کارت ملی {data.identity.nationalCardApproved ? "✓" : "—"}
                    </Badge>
                    <Badge variant={data.identity.selfieApproved ? "success" : "default"} size="sm">
                      عکس سلفی {data.identity.selfieApproved ? "✓" : "—"}
                    </Badge>
                    {data.identity.licenseApproved && (
                      <Badge variant="info" size="sm">
                        مجوز تایید‌شده
                      </Badge>
                    )}
                    {data.identity.certificateApproved && (
                      <Badge variant="info" size="sm">
                        گواهینامه تایید‌شده
                      </Badge>
                    )}
                  </div>
                </div>
                {!data.identity.approved && (
                  <Link href="/specialist/verification" onClick={playClickTick}>
                    <Button size="sm" variant="outline">
                      <FileText size={14} />
                      تکمیل مدارک
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {/* ── Summary counters ── */}
            {data.summary.totalServices > 0 && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="surface-card p-4">
                  <div className="text-success mb-1"><CheckCircle size={16} /></div>
                  <div className="num-tabular text-base font-bold text-text">
                    {data.summary.approved.toLocaleString("fa-IR")}
                  </div>
                  <div className="text-[11px] text-text-muted">خدمت تایید‌شده</div>
                </div>
                <div className="surface-card p-4">
                  <div className="text-warning mb-1"><Clock size={16} /></div>
                  <div className="num-tabular text-base font-bold text-text">
                    {(data.summary.pending + data.summary.reviewRequired).toLocaleString("fa-IR")}
                  </div>
                  <div className="text-[11px] text-text-muted">در انتظار / بازبینی</div>
                </div>
                <div className="surface-card p-4">
                  <div className="text-danger mb-1"><ShieldCheck size={16} /></div>
                  <div className="num-tabular text-base font-bold text-text">
                    {data.summary.needsLicense.toLocaleString("fa-IR")}
                  </div>
                  <div className="text-[11px] text-text-muted">نیازمند مجوز</div>
                </div>
                <div className="surface-card p-4">
                  <div className="text-accent mb-1"><AlertTriangle size={16} /></div>
                  <div className="num-tabular text-base font-bold text-text">
                    {data.summary.actionRequired.toLocaleString("fa-IR")}
                  </div>
                  <div className="text-[11px] text-text-muted">نیازمند اقدام</div>
                </div>
              </div>
            )}

            {/* ── Per-service list ── */}
            {data.services.length === 0 ? (
              <div className="surface-card">
                <EmptyState
                  icon={<ShieldCheck size={32} />}
                  title="هنوز خدمتی انتخاب نکرده‌اید"
                  description="ابتدا خدماتی را که ارائه می‌دهید انتخاب کنید تا احراز صلاحیت هر کدام مشخص شود."
                  action={
                    <Link href="/specialist/services" onClick={playClickTick}>
                      <Button size="sm">
                        <Plus size={15} />
                        انتخاب خدمات
                      </Button>
                    </Link>
                  }
                />
              </div>
            ) : (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-text">خدمات انتخاب‌شدهٔ شما</h3>
                {data.services.map((svc) => {
                  const visual = statusVisual(svc);
                  return (
                    <div key={svc.serviceId} className="surface-card p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <div className="mb-1 flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-bold text-text">{svc.serviceName}</h4>
                            {svc.riskLabelFa && (
                              <Badge
                                variant={
                                  svc.requiresLicense
                                    ? "danger"
                                    : svc.risk === "HIGH"
                                      ? "warning"
                                      : "default"
                                }
                                size="sm"
                              >
                                ریسک {svc.riskLabelFa}
                              </Badge>
                            )}
                            <Badge variant={visual.variant} size="sm">
                              <span className="ml-1 inline-flex">{visual.icon}</span>
                              {svc.qualified ? "تایید‌شده" : svc.statusLabelFa}
                            </Badge>
                            {!svc.claimActive && (
                              <Badge variant="default" size="sm">غیرفعال</Badge>
                            )}
                          </div>
                          {svc.categoryName && (
                            <p className="mb-1 text-[11px] text-text-muted">{svc.categoryName}</p>
                          )}
                          {svc.qualified && svc.pathLabelFa && (
                            <p className="text-[11px] text-success">{svc.pathLabelFa}</p>
                          )}
                          {!svc.qualified && (
                            <p className="mt-1 text-xs text-text-secondary">
                              <span className="font-bold text-text">اقدام بعدی: </span>
                              {svc.nextActionFa}
                            </p>
                          )}
                          {!svc.qualified && svc.evidenceHints.length > 0 && (
                            <p className="mt-1 text-[11px] text-text-muted">
                              مدارک/شواهد: {svc.evidenceHints.join("، ")}
                            </p>
                          )}
                        </div>
                        {!svc.qualified && (
                          <Link
                            href="/specialist/verification"
                            onClick={playClickTick}
                            className="shrink-0"
                          >
                            <Button size="sm" variant="outline">
                              <ChevronLeft size={14} />
                              ادامه
                            </Button>
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </AppPage>
  );
}
