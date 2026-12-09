// ─── KARIXO AI-READY SERVICE ──────────────────────────────────────────────
// Provider-independent interface for future AI features with complete 25-category coverage.
//
// The intent-keyword rules below are heuristic INTENT signals keyed to the
// canonical category contract slugs — NOT catalog content. The DB owns which
// categories/services actually exist and are selectable; predictions here are
// advisory suggestions for the agent UX, never an authorization or booking
// decision. A slug listed here that no longer exists in the catalog simply
// yields no supply-side match downstream — there is nothing to "drift" into
// correctness by construction.

export interface CategoryPrediction {
  categoryId: string;
  serviceName?: string;
  confidence: number;
  reason: string;
}

export interface PriceEstimate {
  available: false;
  reason: "insufficient_verified_market_data";
  message: string;
}

interface IntentRule {
  keywords: string[];
  categoryId: string;
  serviceName: string;
}

/** Intent-keyword rules — keyed to canonical category contract slugs; see header. */
const INTENT_RULES: IntentRule[] = [
  { keywords: ["کولر", "پکیج", "لوله", "آبگرمکن", "شوفاژ", "تاسیسات"], categoryId: "facilities", serviceName: "تاسیسات" },
  { keywords: ["بنایی", "نقاشی", "کناف", "گچ", "کاشی", "بازسازی"], categoryId: "building-repair", serviceName: "ساختمان" },
  { keywords: ["یخچال", "لباسشویی", "تلویزیون", "جاروبرقی", "لوازم خانگی"], categoryId: "home-electronics", serviceName: "لوازم خانگی" },
  { keywords: ["نظافت", "تمیز", "قالی", "مبل", "راه‌پله", "شستشو"], categoryId: "cleaning", serviceName: "نظافت" },
  { keywords: ["اسباب کشی", "باربری", "وانت", "پیک"], categoryId: "transport", serviceName: "حمل و نقل" },
  { keywords: ["خودرو", "ماشین", "مکانیک", "لاستیک", "صافکاری"], categoryId: "auto", serviceName: "خودرو" },
  { keywords: ["موبایل", "لپ‌تاپ", "سایت", "کامپیوتر", "برنامه‌نویسی"], categoryId: "digital", serviceName: "دیجیتال" },
  { keywords: ["آرایش", "مو", "پوست", "میکاپ", "ناخن"], categoryId: "beauty", serviceName: "زیبایی" },
  { keywords: ["تدریس", "معلم", "کنکور", "زبان", "آموزش"], categoryId: "education", serviceName: "آموزش" },
  { keywords: ["پرستار", "سالمند", "کودک", "تزریقات", "فیزیوتراپی"], categoryId: "health-care", serviceName: "سلامت" },
  { keywords: ["وکیل", "حقوقی", "حسابدار", "مالیات", "قرارداد"], categoryId: "professional-services", serviceName: "خدمات حقوقی و مالی" },
  { keywords: ["عروسی", "جشن", "تولد", "کترینگ", "تالار"], categoryId: "events", serviceName: "تشریفات" },
  { keywords: ["عکاسی", "فیلمبرداری", "آتلیه", "تدوین"], categoryId: "photography", serviceName: "عکاسی" },
  { keywords: ["کابینت", "کمد", "نجاری", "دکوراسیون"], categoryId: "carpentry", serviceName: "نجاری" },
  { keywords: ["باغبانی", "فضای سبز", "هرس", "درخت", "چمن"], categoryId: "gardening", serviceName: "باغبانی" },
  { keywords: ["دوربین", "دزدگیر", "قفل", "امنیت"], categoryId: "security", serviceName: "حفاظت" },
  { keywords: ["لوگو", "گرافیک", "طراحی", "پوستر"], categoryId: "design-art", serviceName: "طراحی و هنر" },
  { keywords: ["مربی", "بدنسازی", "فیتنس", "یوگا"], categoryId: "fitness", serviceName: "ورزش" },
  { keywords: ["سگ", "گربه", "دامپزشک", "پت"], categoryId: "pet-care", serviceName: "حیوانات خانگی" },
  { keywords: ["خیاطی", "دوخت", "لباس", "رومبلی"], categoryId: "tailoring", serviceName: "خیاطی" },
  { keywords: ["تراشکاری", "جوشکاری صنعتی", "دستگاه صنعتی"], categoryId: "industrial", serviceName: "صنعتی" },
  { keywords: ["اجاره خانه", "خرید آپارتمان", "زمین", "املاک"], categoryId: "real-estate", serviceName: "املاک" },
  { keywords: ["تور", "هتل", "بلیط", "سفر"], categoryId: "tourism", serviceName: "گردشگری" },
  { keywords: ["آشپز", "شیرینی", "کیک", "غذا"], categoryId: "food", serviceName: "غذا و نوشیدنی" },
  { keywords: ["موسیقی زنده", "دی جی", "سرگرمی"], categoryId: "entertainment", serviceName: "سرگرمی" },
];

class AiService {
  async predictCategory(description: string): Promise<CategoryPrediction[]> {
    const text = description.toLowerCase();
    const rules = INTENT_RULES;

    return rules
      .map((rule) => {
        const matches = rule.keywords.filter((k) => text.includes(k)).length;
        return {
          categoryId: rule.categoryId,
          serviceName: rule.serviceName,
          confidence: Math.min(0.95, matches * 0.28),
          reason: matches > 0 ? `بر اساس کلمات کلیدی: ${rule.keywords.filter((k) => text.includes(k)).join("، ")}` : "",
        };
      })
      .filter((p) => p.confidence > 0)
      .sort((a, b) => b.confidence - a.confidence);
  }

  async estimatePrice(_input: {
    categoryId: string;
    description: string;
    city?: string;
  }): Promise<PriceEstimate> {
    // Do not manufacture market ranges. Until a reviewed estimator can derive
    // values from a sufficient sample of completed, non-test transactions,
    // the API must clearly say that a reliable estimate is unavailable.
    return {
      available: false,
      reason: "insufficient_verified_market_data",
      message: "برای اعلام بازهٔ قابل اتکا، دادهٔ کافی از پروژه‌های واقعی و تکمیل‌شده در دسترس نیست. مبلغ را از پیشنهادهای متخصصان دریافت کنید.",
    };
  }
}

export const aiService = new AiService();
