"use client";

import { useState } from "react";
import Link from "next/link";
import { Star, CheckCircle, Briefcase, Clock, ShieldCheck, MessageSquare, Award, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Tabs } from "@/components/ui/Tabs";
import { FavoriteButton } from "@/components/ui/FavoriteButton";
import { BookingWidget } from "@/components/booking/BookingWidget";
import { formatRelativeTime } from "@/core/utils/jalali";

export type PublicSpecialistProfile = {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  bio: string | null;
  rating: number | null;
  totalReviews: number;
  completedJobs: number;
  skills: string[];
  isVerified: boolean;
  isAvailable: boolean;
  trustScore: number;
  experienceYears: number | null;
  responseTimeMinutes: number | null;
  startingPrice: number | null;
  hourlyRate: number | null;
  qualifications: {
    serviceSlug: string;
    serviceName: string;
    riskLabelFa: string;
    qualified: boolean;
    badges: string[];
    needsReview: boolean;
  }[];
  bookableServices: { id: string; slug: string; name: string }[];
};

export type PublicReview = {
  id: string;
  rating: number;
  comment: string | null;
  reviewerName: string | null;
  createdAt: string;
};

export type PublicPortfolioItem = {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  projectDate: string | null;
};

type Props = {
  specialist: PublicSpecialistProfile;
  reviews: PublicReview[];
  portfolio: PublicPortfolioItem[];
};

