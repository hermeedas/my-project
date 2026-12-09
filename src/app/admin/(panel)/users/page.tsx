"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Search, Users, CheckCircle, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { StaffPage } from "@/components/layout/StaffPage";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate } from "@/core/utils/jalali";

interface AdminUser {
  id: string;
  phone: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  isActive: boolean;
  isVerified: boolean;
  avatarUrl: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

const roleLabels: Record<string, { label: string; variant: "default" | "success" | "warning" | "danger" | "info" }> = {
  client: { label: "کارفرما", variant: "info" },
  specialist: { label: "متخصص", variant: "success" },
  moderator: { label: "مدیر محتوا", variant: "warning" },
  support_agent: { label: "پشتیبان", variant: "default" },
  financial_manager: { label: "مدیر مالی", variant: "warning" },
  admin: { label: "مدیر سیستم", variant: "danger" },
  super_admin: { label: "مدیر ارشد", variant: "danger" },
};

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    fetch(`/api/admin/users?${params.toString()}`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (active && d.success) setUsers(d.data || []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search]);

  return (
    <StaffPage title="مدیریت کاربران و سطوح دسترسی">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
        <div className="relative max-w-sm flex-1">
          <Search size={15} className="absolute top-1/2 right-3.5 -translate-y-1/2 text-text-faint" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجوی نام، نام خانوادگی یا شماره..."
            className="w-full rounded-xl border border-border bg-surface-muted py-2 pr-9 pl-3 text-xs text-text outline-none placeholder:text-text-faint focus:border-accent"
            aria-label="جستجوی نام، نام خانوادگی یا شماره"
          />
        </div>
        <Badge variant="info" size="sm">{users.length.toLocaleString("fa-IR")} کاربر ثبت شده</Badge>
      </div>

      {loading ? (
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : users.length === 0 ? (
        <div className="surface-card">
          <EmptyState icon={<Users size={32} />} title="کاربری با این مشخصات یافت نشد" />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="data-table min-w-[760px]">
            <thead>
              <tr>
                <th>کاربر</th>
                <th>شماره موبایل</th>
                <th>نقش کاربری</th>
                <th>وضعیت حساب</th>
                <th>تاریخ عضویت</th>
                <th>آخرین فعالیت</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const role = roleLabels[u.role] || { label: u.role, variant: "default" as const };
                return (
                  <tr key={u.id}>
                    {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                    <td>
                      <Link href={`/admin/users/${u.id}`} className="flex items-center gap-3 hover:text-accent">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent/15 text-xs font-bold text-accent">
                          {u.firstName?.[0] || "ک"}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-text">{u.firstName} {u.lastName}</div>
                          <div className="text-[10px] text-text-faint" dir="ltr">{u.id}</div>
                        </div>
                      </Link>
                    </td>
                    <td className="text-text-secondary" dir="ltr">{u.phone}</td>
                    <td>
                      <Badge variant={role.variant} size="sm">{role.label}</Badge>
                    </td>
                    <td>
                      <span className={`inline-flex items-center gap-1 text-xs font-bold ${u.isActive ? "text-success" : "text-danger"}`}>
                        {u.isActive ? <CheckCircle size={13} /> : <XCircle size={13} />}
                        {u.isActive ? "فعال" : "مسدود"}
                      </span>
                    </td>
                    <td className="text-text-muted">{formatJalaliDate(u.createdAt)}</td>
                    <td className="text-text-muted">
                      {u.lastLoginAt ? formatJalaliDate(u.lastLoginAt) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </StaffPage>
  );
}
