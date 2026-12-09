"use client";

import { useState, useEffect } from "react";
import {
  Search,
  Eye,
  CheckCircle,
  XCircle,
  Star,
  ShieldCheck,
  FileText,
  Award,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { showToast } from "@/components/ui/Toast";
import { StaffPage } from "@/components/layout/StaffPage";
import { authHeaders } from "@/components/auth/session";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import { DOCUMENT_LABEL_FA } from "@/db/service-requirements";

interface AdminSpecialist {
  id: string;
  name: string;
  phone: string;
  avatarUrl: string | null;
  bio: string | null;
  rating: number;
  jobs: number;
  verificationStatus: string;
  isAvailable: boolean;
  skills: string[];
  documents: Array<{ documentType: string; status: string; expiresAt?: string | null }>;
  qualifications: {
    approved: number;
    pending: number;
    reviewRequired: number;
    rejected: number;
    suspended: number;
    total: number;
  };
  createdAt: string;
}

interface AdminQualification {
  id: string;
  serviceId: string;
  serviceSlug: string;
  serviceName: string;
  risk: string | null;
  riskLabelFa: string | null;
  requiresLicense: boolean;
  allowExperiential: boolean;
  evidenceHints: string[];
  status: string;
  statusLabelFa: string;
  path: string | null;
  pathLabelFa: string | null;
  evidenceSummary: Record<string, unknown>;
  reviewNote: string | null;
  expiresAt: string | null;
}

// Labels come from the shared requirement registry — this map used to be a
// separate copy that had already diverged from the specialist-facing one
// («سلفی با کارت ملی» vs «عکس سلفی با کارت ملی»).
const DOC_LABELS: Record<string, string> = { ...DOCUMENT_LABEL_FA };

const statusMeta: Record<string, { label: string; variant: "success" | "warning" | "danger" | "default" }> = {
  approved: { label: "تایید شده", variant: "success" },
  pending: { label: "در انتظار بررسی", variant: "warning" },
  rejected: { label: "رد شده", variant: "danger" },
  review_required: { label: "نیازمند بازبینی", variant: "warning" },
  suspended: { label: "معلق", variant: "danger" },
  expired: { label: "منقضی شده", variant: "danger" },
};

const RISK_LABEL_FA: Record<string, string> = {
  LOW: "کم",
  MEDIUM: "متوسط",
  HIGH: "زیاد",
  CRITICAL: "بحرانی",
};

const QUAL_PATH_LABEL_FA: Record<string, string> = {
  documented: "مدارک حرفه‌ای",
  experiential: "سابقه و تجربه",
  legacy: "بازبینی میراثی",
  auto: "تایید خودکار",
};

export default function AdminSpecialistsPage() {
  const [specialists, setSpecialists] = useState<AdminSpecialist[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [reviewTarget, setReviewTarget] = useState<AdminSpecialist | null>(null);
  const [qualTarget, setQualTarget] = useState<AdminSpecialist | null>(null);
  const [qualRows, setQualRows] = useState<AdminQualification[]>([]);
  const [qualLoading, setQualLoading] = useState(false);
  const [qualNote, setQualNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const openQualifications = async (spc: AdminSpecialist) => {
    setQualTarget(spc);
    setQualRows([]);
    setQualNote("");
    setQualLoading(true);
    try {
      const res = await fetch(`/api/admin/specialists/${spc.id}/qualifications`, { headers: authHeaders() });
      const d = await res.json();
      if (d.success) setQualRows(d.data.qualifications || []);
    } catch {
      showToast("error", "خطا در دریافت تاییدیه‌ها");
    } finally {
      setQualLoading(false);
    }
  };

  const reviewQualification = async (q: AdminQualification, action: string, path?: string) => {
    if (!qualTarget) return;
    setBusyId(`${q.id}:${action}:${path ?? ""}`);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/qualifications/${q.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          action,
          path,
          note: qualNote || undefined,
        }),
      });
      const d = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", d.message || "تاییدیه به‌روزرسانی شد");
        await openQualifications(qualTarget);
      } else {
        showToast("error", d.message || (d.missing ? d.missing.join("، ") : "خطا"));
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setBusyId(null);
    }
  };

  const load = () => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (statusFilter !== "all") params.set("status", statusFilter);
    fetch(`/api/admin/specialists?${params.toString()}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setSpecialists(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, statusFilter]);

  const reviewDocument = async (docType: string, action: "approve" | "reject") => {
    if (!reviewTarget) return;
    const doc = reviewTarget.documents.find((d) => d.documentType === docType);
    if (!doc) return;
    setBusyId(`${docType}:${action}`);
    playClickTick();
    try {
      const res = await fetch(`/api/admin/specialists/${reviewTarget.id}/documents/${encodeURIComponent(docType)}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action }),
      });
      const d = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", d.message || "بررسی مدرک با موفقیت ثبت شد");
        setReviewTarget(null);
        load();
      } else {
        showToast("error", d.message || "خطا");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setBusyId(null);
    }
  };

  const reviewAll = async (spc: AdminSpecialist, action: "approve" | "reject") => {
    setBusyId(`all:${spc.id}`);
    playClickTick();
    const pending = spc.documents.filter((d) => d.status === "pending");
    try {
      for (const doc of pending) {
        await fetch(`/api/admin/specialists/${spc.id}/documents/${encodeURIComponent(doc.documentType)}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ action }),
        });
      }
      playSuccessChime();
      showToast("success", action === "approve" ? "تمام مدارک تایید شدند" : "تمام مدارک رد شدند");
      load();
    } catch {
      showToast("error", "خطا در بررسی مدارک");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <StaffPage title="مدیریت و احراز هویت متخصصین کاریکسو" maxWidth="6xl">
      <div className="space-y-6">
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4">
          <div className="relative flex-1 max-w-sm">
            <Search size={15} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-text-faint" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجوی متخصص با نام، مهارت..."
              className="w-full rounded-xl border border-border bg-surface-muted py-2 pr-9 pl-3 text-xs text-text outline-none placeholder:text-text-faint focus:border-accent"
            aria-label="جستجوی متخصص با نام، مهارت" />
          </div>
          {["all", "approved", "pending", "rejected"].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                playClickTick();
                setStatusFilter(s);
              }}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                statusFilter === s
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                  : "border border-border bg-surface-muted text-text-muted hover:text-text"
              }`}
            >
              {s === "all" ? "همه وضعیت‌ها" : statusMeta[s]?.label || s}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)}
          </div>
        ) : specialists.length === 0 ? (
          <div className="surface-card p-8 text-center">
            <EmptyState icon={<ShieldCheck size={40} />} title="متخصصی با این مشخصات یافت نشد" />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {specialists.map((spc) => {
              const meta = statusMeta[spc.verificationStatus] || statusMeta.pending;
              const pendingDocs = spc.documents.filter((d) => d.status === "pending");
              return (
                <div key={spc.id} className="surface-card surface-card-hover card-lift p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-2xl bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center font-bold text-lg shrink-0">
                        {spc.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img loading="lazy" decoding="async" src={spc.avatarUrl} alt={spc.name} className="w-full h-full rounded-2xl object-cover" />
                        ) : (
                          spc.name[0]
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-bold text-text">
                          <span>{spc.name}</span>
                          <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                        </div>
                        <div className="mt-0.5 text-xs text-text-muted" dir="ltr">{spc.phone}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-text-muted">
                          <span className="flex items-center gap-0.5 text-amber-400 font-bold">
                            <Star size={11} className="fill-amber-400" />
                            {spc.rating.toFixed(1)}
                          </span>
                          <span>•</span>
                          <span>{spc.jobs.toLocaleString("fa-IR")} پروژه</span>
                          <span>•</span>
                          <span>{spc.skills.length.toLocaleString("fa-IR")} مهارت</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                      <Button variant="outline" size="sm" className="text-xs" onClick={() => void openQualifications(spc)}>
                        <Award size={13} className="ml-1" />
                        تاییدیه خدمات
                        {(spc.qualifications?.reviewRequired ?? 0) > 0 && (
                          <span className="mr-1 w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center">
                            {(spc.qualifications?.reviewRequired ?? 0).toLocaleString("fa-IR")}
                          </span>
                        )}
                        {(spc.qualifications?.approved ?? 0) > 0 && (
                          <span className="mr-1 w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-bold flex items-center justify-center">
                            {(spc.qualifications?.approved ?? 0).toLocaleString("fa-IR")}
                          </span>
                        )}
                      </Button>
                      <Button variant="outline" size="sm" className="text-xs" onClick={() => setReviewTarget(spc)}>
                        <Eye size={13} className="ml-1" />
                        بررسی مدارک
                        {pendingDocs.length > 0 && (
                          <span className="mr-1 w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center">
                            {pendingDocs.length.toLocaleString("fa-IR")}
                          </span>
                        )}
                      </Button>
                      {pendingDocs.length > 0 && (
                        <>
                          <Button variant="success" size="sm" className="text-xs font-bold" loading={busyId === `all:${spc.id}`} onClick={() => void reviewAll(spc, "approve")}>
                            <CheckCircle size={13} className="ml-1" />
                            تایید همه
                          </Button>
                          <Button variant="danger" size="sm" className="text-xs" loading={busyId === `all:${spc.id}`} onClick={() => void reviewAll(spc, "reject")}>
                            <XCircle size={13} className="ml-1" />
                            رد همه
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

      {/* Document review modal */}
      <Modal
        open={reviewTarget !== null}
        onClose={() => setReviewTarget(null)}
        title={`بررسی و تایید مدارک — ${reviewTarget?.name ?? ""}`}
        size="md"
      >
        <div className="space-y-3 py-2 text-xs">
          {reviewTarget?.documents.length === 0 ? (
            <p className="text-zinc-500 text-center py-4">مدرکی توسط این متخصص بارگذاری نشده است.</p>
          ) : (
            reviewTarget?.documents.map((doc) => {
              const meta = statusMeta[doc.status] || statusMeta.pending;
              return (
                <div key={doc.documentType} className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2">
                      <FileText size={15} className="text-blue-400" />
                      <span className="font-bold text-white text-xs">{DOC_LABELS[doc.documentType] || doc.documentType}</span>
                      <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                    </div>
                    {doc.expiresAt && (
                      <span className="text-[9px] text-zinc-500 tabular-nums">
                        اعتبار تا {new Date(doc.expiresAt).toLocaleDateString("fa-IR")}
                      </span>
                    )}
                    {doc.status === "pending" && (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="success" className="text-xs font-bold" loading={busyId === `${doc.documentType}:approve`} onClick={() => void reviewDocument(doc.documentType, "approve")}>
                          <CheckCircle size={13} className="ml-1" />
                          تایید مدرک
                        </Button>
                        <Button size="sm" variant="danger" className="text-xs" loading={busyId === `${doc.documentType}:reject`} onClick={() => void reviewDocument(doc.documentType, "reject")}>
                          <XCircle size={13} className="ml-1" />
                          رد مدرک
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <p className="pt-2 text-[10px] text-text-faint">
            پس از تایید مدارک ضروری، وضعیت احراز هویت متخصص در پروفایل عمومی به‌روز می‌شود.
          </p>
        </div>
      </Modal>

      {/* Service qualification review modal */}
      <Modal
        open={qualTarget !== null}
        onClose={() => setQualTarget(null)}
        title={`تاییدیه خدمات — ${qualTarget?.name ?? ""}`}
        size="lg"
      >
        <div className="space-y-4 py-2 text-xs">
          <input
            value={qualNote}
            onChange={(e) => setQualNote(e.target.value)}
            placeholder="یادداشت بررسی (نمایش داده می‌شود)"
            className="w-full rounded-xl border border-border bg-surface-muted px-3 py-2 text-xs text-text outline-none placeholder:text-text-faint focus:border-accent"
            aria-label="یادداشت بررسی تاییدیه"
          />
          {qualLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}
            </div>
          ) : qualRows.length === 0 ? (
            <p className="text-zinc-500 text-center py-4">خدمتی برای این متخصص ثبت نشده است.</p>
          ) : (
            qualRows.map((q) => {
              const meta = statusMeta[q.status] || statusMeta.pending;
              const riskVariant = q.risk === "CRITICAL" ? "danger" : q.risk === "HIGH" ? "warning" : q.risk === "LOW" ? "success" : "default";
              return (
                <div key={q.id} className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <Award size={15} className="text-blue-400 shrink-0" />
                      <span className="font-bold text-white text-xs">{q.serviceName}</span>
                      <Badge variant={meta.variant} size="sm">{q.statusLabelFa}</Badge>
                      {q.riskLabelFa && (
                        <Badge variant={riskVariant as any} size="sm">
                          ریسک {q.riskLabelFa}{q.requiresLicense ? " • مجوز" : ""}
                        </Badge>
                      )}
                    </div>
                    <span className="text-[10px] text-text-muted">
                      {q.pathLabelFa || "—"}
                    </span>
                  </div>
                  {q.evidenceHints.length > 0 && (
                    <p className="mt-2 text-[10px] text-text-muted">
                      شواهد لازم: {q.evidenceHints.join("، ")}
                    </p>
                  )}
                  {q.reviewNote && (
                    <p className="mt-1.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-[10px] text-amber-200/80">
                      {q.reviewNote}
                    </p>
                  )}
                  <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="success"
                      className="text-[10px] font-bold"
                      loading={busyId === `${q.id}:approved:documented`}
                      onClick={() => void reviewQualification(q, "approved", "documented")}
                    >
                      تایید (مدارک)
                    </Button>
                    {q.allowExperiential && (
                      <Button
                        size="sm"
                        variant="success"
                        className="text-[10px] font-bold"
                        loading={busyId === `${q.id}:approved:experiential`}
                        onClick={() => void reviewQualification(q, "approved", "experiential")}
                      >
                        تایید (تجربه)
                      </Button>
                    )}
                    <Button size="sm" variant="danger" className="text-[10px]" loading={busyId === `${q.id}:rejected:`} onClick={() => void reviewQualification(q, "rejected")}>
                      رد
                    </Button>
                    <Button size="sm" variant="danger" className="text-[10px]" loading={busyId === `${q.id}:suspended:`} onClick={() => void reviewQualification(q, "suspended")}>
                      معلق
                    </Button>
                    <Button size="sm" variant="outline" className="text-[10px]" loading={busyId === `${q.id}:review_required:`} onClick={() => void reviewQualification(q, "review_required")}>
                      درخواست بازبینی
                    </Button>
                  </div>
                </div>
              );
            })
          )}
          <p className="pt-1 text-[10px] text-text-faint">
            تایید نهایی توسط موتور تاییدیه بررسی می‌شود: خدمات دارای مجوز فقط با مجوز قانونی معتبر تایید می‌شوند و مسیر تجربه هرگز جایگزین مجوز نمی‌شود. همه تصمیم‌ها در گزارش ممیزی ثبت می‌شود.
          </p>
        </div>
      </Modal>
      </div>
    </StaffPage>
  );
}
