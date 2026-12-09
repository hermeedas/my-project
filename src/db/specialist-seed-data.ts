// ─── KARIXO CURATED SPECIALIST DEMO FIXTURES ───────────────────────────────
// Development-only fixture rows for local workflows. `seed-db.ts` inserts
// them only in local non-production runtimes. Their reserved IDs are excluded
// by every public specialist surface, including if old rows remain in a DB.
//
// This module MUST NOT be imported by runtime routes. The public search
// contract lives in src/services/search/specialistSearch.ts.

import { specialistProfiles, users } from "./schema";
import { SPECIALTY_BY_SLUG, ALL_SPECIALTIES, serviceIdFromSlug } from "./taxonomy";

export interface SpecialistSeedRecord {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  bio: string;
  /** Taxonomy slugs — the specialist's declared expertise. */
  specialtySlugs: string[];
  /** Geography slugs (ids in the DB). */
  provinceSlug: string;
  citySlug: string;
  /** Extra cities the specialist is willing to travel to. */
  serviceAreaCitySlugs?: string[];
  rating: number;
  totalReviews: number;
  completedJobs: number;
  experienceYears: number;
  responseTimeMinutes: number;
  cancellationRate: number;
  basePrice: number;
  /** Only verified + active specialists appear in public search. */
  isVerified: boolean;
  isActive: boolean;
  createdAt: string;
}

