"use client";

import Link from "next/link";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { CardSkeleton } from "@/components/ui/Skeleton";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { AppPage } from "@/components/layout/AppPage";
import { SpecialistCard } from "@/components/marketplace/SpecialistCard";
import { useFavoritesQuery, useAllSpecialistsQuery } from "@/core/hooks/queries/favorites";

export default function ClientFavoritesPage() {
  // P6: server state via TanStack Query — favorites ids + the directory share
  // cached queries; un-favoriting on this page updates the same ["favorites"]
  // cache the FavoriteButton components use everywhere.
  const favoritesQuery = useFavoritesQuery();
  const specialistsQuery = useAllSpecialistsQuery();

  const loading = favoritesQuery.isPending || specialistsQuery.isPending;
  const ids = favoritesQuery.data ?? [];
  const specialists = (specialistsQuery.data ?? []).filter((s) => ids.includes(s.id));

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/client/dashboard"
          backLabel="بازگشت به میز کار"
          title="متخصصان نشان‌شده"
        />

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : specialists.length === 0 ? (
          <div className="surface-card">
            <EmptyState
              icon={<Heart size={32} />}
              title="هنوز متخصصی ذخیره نکرده‌اید"
              description="متخصصین مورد نظر خود را نشان کنید تا برای سفارش‌های بعدی دسترسی سریع‌تری داشته باشید."
              action={
                <Link href="/specialists">
                  <Button size="sm">مشاهده فهرست متخصصان</Button>
                </Link>
              }
            />
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-text-muted">
              {specialists.length.toLocaleString("fa-IR")} متخصص منتخب در لیست شما
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {specialists.map((spc) => (
                <SpecialistCard
                  key={spc.id}
                  href={`/specialists/${spc.id}`}
                  name={`${spc.firstName} ${spc.lastName}`}
                  rating={spc.rating}
                  totalReviews={spc.totalReviews}
                  completedJobs={spc.completedJobs}
                  skills={spc.skills}
                  bio={spc.bio}
                  verified={spc.isVerified}
                  location={spc.provinceName}
                  action={<FavoriteButton specialistId={spc.id} />}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </AppPage>
  );
}