export default function SpecialistProfileInteractive({
  specialist,
  reviews,
  portfolio,
}: Props) {
  const [activeTab, setActiveTab] = useState<"about" | "reviews" | "portfolio">("about");

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <section className="lg:col-span-2 space-y-6">
        {/* Profile Header Card */}
        <div className="surface-card relative overflow-hidden p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row items-center gap-5 relative z-10">
            <div className="shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-blue-600/20 border-2 border-blue-500/40 text-blue-300 flex items-center justify-center font-black text-2xl sm:text-3xl overflow-hidden">
              {specialist.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  decoding="async"
                  src={specialist.avatarUrl}
                  alt={specialist.fullName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{specialist.fullName?.[0] || "م"}</span>
              )}
            </div>
            <div className="flex-1 text-center sm:text-right">
              <div className="flex items-center gap-2 justify-center sm:justify-start flex-wrap mb-2">
                <h2 className="text-2xl font-black text-text sm:text-3xl">
                  {specialist.fullName}
                </h2>
                {specialist.isVerified && (
                  <Badge variant="success" size="sm">
                    <CheckCircle size={12} className="ml-1" />
                    احراز هویت شده
                  </Badge>
                )}
              </div>
              {specialist.bio && (
                <p className="mb-4 text-xs leading-relaxed text-text-secondary sm:text-sm">
                  {specialist.bio}
                </p>
              )}
              <div className="flex items-center gap-4 justify-center sm:justify-start text-xs text-zinc-400 flex-wrap">
                {specialist.rating !== null && specialist.totalReviews > 0 ? (
                  <span className="flex items-center gap-1 text-amber-400 font-bold">
                    <Star size={13} className="fill-amber-400" />
                    {specialist.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })} ({specialist.totalReviews.toLocaleString("fa-IR")} نظر)
                  </span>
                ) : (
                  <span>هنوز نظری ثبت نشده است</span>
                )}
                <span className="flex items-center gap-1">
                  <Briefcase size={13} className="text-blue-400" />
                  {specialist.completedJobs.toLocaleString("fa-IR")} پروژه تکمیل‌شده
                </span>
                <span className="flex items-center gap-1 text-emerald-400 font-bold">
                  <ShieldCheck size={13} />
                  {specialist.trustScore} امتیاز اعتماد
                </span>
              </div>
            </div>
          </div>
        </div>

        <Tabs
          tabs={[
            { id: "about", label: "درباره متخصص" },
            { id: "reviews", label: "نظرات کارفرمایان", count: reviews.length },
            { id: "portfolio", label: "نمونه‌کارها" },
          ]}
          activeTab={activeTab}
          onChange={(t) => setActiveTab(t as "about" | "reviews" | "portfolio")}
        >
          {activeTab === "about" && (
            <div className="space-y-6">
              <div className="surface-card p-6">
                <h3 className="mb-3 text-sm font-bold text-text-secondary">مهارت‌ها و تخصص‌ها</h3>
                {specialist.skills.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {specialist.skills.map((skill) => (
                      <Badge key={skill} variant="info" size="sm">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-text-muted">مهارتی ثبت نشده است.</p>
                )}

                {specialist.qualifications.length > 0 && (
                  <div className="mt-5 border-t border-zinc-800 pt-4">
                    <h4 className="mb-2 text-xs font-bold text-text-secondary">
                      وضعیت تاییدیه خدمات ({specialist.qualifications.length.toLocaleString("fa-IR")})
                    </h4>
                    <div className="flex flex-wrap gap-2">
                      {specialist.qualifications.map((q) => (
                        <span
                          key={q.serviceSlug}
                          title={`سطح ریسک: ${q.riskLabelFa}`}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ${
                            q.qualified
                              ? "bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/30"
                              : "bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30"
                          }`}
                        >
                          {q.qualified ? <CheckCircle size={11} /> : <Clock size={11} />}
                          {q.serviceName}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { icon: <Award size={20} />, label: "سابقه کاری", value: specialist.experienceYears == null ? "ثبت نشده" : `${specialist.experienceYears.toLocaleString("fa-IR")} سال` },
                  { icon: <Clock size={20} />, label: "سرعت پاسخگویی", value: specialist.responseTimeMinutes == null ? "ثبت نشده" : `${specialist.responseTimeMinutes.toLocaleString("fa-IR")} دقیقه` },
                  { icon: <ShieldCheck size={20} />, label: "احراز مدارک", value: specialist.isVerified ? "تایید شده" : "در انتظار" },
                  { icon: <Star size={20} />, label: "میانگین امتیاز", value: specialist.rating === null || specialist.totalReviews === 0 ? "نظر ثبت نشده" : specialist.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 }) },
                ].map((s) => (
                  <div key={s.label} className="surface-card surface-card-hover card-lift p-4 text-center">
                    <div className="text-blue-400 flex justify-center mb-1.5">{s.icon}</div>
                    <div className="text-sm font-bold text-text">{s.value}</div>
                    <div className="mt-0.5 text-[10px] text-text-muted">{s.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === "reviews" && (
            <div className="space-y-3">
              {reviews.length === 0 ? (
                <div className="surface-card p-8 text-center text-xs text-text-muted">
                  هنوز نظری برای این متخصص ثبت نشده است.
                </div>
              ) : (
                reviews.map((review) => (
                  <div key={review.id} className="surface-card card-lift p-5">
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div>
                        <div className="text-sm font-bold text-text">{review.reviewerName || "کارفرمای کاریکسو"}</div>
                        <div className="text-[10px] text-text-faint">{formatRelativeTime(new Date(review.createdAt))}</div>
                      </div>
                      <div className="flex gap-0.5" dir="ltr">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            size={12}
                            className={s <= review.rating ? "fill-amber-400 text-amber-400" : "text-zinc-700"}
                          />
                        ))}
                      </div>
                    </div>
                    {review.comment && (
                      <p className="text-xs leading-relaxed text-text-secondary">{review.comment}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "portfolio" && (
            portfolio.length === 0 ? (
              <div className="surface-card p-8 text-center text-xs text-text-muted">
                نمونه‌کاری برای نمایش موجود نیست.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {portfolio.map((item) => (
                  <div key={item.id} className="surface-card card-lift overflow-hidden">
                    {item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img loading="lazy" decoding="async" src={item.imageUrl} alt={item.title} className="h-40 w-full object-cover" />
                    ) : (
                      <div className="flex h-40 items-center justify-center bg-surface-muted text-4xl" aria-hidden="true">🛠</div>
                    )}
                    <div className="p-4">
                      <div className="text-sm font-bold text-text">{item.title}</div>
                      {item.description && (
                        <p className="mt-1 text-xs leading-relaxed text-text-muted">{item.description}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </Tabs>
      </section>

      {/* Sidebar Actions */}
      <aside>
        <div className="surface-card sticky top-24 space-y-4 p-6">
          {(specialist.startingPrice != null || specialist.hourlyRate != null) && (
            <div className="rounded-2xl border border-border bg-surface-muted p-4">
              <div className="mb-2 text-[10px] text-text-faint">تعرفه و برآورد قیمت</div>
              <div className="flex justify-between items-center">
                {specialist.startingPrice != null && (
                  <div>
                    <div className="font-black text-emerald-400 text-base">
                      {specialist.startingPrice.toLocaleString("fa-IR")} تومان
                    </div>
                    <div className="text-[9px] text-zinc-500">پایه هر پروژه</div>
                  </div>
                )}
                {specialist.hourlyRate != null && (
                  <div>
                    <div className="font-black text-cyan-400 text-base">
                      {specialist.hourlyRate.toLocaleString("fa-IR")} تومان
                    </div>
                    <div className="text-[9px] text-zinc-500">نرخ ساعتی</div>
                  </div>
                )}
              </div>
            </div>
          )}

          <h3 className="text-sm font-bold text-text">درخواست خدمت از {specialist.fullName}</h3>
          <p className="text-xs leading-relaxed text-text-muted">
            سفارش خود را به رایگان ثبت کنید تا این متخصص قیمت و زمان‌بندی دقیق را پیشنهاد دهد.
          </p>

          <Link href={`/client/create-request?specialist=${specialist.id}`} className="block">
            <Button className="cta-shine w-full text-xs font-bold" size="lg">
              ثبت درخواست و دریافت آفر
            </Button>
          </Link>

          <Link href={`/chat?with=${specialist.id}`} className="block">
            <Button variant="outline" className="w-full text-xs" size="lg">
              <MessageSquare size={14} className="ml-1.5" />
              ارسال پیام
            </Button>
          </Link>

          <FavoriteButton specialistId={specialist.id} variant="full" />

          <BookingWidget
            specialistId={specialist.id}
            services={(specialist.bookableServices ?? []).map((s) => ({ id: s.id, name: s.name }))}
          />

          <div className="flex items-center gap-1.5 border-t border-border pt-3 text-[11px] leading-relaxed text-text-muted">
            <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
            <span>پرداخت، قرارداد و تسویه این معامله در کاریکسو قابل پیگیری است</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
