"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Scale } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { StaffPage } from "@/components/layout/StaffPage";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate } from "@/core/utils/jalali";

interface Dispute {
  id: string;
  requestId: string;
  requestTitle: string | null;
  filedByName: string | null;
  filedByRole: string;
  reason: string;
  description: string | null;
  status: string;
  resolution: string | null;
  createdAt: string;
}

const statusMeta: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  opened: { label: "ثبت شده", variant: "danger" },
  under_review: { label: "در حال بررسی داوری", variant: "warning" },
  waiting_evidence: { label: "در انتظار مدارک تکمیلی", variant: "warning" },
  decision_made: { label: "رای داوری صادر شد", variant: "info" },
  closed: { label: "مختومه", variant: "success" },
};

const roleLabels: Record<string, string> = { client: "کارفرما", specialist: "متخصص" };

export default function AdminDisputesPage() {
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/disputes", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setDisputes(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <StaffPage title="مرکز داوری و حل اختلاف کاریکسو" maxWidth="5xl">
      <div className="space-y-6">
        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)}
          </div>
        ) : disputes.length === 0 ? (
          <div className="surface-card p-10 text-center">
            <EmptyState
              icon={<Scale size={40} />}
              title="پرونده اختلاف بازی وجود ندارد"
              description="تمام پروژه‌ها در سلامت کامل و با تایید طرفین در جریان هستند."
            />
          </div>
        ) : (
          <div className="space-y-3">
            {disputes.map((d) => {
              const meta = statusMeta[d.status] || { label: d.status, variant: "default" as const };
              return (
                <div key={d.id} className="surface-card card-lift p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-1.5">
                        <Link href={`/requests/${d.requestId}`} className="text-sm font-bold text-text hover:text-accent">
                          {d.requestTitle || d.requestId}
                        </Link>
                        <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                      </div>
                      <p className="text-xs text-text-secondary">شاکی ({roleLabels[d.filedByRole] || d.filedByRole}): {d.filedByName || "—"}</p>
                      <p className="mt-1 text-xs font-bold text-danger">علت: {d.reason}</p>
                      {d.description && <p className="mt-1 text-xs leading-relaxed text-text-muted">{d.description}</p>}
                      <p className="mt-2 text-[10px] text-text-faint">{formatJalaliDate(d.createdAt)}</p>
                    </div>
                    {d.resolution && (
                      <Badge variant="info" size="sm" className="shrink-0">{d.resolution}</Badge>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </StaffPage>
  );
}
