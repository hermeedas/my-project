"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ArrowRight,
  User,
  Briefcase,
  MapPin,
  Star,
  CheckCircle,
  Edit,
  Plus,
  Save,
  Camera,
  MessageSquare,
  ShieldCheck,
  XCircle,
  Clock,
  Award,
  DollarSign,
  Trash2,
  Calendar,
  BadgeCheck,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { AppPage } from "@/components/layout/AppPage";
import { PageHeader } from "@/components/ui/PageHeader";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { LocationPicker } from "@/components/ui/LocationPicker";
import { SpecialtySelector } from "@/components/specialist/SpecialtySelector";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { showToast } from "@/components/ui/Toast";
import { PROVINCE_BY_SLUG, CITY_BY_SLUG } from "@/db/geography";
import { deriveIdentityState, identityStateBadgeVariant, identityStateLabelFa } from "@/core/trust/identityStatus";
import { useCurrentUser, broadcastAuthChange } from "@/core/hooks/useCurrentUser";
import { authHeaders } from "@/components/auth/session";
import { formatJalaliDate, formatToman } from "@/core/utils/jalali";
import { processImage, uploadImage } from "@/core/utils/image";
import { playClickTick, playSuccessChime } from "@/core/sound/soundEngine";
import { DOCUMENT_LABEL_FA } from "@/db/service-requirements";

interface SpecialistProfile {
  id: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  phone: string | null;
  bio: string | null;
  experienceYears: number;
  minProjectPrice: number | null;
  hourlyRate: number | null;
  workHours: { days: string[]; start: string; end: string } | null;
  workHistory: Array<{ title: string; period: string; description: string }>;
  isAvailable: boolean;
  verificationStatus: string;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  responseTimeMinutes: number | null;
  trustScore: number;
  provinceId: string | null;
  provinceName: string | null;
  cityId: string | null;
  cityName: string | null;
  address: string | null;
  maxTravelDistance: number | null;
  stats: {
    offersCount: number;
    pendingOffers: number;
    acceptedOffers: number;
    activeProjects: number;
  };
  profileCompletion: {
    score: number;
    items: Array<{ key: string; label: string; done: boolean }>;
  };
  verificationLevel: {
    level: "basic" | "verified" | "professional";
    label: string;
    progress: number;
    requirements: Array<{ label: string; done: boolean }>;
  };
  portfolio: Array<{
    id: string;
    title: string;
    description: string | null;
    categoryId: string | null;
    categoryName: string | null;
    imageUrl: string | null;
    projectDate: string | null;
    createdAt: string;
  }>;
  documents: Array<{
    id: string;
    documentType: string;
    fileUrl: string;
    status: string;
    reviewNote: string | null;
    createdAt: string;
  }>;
}

const WEEK_DAYS = [
  { id: "saturday", label: "شنبه" },
  { id: "sunday", label: "یکشنبه" },
  { id: "monday", label: "دوشنبه" },
  { id: "tuesday", label: "سه‌شنبه" },
  { id: "wednesday", label: "چهارشنبه" },
  { id: "thursday", label: "پنجشنبه" },
  { id: "friday", label: "جمعه" },
];

// Labels come from the shared requirement registry (one definition, no drift).
const DOC_LABELS: Record<string, string> = { ...DOCUMENT_LABEL_FA };