const SPECIALIST_SEEDS: SpecialistSeedRecord[] = [
  {
    id: "spc_001",
    firstName: "حسین",
    lastName: "رضایی",
    avatarUrl: null,
    bio: "متخصص با تجربه در تعمیر و نصب انواع کولر گازی و آبی، دارای گارانتی معتبر.",
    specialtySlugs: ["ac-repair", "ac-install", "ac-gas-charge", "evap-cooler"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    rating: 4.7,
    totalReviews: 128,
    completedJobs: 230,
    experienceYears: 10,
    responseTimeMinutes: 15,
    cancellationRate: 2,
    basePrice: 350000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-04-01T08:00:00.000Z",
  },
  {
    id: "spc_002",
    firstName: "مهدی",
    lastName: "کریمی",
    avatarUrl: null,
    bio: "خدمات نظافتی حرفه‌ای منزل و اداری با تیم مجرب و تجهیزات کامل.",
    specialtySlugs: ["home-cleaning", "office-cleaning", "carpet-wash", "sofa-wash"],
    provinceSlug: "alborz",
    citySlug: "karaj-0",
    serviceAreaCitySlugs: ["fardis-0", "tehran-city-0"],
    rating: 4.9,
    totalReviews: 340,
    completedJobs: 560,
    experienceYears: 8,
    responseTimeMinutes: 10,
    cancellationRate: 1,
    basePrice: 450000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-02-11T08:00:00.000Z",
  },
  {
    id: "spc_003",
    firstName: "رضا",
    lastName: "احمدی",
    avatarUrl: null,
    bio: "تعمیرات تخصصی موبایل و لپ‌تاپ، تعویض ال‌سی‌دی و رفع مشکلات نرم‌افزاری.",
    specialtySlugs: ["mobile-repair", "laptop-repair", "data-recovery"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    rating: 4.5,
    totalReviews: 85,
    completedJobs: 142,
    experienceYears: 6,
    responseTimeMinutes: 30,
    cancellationRate: 4,
    basePrice: 500000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-06-20T08:00:00.000Z",
  },
  {
    id: "spc_004",
    firstName: "علی",
    lastName: "کاظمی",
    avatarUrl: null,
    bio: "مکانیک سیار با ۱۵ سال سابقه، عیب‌یابی با دیاگ و تعمیر در محل.",
    specialtySlugs: ["mobile-mechanic", "engine-repair", "diagnostics", "auto-electric"],
    provinceSlug: "isfahan",
    citySlug: "isfahan-city-0",
    rating: 4.8,
    totalReviews: 210,
    completedJobs: 380,
    experienceYears: 15,
    responseTimeMinutes: 20,
    cancellationRate: 3,
    basePrice: 400000,
    isVerified: true,
    isActive: true,
    createdAt: "2023-11-05T08:00:00.000Z",
  },
  {
    id: "spc_005",
    firstName: "سعید",
    lastName: "مرادی",
    avatarUrl: null,
    bio: "نقاشی ساختمان و کناف‌کاری با اجرای تمیز و تحویل به‌موقع.",
    specialtySlugs: ["painting", "drywall", "plastering"],
    provinceSlug: "fars",
    citySlug: "shiraz-0",
    rating: 4.6,
    totalReviews: 95,
    completedJobs: 170,
    experienceYears: 12,
    responseTimeMinutes: 45,
    cancellationRate: 5,
    basePrice: 600000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-01-18T08:00:00.000Z",
  },
  {
    id: "spc_006",
    firstName: "مریم",
    lastName: "حسینی",
    avatarUrl: null,
    bio: "آرایشگر تخصصی و متخصص میکاپ عروس با بیش از ۹ سال سابقه.",
    specialtySlugs: ["womens-hair", "bridal-makeup", "hair-color", "nail-art"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    rating: 4.9,
    totalReviews: 420,
    completedJobs: 630,
    experienceYears: 9,
    responseTimeMinutes: 25,
    cancellationRate: 2,
    basePrice: 800000,
    isVerified: true,
    isActive: true,
    createdAt: "2023-09-30T08:00:00.000Z",
  },
  {
    id: "spc_007",
    firstName: "کاوه",
    lastName: "نیک‌پور",
    avatarUrl: null,
    bio: "لوله‌کش ساختمان، رفع گرفتگی و نشت‌یابی با دستگاه، خدمات شبانه‌روزی.",
    specialtySlugs: ["water-plumbing", "drain-unblock", "leak-detection", "faucet-repair"],
    provinceSlug: "fars",
    citySlug: "shiraz-0",
    serviceAreaCitySlugs: ["marvdasht-0"],
    rating: 4.6,
    totalReviews: 156,
    completedJobs: 265,
    experienceYears: 11,
    responseTimeMinutes: 20,
    cancellationRate: 3,
    basePrice: 320000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-03-12T08:00:00.000Z",
  },
  {
    id: "spc_008",
    firstName: "فاطمه",
    lastName: "صادقی",
    avatarUrl: null,
    bio: "پرستار سالمند با مدرک رسمی، آشنا به مراقبت از بیماران آلزایمری.",
    specialtySlugs: ["elderly-care", "patient-care", "injection"],
    provinceSlug: "khorasan-razavi",
    citySlug: "mashhad-1",
    rating: 4.8,
    totalReviews: 74,
    completedJobs: 118,
    experienceYears: 7,
    responseTimeMinutes: 35,
    cancellationRate: 2,
    basePrice: 550000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-05-22T08:00:00.000Z",
  },
  {
    id: "spc_009",
    firstName: "امیر",
    lastName: "دهقان",
    avatarUrl: null,
    bio: "طراح و توسعه‌دهنده وب‌سایت، متخصص وردپرس و فروشگاه‌های اینترنتی.",
    specialtySlugs: ["web-design", "seo", "app-dev"],
    provinceSlug: "isfahan",
    citySlug: "isfahan-city-0",
    rating: 4.7,
    totalReviews: 62,
    completedJobs: 91,
    experienceYears: 8,
    responseTimeMinutes: 60,
    cancellationRate: 4,
    basePrice: 2500000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-07-08T08:00:00.000Z",
  },
  {
    id: "spc_010",
    firstName: "نرگس",
    lastName: "اکبری",
    avatarUrl: null,
    bio: "مدرس زبان انگلیسی و آمادگی آیلتس، تدریس آنلاین و حضوری.",
    specialtySlugs: ["english-tutor", "ielts-toefl"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    rating: 4.9,
    totalReviews: 188,
    completedJobs: 340,
    experienceYears: 10,
    responseTimeMinutes: 40,
    cancellationRate: 1,
    basePrice: 450000,
    isVerified: true,
    isActive: true,
    createdAt: "2023-12-14T08:00:00.000Z",
  },
  {
    id: "spc_011",
    firstName: "بهرام",
    lastName: "قاسمی",
    avatarUrl: null,
    bio: "برق‌کار ساختمان، سیم‌کشی، نصب لوستر و رفع اتصالی، دارای پروانه.",
    specialtySlugs: ["house-wiring", "lighting-install", "electrical-fault", "switch-socket"],
    provinceSlug: "khuzestan",
    citySlug: "ahvaz-0",
    rating: 4.5,
    totalReviews: 103,
    completedJobs: 197,
    experienceYears: 13,
    responseTimeMinutes: 25,
    cancellationRate: 4,
    basePrice: 380000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-02-27T08:00:00.000Z",
  },
  {
    id: "spc_012",
    firstName: "سمیرا",
    lastName: "یوسفی",
    avatarUrl: null,
    bio: "کاشت و طراحی ناخن، خدمات در سالن و منزل با مواد درجه‌یک.",
    specialtySlugs: ["nail-art", "lash-brow"],
    provinceSlug: "gilan",
    citySlug: "rasht-0",
    rating: 4.7,
    totalReviews: 91,
    completedJobs: 154,
    experienceYears: 5,
    responseTimeMinutes: 30,
    cancellationRate: 3,
    basePrice: 400000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-08-03T08:00:00.000Z",
  },
  {
    id: "spc_013",
    firstName: "جواد",
    lastName: "شریفی",
    avatarUrl: null,
    bio: "باربری و اسباب‌کشی منزل با کارگر ماهر و بسته‌بندی حرفه‌ای.",
    specialtySlugs: ["home-moving", "packing", "pickup-truck", "heavy-moving"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    serviceAreaCitySlugs: ["karaj-0", "eslamshahr-0"],
    rating: 4.4,
    totalReviews: 132,
    completedJobs: 288,
    experienceYears: 9,
    responseTimeMinutes: 18,
    cancellationRate: 6,
    basePrice: 700000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-01-09T08:00:00.000Z",
  },
  {
    id: "spc_014",
    firstName: "زهرا",
    lastName: "موسوی",
    avatarUrl: null,
    bio: "کابینت‌ساز و طراح دکوراسیون داخلی، اجرای کمد دیواری و کابینت ام‌دی‌اف.",
    specialtySlugs: ["cabinet-making", "wardrobe", "interior-design"],
    provinceSlug: "azarbaijan-sharghi",
    citySlug: "tabriz-0",
    rating: 4.6,
    totalReviews: 58,
    completedJobs: 88,
    experienceYears: 7,
    responseTimeMinutes: 50,
    cancellationRate: 3,
    basePrice: 1500000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-04-19T08:00:00.000Z",
  },
  {
    id: "spc_015",
    firstName: "پیمان",
    lastName: "رستمی",
    avatarUrl: null,
    bio: "نصب دوربین مداربسته و دزدگیر اماکن، مشاوره رایگان و گارانتی نصب.",
    specialtySlugs: ["cctv-install", "alarm-system", "access-control"],
    provinceSlug: "mazandaran",
    citySlug: "sari-0",
    rating: 4.7,
    totalReviews: 67,
    completedJobs: 112,
    experienceYears: 6,
    responseTimeMinutes: 35,
    cancellationRate: 2,
    basePrice: 900000,
    isVerified: true,
    isActive: true,
    createdAt: "2024-06-01T08:00:00.000Z",
  },
  {
    id: "spc_016",
    firstName: "سارا",
    lastName: "احمدی",
    avatarUrl: null,
    bio: "در انتظار تایید مدارک — آرایشگر زنانه با سابقه کار در سالن‌های معتبر.",
    specialtySlugs: ["womens-hair", "hair-color"],
    provinceSlug: "tehran",
    citySlug: "tehran-city-0",
    rating: 0,
    totalReviews: 0,
    completedJobs: 0,
    experienceYears: 3,
    responseTimeMinutes: 60,
    cancellationRate: 0,
    basePrice: 350000,
    // Intentionally unverified: must NOT appear in public search results.
    isVerified: false,
    isActive: true,
    createdAt: "2025-02-05T08:00:00.000Z",
  },
];

// ── Seed rows ───────────────────────────────────────────────────────────────

export interface SpecialistSeedRows {
  users: Array<typeof users.$inferInsert>;
  profiles: Array<typeof specialistProfiles.$inferInsert>;
  /** specialist_services rows resolved from each record's taxonomy slugs
   *  (canonical svc_ ids) so marketplace filters match the curated seeds. */
  specialistServices: Array<{ specialistId: string; serviceId: string }>;
}

/** Deterministic pseudo-phone (unique per id) for seed users. */
function seedPhoneFromId(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 10_000_000;
  return `0912${String(h).padStart(7, "0")}`;
}

/**
 * Maps the curated seed specialists into DB insert rows.
 * Verified + active records map to `verificationStatus = 'approved'` +
 * `isAvailable = true` so they are visible to the public search filters;
 * the intentionally-unverified record maps to `pending` and stays hidden.
 * Skills are resolved from taxonomy slugs to display names.
 */
export function buildSpecialistSeedRows(): SpecialistSeedRows {
  const userRows: Array<typeof users.$inferInsert> = [];
  const profileRows: Array<typeof specialistProfiles.$inferInsert> = [];

  for (const s of SPECIALIST_SEEDS) {
    const userId = `usr_${s.id}`;
    userRows.push({
      id: userId,
      phone: seedPhoneFromId(s.id),
      role: "specialist",
      isActive: true,
      isVerified: s.isVerified,
      firstName: s.firstName,
      lastName: s.lastName,
      avatarUrl: s.avatarUrl,
    });
    profileRows.push({
      id: s.id,
      userId,
      bio: s.bio,
      experienceYears: s.experienceYears,
      skills: s.specialtySlugs
        .map((slug) => SPECIALTY_BY_SLUG.get(slug)?.name)
        .filter((n): n is string => Boolean(n)),
      verificationStatus: s.isVerified ? "approved" : "pending",
      isAvailable: s.isActive,
      rating: String(s.rating),
      totalReviews: s.totalReviews,
      completedJobs: s.completedJobs,
      responseTimeMinutes: s.responseTimeMinutes,
      provinceId: s.provinceSlug,
      cityId: s.citySlug,
      minProjectPrice: String(s.basePrice),
      createdAt: new Date(s.createdAt),
    });
  }

  const specialistServices: Array<{ specialistId: string; serviceId: string }> = [];
  for (const s of SPECIALIST_SEEDS) {
    for (const slug of s.specialtySlugs) {
      if (SPECIALTY_BY_SLUG.has(slug)) {
        specialistServices.push({ specialistId: s.id, serviceId: serviceIdFromSlug(slug) });
      }
    }
  }

  return { users: userRows, profiles: profileRows, specialistServices };
}

// Fail fast in development if a record references an unknown specialty slug.
if (process.env.NODE_ENV !== "production") {
  const knownSlugs = new Set(ALL_SPECIALTIES.map((s) => s.slug));
  SPECIALIST_SEEDS.forEach((record) => {
    record.specialtySlugs.forEach((slug) => {
      if (!knownSlugs.has(slug)) {
        console.warn(
          `[karixo] specialist "${record.id}" references unknown specialty slug "${slug}"`
        );
      }
    });
  });
}