export default function SpecialistProfilePage() {
  const { user } = useCurrentUser();
  const [profile, setProfile] = useState<SpecialistProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  // Avatar state.
  const [avatar, setAvatar] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [removeAvatarTarget, setRemoveAvatarTarget] = useState(false);

  // Form state.
  const [bio, setBio] = useState("");
  const [experienceYears, setExperienceYears] = useState(0);
  const [minProjectPrice, setMinProjectPrice] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [isAvailable, setIsAvailable] = useState(true);
  const [workDays, setWorkDays] = useState<string[]>(["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday"]);
  const [workStart, setWorkStart] = useState("09:00");
  const [workEnd, setWorkEnd] = useState("18:00");
  const [provinceId, setProvinceId] = useState("");
  const [citySlug, setCitySlug] = useState("");
  const [maxTravelDistance, setMaxTravelDistance] = useState(0);
  const [address, setAddress] = useState("");
  const [workHistory, setWorkHistory] = useState<Array<{ title: string; period: string; description: string }>>([]);
  const [historyTitle, setHistoryTitle] = useState("");
  const [historyPeriod, setHistoryPeriod] = useState("");
  const [historyDescription, setHistoryDescription] = useState("");

  // Portfolio state.
  const [portfolioTitle, setPortfolioTitle] = useState("");
  const [portfolioDescription, setPortfolioDescription] = useState("");
  const [portfolioCategory, setPortfolioCategory] = useState("");
  const [portfolioDate, setPortfolioDate] = useState("");
  const [portfolioImage, setPortfolioImage] = useState<string | null>(null);
  const [portfolioUploading, setPortfolioUploading] = useState(false);
  const [portfolioSaving, setPortfolioSaving] = useState(false);
  const [portfolioDeleteTarget, setPortfolioDeleteTarget] = useState<string | null>(null);

  const loadProfile = () => {
    fetch("/api/specialists/me", { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) return;
        const p = d.data as SpecialistProfile;
        setProfile(p);
        setAvatar(p.avatarUrl);
        setBio(p.bio ?? "");
        setExperienceYears(p.experienceYears);
        setMinProjectPrice(p.minProjectPrice != null ? String(p.minProjectPrice) : "");
        setHourlyRate(p.hourlyRate != null ? String(p.hourlyRate) : "");
        setIsAvailable(p.isAvailable);
        setWorkDays(p.workHours?.days ?? ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday"]);
        setWorkStart(p.workHours?.start ?? "09:00");
        setWorkEnd(p.workHours?.end ?? "18:00");
        setProvinceId(p.provinceId ?? "");
        setCitySlug(p.cityId ?? "");
        setMaxTravelDistance(p.maxTravelDistance ?? 0);
        setAddress(p.address ?? "");
        setWorkHistory(p.workHistory);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadProfile();
  }, []);

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    playClickTick();
    try {
      const processed = await processImage(file, { maxDimension: 512, quality: 0.82 });
      setAvatarPreview(processed.url);
      const url = await uploadImage(processed.blob, "avatars", authHeaders);
      if (!url) {
        showToast("error", "خطا در بارگذاری تصویر");
        return;
      }
      const res = await fetch("/api/specialists/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ avatarUrl: url }),
      });
      const data = await res.json();
      if (res.ok) {
        setAvatar(url);
        playSuccessChime();
        showToast("success", "تصویر پروفایل به‌روزرسانی شد");
        try {
          const stored = window.localStorage.getItem("karixo_user");
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.avatarUrl = url;
            window.localStorage.setItem("karixo_user", JSON.stringify(parsed));
            broadcastAuthChange();
          }
        } catch {
          /* non-fatal */
        }
      } else {
        showToast("error", data.message || "خطا در ذخیره تصویر");
      }
    } catch {
      showToast("error", "فایل تصویر معتبر نیست");
    } finally {
      setAvatarUploading(false);
      setAvatarPreview(null);
      e.target.value = "";
    }
  };

  const handleAvatarRemove = async () => {
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ avatarUrl: null }),
      });
      if (res.ok) {
        setAvatar(null);
        setRemoveAvatarTarget(false);
        showToast("success", "تصویر پروفایل حذف شد");
        try {
          const stored = window.localStorage.getItem("karixo_user");
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.avatarUrl = null;
            window.localStorage.setItem("karixo_user", JSON.stringify(parsed));
            broadcastAuthChange();
          }
        } catch {
          /* non-fatal */
        }
      } else {
        showToast("error", "خطا در حذف تصویر");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const addHistory = () => {
    const title = historyTitle.trim();
    if (!title) {
      showToast("error", "عنوان سابقه الزامی است");
      return;
    }
    playClickTick();
    setWorkHistory([
      ...workHistory,
      { title, period: historyPeriod.trim(), description: historyDescription.trim() },
    ]);
    setHistoryTitle("");
    setHistoryPeriod("");
    setHistoryDescription("");
  };

  const removeHistory = (index: number) => {
    playClickTick();
    setWorkHistory(workHistory.filter((_, i) => i !== index));
  };

  const handlePortfolioImage = async (file: File) => {
    setPortfolioUploading(true);
    playClickTick();
    try {
      const processed = await processImage(file, { maxDimension: 1280, quality: 0.82 });
      const url = await uploadImage(processed.blob, "portfolio", authHeaders);
      if (url) {
        setPortfolioImage(url);
        showToast("success", "تصویر نمونه‌کار بارگذاری شد");
      } else {
        showToast("error", "خطا در بارگذاری تصویر");
      }
    } catch {
      showToast("error", "فایل تصویر معتبر نیست");
    } finally {
      setPortfolioUploading(false);
    }
  };

  const addPortfolio = async () => {
    if (!portfolioTitle.trim()) {
      showToast("error", "عنوان نمونه‌کار الزامی است");
      return;
    }
    setPortfolioSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me/portfolio", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          title: portfolioTitle.trim(),
          description: portfolioDescription.trim(),
          categoryId: portfolioCategory || undefined,
          imageUrl: portfolioImage,
          projectDate: portfolioDate ? new Date(portfolioDate).toISOString() : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", "نمونه‌کار با موفقیت افزوده شد");
        setPortfolioTitle("");
        setPortfolioDescription("");
        setPortfolioCategory("");
        setPortfolioDate("");
        setPortfolioImage(null);
        loadProfile();
      } else {
        showToast("error", data.message || "خطا در ثبت نمونه‌کار");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setPortfolioSaving(false);
    }
  };

  const deletePortfolio = async () => {
    if (!portfolioDeleteTarget) return;
    playClickTick();
    try {
      const res = await fetch(`/api/specialists/me/portfolio/${portfolioDeleteTarget}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (res.ok) {
        showToast("success", "نمونه‌کار حذف شد");
        setPortfolioDeleteTarget(null);
        loadProfile();
      } else {
        showToast("error", "خطا در حذف نمونه‌کار");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    }
  };

  const handleSave = async () => {
    setSaving(true);
    playClickTick();
    try {
      const res = await fetch("/api/specialists/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          bio,
          experienceYears,
          minProjectPrice: minProjectPrice ? Number(minProjectPrice) : undefined,
          hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
          isAvailable,
          workHours:
            workDays.length > 0 ? { days: workDays, start: workStart, end: workEnd } : null,
          workHistory,
          provinceId,
          cityId: citySlug,
          maxTravelDistance,
          address,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        playSuccessChime();
        showToast("success", "پروفایل با موفقیت به‌روزرسانی شد");
        setEditing(false);
        loadProfile();
      } else {
        showToast("error", data.message || "خطا در ذخیره پروفایل");
      }
    } catch {
      showToast("error", "خطا در ارتباط با سرور");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AppPage maxWidth="4xl">
        <p className="py-16 text-center text-sm text-text-muted">در حال بارگذاری اطلاعات پروفایل متخصص...</p>
      </AppPage>
    );
  }

  if (!profile) {
    return (
      <AppPage maxWidth="4xl">
        <div className="flex flex-col items-center gap-4 py-16">
          <p className="text-text-secondary">پروفایل متخصص یافت نشد</p>
          <Link href="/specialist/dashboard"><Button variant="outline">بازگشت به داشبورد</Button></Link>
        </div>
      </AppPage>
    );
  }

  const identityState = deriveIdentityState(profile.verificationStatus);

  return (
    <AppPage maxWidth="4xl">
      <div className="space-y-6">
        <PageHeader
          backHref="/specialist/dashboard"
          backLabel="بازگشت به میز کار"
          title="پروفایل حرفه‌ای و رزومه متخصص"
          actions={
            <Link href={`/specialists/${profile.id}`}>
              <Button size="sm" variant="outline">
                <BadgeCheck size={14} className="text-accent" />
                نمای عمومی
              </Button>
            </Link>
          }
        />
        {/* Profile Header */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="relative">
              <div className="w-24 h-24 rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white text-3xl font-bold overflow-hidden shadow-lg border-2 border-blue-500/30">
                {(avatar || avatarPreview) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarPreview || avatar || ""}
                    alt="تصویر پروفایل"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  user?.firstName?.[0] || "م"
                )}
              </div>
              <label className="absolute bottom-0 left-0 w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white shadow-lg hover:bg-blue-500 transition-colors cursor-pointer border border-zinc-900">
                {avatarUploading ? (
                  <span className="animate-spin inline-block text-xs">◌</span>
                ) : (
                  <Camera size={14} aria-hidden="true" />
                )}
                <input
                  type="file"
                  aria-label="انتخاب تصویر پروفایل"
                  accept="image/*"
                  className="hidden"
                  onChange={handleAvatarChange}
                  disabled={avatarUploading}
                />
              </label>
            </div>

            <div className="flex-1 text-center sm:text-right">
              <div className="flex items-center gap-2 justify-center sm:justify-start mb-1 flex-wrap">
                <h2 className="text-xl font-bold text-white">
                  {profile.firstName} {profile.lastName}
                </h2>
                <Badge variant={identityStateBadgeVariant(identityState)} size="sm">
                  {identityState === "approved" ? <CheckCircle size={12} className="ml-1" /> : <Clock size={12} className="ml-1" />}
                  {identityStateLabelFa(identityState)}
                </Badge>
                <Badge
                  variant={
                    profile.verificationLevel.level === "professional"
                      ? "success"
                      : profile.verificationLevel.level === "verified"
                      ? "info"
                      : "default"
                  }
                  size="sm"
                >
                  <ShieldCheck size={12} className="ml-1" />
                  سطح {profile.verificationLevel.label}
                </Badge>
              </div>

              <div className="flex items-center gap-4 justify-center sm:justify-start text-xs text-zinc-400 flex-wrap">
                <span className="flex items-center gap-1 text-amber-400 font-bold">
                  <Star size={13} className="fill-amber-400" />
                  {profile.rating > 0
                    ? profile.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 })
                    : "۵.۰"}{" "}
                  ({profile.totalReviews.toLocaleString("fa-IR")} نظر)
                </span>
                <span>•</span>
                <span>{profile.completedJobs.toLocaleString("fa-IR")} پروژه موفق</span>
                <span>•</span>
                <span>
                  {profile.responseTimeMinutes
                    ? `پاسخگویی میانگین ${profile.responseTimeMinutes.toLocaleString("fa-IR")} دقیقه`
                    : "پاسخگویی سریع"}
                </span>
              </div>

              <div className="flex items-center gap-2 justify-center sm:justify-start mt-2 flex-wrap">
                <Badge variant="info" size="sm">
                  <ShieldCheck size={12} className="ml-1" />
                  امتیاز اعتماد: {profile.trustScore} از ۱۰۰
                </Badge>
                <span
                  className={`flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border ${
                    isAvailable
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      : "bg-zinc-950 text-zinc-500 border-zinc-800"
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isAvailable ? "bg-emerald-400 animate-pulse" : "bg-zinc-600"}`} />
                  {isAvailable ? "آماده دریافت پروژه جدید" : "غیرفعال (عدم پذیرش)"}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {avatar && (
                <Button variant="ghost" size="sm" className="text-red-400 hover:bg-red-500/10 text-xs" onClick={() => setRemoveAvatarTarget(true)}>
                  <Trash2 size={14} className="ml-1" />
                  حذف عکس
                </Button>
              )}
              <Button
                variant={editing ? "success" : "outline"}
                className="rounded-xl text-xs font-bold border-zinc-800"
                onClick={() => (editing ? handleSave() : setEditing(true))}
                loading={saving}
              >
                {editing ? (
                  <>
                    <Save size={14} className="ml-1" />
                    ذخیره تغییرات
                  </>
                ) : (
                  <>
                    <Edit size={14} className="ml-1" />
                    ویرایش پروفایل
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>

        {/* Stats strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "امتیاز رضایت", value: profile.rating > 0 ? profile.rating.toLocaleString("fa-IR", { maximumFractionDigits: 1 }) : "۵.۰", icon: <Star size={18} className="mx-auto text-amber-400" /> },
            { label: "پروژه‌های فعال", value: profile.stats.activeProjects.toLocaleString("fa-IR"), icon: <Briefcase size={18} className="mx-auto text-cyan-400" /> },
            { label: "پیشنهادهای ارسالی", value: profile.stats.offersCount.toLocaleString("fa-IR"), icon: <MessageSquare size={18} className="mx-auto text-blue-400" /> },
            { label: "سابقه کاری", value: `${profile.experienceYears.toLocaleString("fa-IR")} سال`, icon: <Award size={18} className="mx-auto text-emerald-400" /> },
          ].map((s, i) => (
            <div key={i} className="bg-zinc-900/60 border border-zinc-800/80 rounded-2xl p-4 text-center card-lift">
              <div className="mb-1">{s.icon}</div>
              <div className="font-bold text-base text-white">{s.value}</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Profile completion */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <h3 className="font-bold text-sm text-zinc-200">میزان تکمیل پروفایل تخصصی</h3>
            <span className="font-bold text-base text-blue-400">
              {profile.profileCompletion.score.toLocaleString("fa-IR")}٪
            </span>
          </div>
          <div className="h-2 bg-zinc-950 rounded-full overflow-hidden mb-4 border border-zinc-800">
            <div
              className="h-full bg-gradient-to-l from-blue-500 to-cyan-400 transition-all"
              style={{ width: `${profile.profileCompletion.score}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {profile.profileCompletion.items.map((item) => (
              <span
                key={item.key}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
                  item.done
                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                    : "bg-zinc-950 text-zinc-500 border-zinc-800"
                }`}
              >
                {item.done ? <CheckCircle size={12} /> : <XCircle size={12} />}
                {item.label}
              </span>
            ))}
          </div>
        </div>

        {/* About Me */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <h3 className="font-bold text-sm text-zinc-200 mb-3">درباره و بیوگرافی کاری</h3>
          {editing ? (
            <textarea
              value={bio}
              aria-label="درباره من"
              onChange={(e) => setBio(e.target.value)}
              rows={4}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-xs sm:text-sm text-white outline-none focus:border-blue-500 resize-none"
            />
          ) : (
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-300">{profile.bio || "توضیحاتی ثبت نشده است."}</p>
          )}
        </div>

        {/* Specialty selection — the ONLY write path is the structured selector */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-zinc-200">مهارت‌ها و تخصص‌های شما</h3>
          </div>
          <SpecialtySelector onSaved={loadProfile} />
        </div>

        {/* Portfolio */}
        <div className="bg-zinc-900/60 border border-zinc-800/80 rounded-3xl p-6">
          <h3 className="font-bold text-sm text-zinc-200 mb-4">نمونه‌کارها و پروژه‌های اجرا شده</h3>

          {/* Add form */}
          <div className="bg-zinc-950/70 border border-zinc-800 rounded-2xl p-4 mb-4 space-y-3">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-800 text-xs text-zinc-300 hover:border-zinc-700 cursor-pointer bg-zinc-900">
                {portfolioUploading ? (
                  <span className="animate-spin inline-block">◌</span>
                ) : (
                  <Upload size={14} />
                )}
                {portfolioImage ? "تغییر تصویر" : "بارگذاری تصویر نمونه‌کار"}
                <input
                  type="file"
                  aria-label="افزودن تصویر به نمونه‌کارها"
                  accept="image/*"
                  className="hidden"
                  disabled={portfolioUploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handlePortfolioImage(file);
                    e.target.value = "";
                  }}
                />
              </label>
              {portfolioImage && (
                // eslint-disable-next-line @next/next/no-img-element
                <img loading="lazy" decoding="async" src={portfolioImage} alt="پیش‌نمایش نمونه‌کار" className="w-14 h-14 rounded-xl object-cover border border-zinc-800" />
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                placeholder="عنوان نمونه‌کار (الزامی)"
                value={portfolioTitle}
                onChange={(e) => setPortfolioTitle(e.target.value)}
                className="bg-zinc-950"
              />
              <Input
                type="date"
                dir="ltr"
                placeholder="تاریخ پروژه"
                value={portfolioDate}
                onChange={(e) => setPortfolioDate(e.target.value)}
                className="bg-zinc-950"
              />
            </div>
            <textarea
              value={portfolioDescription}
              onChange={(e) => setPortfolioDescription(e.target.value)}
              rows={2}
              placeholder="توضیح کوتاه درباره جزئیات پروژه..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-xs text-white outline-none focus:border-blue-500 resize-none"
            aria-label="توضیح کوتاه درباره جزئیات پروژه" />
            <Button size="sm" loading={portfolioSaving} onClick={addPortfolio} disabled={!portfolioTitle.trim()} className="bg-blue-600 hover:bg-blue-500 text-xs font-bold rounded-xl">
              <Plus size={14} className="ml-1" />
              ثبت و نمایش در رزومه
            </Button>
          </div>

          {profile.portfolio.length === 0 ? (
            <p className="text-xs text-zinc-500">نمونه‌کاری ثبت نشده است.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {profile.portfolio.map((item) => (
                <div key={item.id} className="bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden card-lift">
                  {item.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img loading="lazy" decoding="async" src={item.imageUrl} alt={item.title} className="w-full h-36 object-cover" />
                  )}
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-bold text-xs sm:text-sm text-white">{item.title}</h4>
                        {item.categoryName && (
                          <Badge variant="info" size="sm" className="mt-1">{item.categoryName}</Badge>
                        )}
                      </div>
                      <button
                        onClick={() => setPortfolioDeleteTarget(item.id)}
                        className="text-red-400 hover:opacity-70 shrink-0 cursor-pointer"
                        aria-label="حذف نمونه‌کار"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    {item.description && (
                      <p className="text-xs text-zinc-400 mt-2 leading-relaxed">{item.description}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={removeAvatarTarget}
        onClose={() => setRemoveAvatarTarget(false)}
        onConfirm={handleAvatarRemove}
        title="حذف تصویر پروفایل"
        description="تصویر فعلی پروفایل شما حذف می‌شود."
        confirmText="حذف تصویر"
        variant="danger"
      />
      <ConfirmDialog
        open={portfolioDeleteTarget !== null}
        onClose={() => setPortfolioDeleteTarget(null)}
        onConfirm={deletePortfolio}
        title="حذف نمونه‌کار"
        description="این نمونه‌کار از پروفایل عمومی شما حذف می‌شود."
        confirmText="حذف"
        variant="danger"
      />
    </AppPage>
  );
}
