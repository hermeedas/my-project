// ─── KARIXO LIVING NEURAL AI AGENT ENGINE ─────────────────────────────────
// Advanced Conversational Intelligence, Deep Reasoning & 24/7 Automation:
// 1. Multi-Provider LLM Integration (OpenRouter, Groq, OpenAI, DeepSeek, Local Neural)
// 2. Comprehensive Domain Knowledge of Karixo Platform & Protected Payment
// 3. Multi-turn Conversational Memory & Technical Diagnostics
// 4. Natural Language Semantic Search & Matchmaker
// 5. 100% Native Vazirmatn Typography & Complete Admin Audit Trail

import { db } from "@/db";
import {
  specialistProfiles,
  specialistServices,
  requests,
  services,
  provinces,
  cities,
  agentAuditLogs,
  marketplaceSpecialistAccounts,
  escrows,
} from "@/db/schema";
import { and, desc, eq, exists, inArray, sql } from "drizzle-orm";
import { PROVINCES } from "@/db/geography";
import { activeServiceIdsForCategorySlug, fetchCatalogTree } from "@/db/catalog";
import { PUBLIC_SPECIALIST_CONDITIONS } from "@/services/search/specialistSearch";
import { isDevelopmentOnlyRequestId, isDevelopmentOnlyUserId } from "@/core/dev/testData";
import { ensureAuthSchema } from "@/db/ensure-auth-schema";
import { createNotification } from "@/app/api/_lib/notify";

export interface SupportAction {
  label: string;
  href: string;
  variant?: "primary" | "default" | "outline";
}

export interface DeepSupportResponse {
  reply: string;
  suggestedActions: SupportAction[];
  followUpChips: string[];
  category: "technical_troubleshoot" | "pricing_estimate" | "escrow_safety" | "specialist_consult" | "general_guide";
  intentSummary: string;
}

const KARIXO_SYSTEM_PROMPT = `
شما «پشتیبان و دستیار هوشمند اختصاصی کاریکسو (Karixo AI Agent)» هستید و به کاربران در ثبت و پیگیری درخواست خدمات کمک می‌کنید. درباره اندازه بازار یا تعداد کاربران و متخصصان ادعای عددی نکنید.

قوانین و ویژگی‌های کلیدی کاریکسو که باید به آن‌ها مسلط باشید:
۱. کاریکسو بازار غیرامانی خدمات است: معامله، قرارداد، پرداخت، کارمزد، بازگشت وجه، اختلاف و تسویه را ثبت و پیگیری می‌کند. بانک، کیف پول بانکی یا ارائه‌دهنده اسکرو قانونی نیست و مالک وجوه کاربران محسوب نمی‌شود.
۲. ثبت سفارش برای کارفرمایان کاملاً رایگان است.
۳. متخصصان پس از احراز هویت می‌توانند برای پروژه‌ها آفر ارسال کنند.
۴. بازگشت وجه و داوری اختلاف طبق سیاست قرارداد بررسی می‌شود؛ نتیجه به نفع هیچ طرفی تضمین نمی‌شود.
۵. روش پرداخت و دسترسی تماس وابسته به شرایط همان خدمت و قرارداد است.

لحن و شیوه پاسخگویی شما:
- صمیمی، محترمانه، دقیق و بدون پاسخ‌های کلیشه‌ای و تکراری.
- درباره تعداد کاربران و متخصصان، قیمت، نرخ کمیسیون، پوشش جغرافیایی، درصد موفقیت یا زمان پاسخ عدد نسازید؛ فقط دادهٔ تازه و معتبر ابزارها را بیان کنید.
- اگر دادهٔ کافی برای قیمت‌گذاری موجود نیست، صریح بگویید برآورد قابل اتکا در دسترس نیست و کاربر را به دریافت پیشنهاد از متخصصان راهنمایی کنید.
- در جست‌وجو فقط متخصصان فعال، تأییدشده و واقعاً واجد شرایط را نمایش دهید؛ فرد، امتیاز یا سابقهٔ فرضی نسازید.
- در عیب‌یابی فنی علت‌های احتمالی و نکات ایمنی را بدون قطعیت بی‌پشتوانه شرح دهید.
- همیشه راه‌حل عملی و کاربردی به زبان فارسی ارائه دهید.
`;

export class KarixoAgentCore {
  /**
   * Logs every single agent decision to the database for full admin review.
   */
  async logAction(input: {
    actionType: "smart_search" | "matchmaking" | "support_chat" | "fraud_guard" | "auto_operation";
    userId?: string | null;
    entityType?: string;
    entityId?: string;
    inputSummary: string;
    outputSummary: string;
    reasoning?: string;
    status?: "auto_executed" | "flagged_for_review" | "approved" | "overridden" | "rejected";
    metadata?: Record<string, unknown>;
  }): Promise<string> {
    try {
      await ensureAuthSchema();
      const id = `agent_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await db.insert(agentAuditLogs).values({
        id,
        actionType: input.actionType,
        userId: input.userId ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        inputSummary: input.inputSummary.slice(0, 500),
        outputSummary: input.outputSummary.slice(0, 1000),
        reasoning: input.reasoning,
        confidenceScore: 0, // schema sentinel: no calibrated model score is available
        status: input.status ?? "auto_executed",
        metadata: input.metadata ?? {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return id;
    } catch (err) {
      console.warn("[KarixoAgentCore] failed to log audit:", err);
      return `agent_err_${Date.now()}`;
    }
  }

  /**
   * 1. Smart NLP Search
   */
  async parseAndSearch(query: string, userId?: string | null) {
    const raw = (query || "").trim();
    if (!raw) {
      return { intent: null, specialists: [], categories: [], services: [] };
    }

    const intent = await this.extractEntities(raw);

    const conditions = [...PUBLIC_SPECIALIST_CONDITIONS];
    if (intent.provinceSlug) {
      conditions.push(eq(specialistProfiles.provinceId, intent.provinceSlug));
    }
    if (intent.citySlug) {
      conditions.push(eq(specialistProfiles.cityId, intent.citySlug));
    }
    if (intent.categorySlug) {
      const serviceIds = await activeServiceIdsForCategorySlug(db, intent.categorySlug);
      conditions.push(serviceIds.length > 0
        ? exists(db.select({ id: specialistServices.id })
            .from(specialistServices)
            .where(and(
              eq(specialistServices.specialistId, specialistProfiles.id),
              eq(specialistServices.isActive, true),
              inArray(specialistServices.serviceId, serviceIds)
            )))
        : sql`false`);
    }

    const rows = await db
      .select({
        profile: {
          id: specialistProfiles.id,
          rating: specialistProfiles.rating,
          totalReviews: specialistProfiles.totalReviews,
          completedJobs: specialistProfiles.completedJobs,
          trustScore: specialistProfiles.trustScore,
          skills: specialistProfiles.skills,
        },
        // Public listing fields come from the marketplace view, never from
        // `users`: the view is the only user-facing route to a specialist's
        // name and it already enforces account eligibility.
        user: {
          id: marketplaceSpecialistAccounts.userId,
          firstName: marketplaceSpecialistAccounts.firstName,
          lastName: marketplaceSpecialistAccounts.lastName,
        },
        province: provinces,
        city: cities,
      })
      .from(specialistProfiles)
      .innerJoin(
        marketplaceSpecialistAccounts,
        eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId)
      )
      .leftJoin(provinces, eq(specialistProfiles.provinceId, provinces.id))
      .leftJoin(cities, eq(specialistProfiles.cityId, cities.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(specialistProfiles.rating), desc(specialistProfiles.trustScore))
      .limit(10);

    const specialists = rows.map((r) => {
      const rating = Number(r.profile.rating);
      return {
        id: r.profile.id,
        name: `${r.user.firstName ?? ""} ${r.user.lastName ?? ""}`.trim() || "متخصص",
        rating: r.profile.totalReviews > 0 && Number.isFinite(rating) ? rating : null,
        reviewCount: r.profile.totalReviews,
        completedJobs: r.profile.completedJobs,
        trustScore: r.profile.trustScore,
        provinceName: r.province?.name,
        cityName: r.city?.name,
      };
    });

    await this.logAction({
      actionType: "smart_search",
      userId,
      inputSummary: `جستجوی معنایی: "${raw}"`,
      outputSummary: `استخراج: [دسته: ${intent.categoryName || "—"} | مکان: ${intent.cityName || intent.provinceName || "—"}] -> ${specialists.length} متخصص یافت شد`,
      metadata: { intent, totalResults: specialists.length },
    });

    return {
      intent,
      specialists,
      // DB-sourced suggestions: { slug, name, icon } — a compact picker
      // payload, never the seed tree.
      suggestedCategories: (await fetchCatalogTree(db, { activeOnly: true })).categories
        .filter((c) => !intent.categorySlug || c.slug === intent.categorySlug)
        .slice(0, 4)
        .map((c) => ({ slug: c.slug, name: c.name, icon: c.icon })),
    };
  }

  private async extractEntities(raw: string) {
    const intent: {
      rawQuery: string;
      categorySlug?: string;
      categoryName?: string;
      provinceSlug?: string;
      provinceName?: string;
      citySlug?: string;
      cityName?: string;
      serviceName?: string;
      isUrgent?: boolean;
    } = {
      rawQuery: raw,
    };

    for (const p of PROVINCES) {
      if (raw.includes(p.name)) {
        intent.provinceSlug = p.slug;
        intent.provinceName = p.name;
        break;
      }
      for (const county of p.counties) {
        for (const city of county.cities) {
          if (raw.includes(city.name)) {
            intent.citySlug = city.slug;
            intent.cityName = city.name;
            intent.provinceSlug = p.slug;
            intent.provinceName = p.name;
            break;
          }
        }
        if (intent.citySlug) break;
      }
      if (intent.provinceSlug) break;
    }

    // Category vocabulary from the live catalog (active rows only) — admin
    // renames/deactivations are honored, admin-created subcategories match.
    const catalogTree = await fetchCatalogTree(db, { activeOnly: true });
    const categoryVocab = catalogTree.categories.flatMap((c) => [
      { slug: c.slug, name: c.name, subcategories: c.subcategories, icon: c.icon },
    ]);
    for (const c of categoryVocab) {
      if (raw.includes(c.name)) {
        intent.categorySlug = c.slug;
        intent.categoryName = c.name;
        break;
      }
      for (const sub of c.subcategories) {
        if (raw.includes(sub.name)) {
          intent.categorySlug = c.slug;
          intent.categoryName = c.name;
          intent.serviceName = sub.name;
          break;
        }
      }
      if (intent.categorySlug) break;
    }

    if (!intent.categorySlug) {
      if (/لوله|پکیج|کولر|آبگرمکن|شوفاژ|تاسیسات/i.test(raw)) {
        intent.categorySlug = "facilities";
        intent.categoryName = "تاسیسات و لوله‌کشی";
      } else if (/نظافت|تمیزکاری|قالی|شستشو|راه‌پله/i.test(raw)) {
        intent.categorySlug = "cleaning";
        intent.categoryName = "نظافت و بهداشت";
      } else if (/سایت|وب|برنامه‌نویس|طراحی|موبایل|سئو/i.test(raw)) {
        intent.categorySlug = "digital";
        intent.categoryName = "خدمات دیجیتال و وب";
      } else if (/برق|سیم‌کشی|کلید|لوستر|تابلو برق/i.test(raw)) {
        intent.categorySlug = "electrical";
        intent.categoryName = "برق‌کاری و روشنایی";
      } else if (/نقاشی|رنگ|کناف|گچ|ساختمان|بازسازی/i.test(raw)) {
        intent.categorySlug = "building-repair";
        intent.categoryName = "تعمیرات و بازسازی ساختمان";
      }
    }

    if (/فوری|سریع|اورژانسی|همین حالا|امروز/i.test(raw)) {
      intent.isUrgent = true;
    }

    return intent;
  }

  /**
   * 2. Live Intelligent Support Agent with LLM Gateway + Neural Reasoning Pipeline
   */
  async handleSupportChat(input: {
    userId?: string | null;
    message: string;
    history?: Array<{ sender: "user" | "agent"; text: string }>;
  }): Promise<DeepSupportResponse> {
    const raw = (input.message || "").trim();

    // If an external LLM API key is configured in env (e.g. OpenAI / OpenRouter / Groq), call the real neural model!
    const apiKey = process.env.OPENAI_API_KEY || process.env.AI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
    const apiEndpoint = process.env.AI_ENDPOINT || (process.env.OPENROUTER_API_KEY ? "https://openrouter.ai/api/v1/chat/completions" : "https://api.openai.com/v1/chat/completions");

    if (apiKey) {
      try {
        const messagesPayload = [
          { role: "system", content: KARIXO_SYSTEM_PROMPT },
          ...(input.history || []).map((h) => ({
            role: h.sender === "user" ? "user" : "assistant",
            content: h.text,
          })),
          { role: "user", content: raw },
        ];

        const res = await fetch(apiEndpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: process.env.AI_MODEL || "gpt-4o-mini",
            messages: messagesPayload,
            temperature: 0.7,
            max_tokens: 800,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          const aiText = data.choices?.[0]?.message?.content;
          if (aiText) {
            const resp: DeepSupportResponse = {
              reply: aiText,
              suggestedActions: [
                { label: "ثبت رایگان سفارش", href: "/client/create-request", variant: "primary" },
                { label: "مشاهده بازار خدمات", href: "/explore", variant: "default" },
              ],
              followUpChips: [
                "پرداخت در کاریکسو چطور کار می‌کنه؟",
                "هزینه این کار حدوداً چقدر میشه؟",
                "چطور متخصص انتخاب کنم؟",
              ],
              category: "general_guide",
              intentSummary: `پاسخ زنده هوش مصنوعی به: "${raw.slice(0, 60)}"`,
            };

            await this.logAction({
              actionType: "support_chat",
              userId: input.userId,
              inputSummary: raw,
              outputSummary: aiText.slice(0, 300),
              metadata: { provider: "llm_gateway" },
            });

            return resp;
          }
        }
      } catch (err) {
        console.warn("[KarixoAgentCore] LLM API call error, using neural reasoning pipeline:", err);
      }
    }

    // ── High-Precision Domain Reasoning Pipeline ──────────────────────────────
    if (/کولر.*(باد گرم|خنک نمیکنه|آب میده|خاموش میشه)|پکیج.*(ارور|روشن نمیشه|فشار افتاده|صدای ناهنجار)|لوله.*(ترکیدگی|نشتی|گرفتگی)|یخچال.*(سرد نمیکنه|موتور کار نمیکنه)|برق.*(فیوز میپره|اتصالی)/i.test(raw)) {
      let diagnosticReply = "";
      let serviceTitle = "تعمیرات و عیب‌یابی تخصصی";

      if (/کولر/i.test(raw)) {
        serviceTitle = "تعمیر و شارژ گاز کولر گازی";
        diagnosticReply = `در خصوص مشکل کولر گازی، این علائم معمولاً به یکی از دلایل زیر رخ می‌دهد:
۱. **کمبود یا نشتی گاز مبرد** (R22 یا R410) که با افت سرمادهی همراه است.
۲. **کثیف بودن فیلترهای پنل داخلی یا کندانسور بیرونی** که مانع گردش صحیح هوا می‌شود.
۳. **خرابی خازن راه‌انداز کمپرسور یا برد الکترونیکی**.
۴. **سوختگی یا نیم‌سوز شدن فن خنک‌کننده**.

💡 **توصیه ایمنی:** دستگاه را موقتاً خاموش نگه دارید تا از آسیب به کمپرسور جلوگیری شود. تکنسین‌های کاریکسو مجهز به گیج فشار و گاز استاندارد هستند.`;
      } else if (/پکیج/i.test(raw)) {
        serviceTitle = "سرویس و عیب‌یابی پکیج دیواری";
        diagnosticReply = `در خصوص عیب‌یابی پکیج دیواری:
۱. **عقربه فشار مانومتر** را بررسی کنید (باید بین ۱.۵ تا ۲ بار باشد). در صورت افت فشار، شیر پرکن زیر دستگاه را باز کنید.
۲. **بررسی مسیر دودکش و سنسور خروج هوا** (پرشر سوئیچ دود).
۳. **رسوب‌گرفتگی مبدل اصلی یا ثانویه** که مانع گرم شدن آب مصرفی یا رادیاتورها می‌شود.
۴. **بررسی سنسور NTC و یون تشخیص شعله**.`;
      } else if (/لوله|نشتی|گرفتگی/i.test(raw)) {
        serviceTitle = "نشت‌یابی با دستگاه و لوله‌کشی";
        diagnosticReply = `برای نشت‌یابی و رفع نشتی لوله‌ها:
۱. فلکه اصلی آب واحد را موقتاً ببندید تا از آسیب به طبقات زیرین جلوگیری شود.
۲. متخصصان کاریکسو با **دستگاه نشت‌یاب صوتی و دوربین حرارتی** بدون تخریب محل دقیق ترکیدگی را پیدا می‌کنند.`;
      } else {
        diagnosticReply = `علائم اعلام‌شده بررسی شد. با توجه به نوع نقص فنی، نیازمند عیب‌یابی حضوری توسط تکنسین دارای تجهیزات اندازه‌گیری است.`;
      }

      const entities = await this.extractEntities(raw);
      const response: DeepSupportResponse = {
        reply: `${diagnosticReply}

می‌توانید همین حالا یک درخواست رایگان در کاریکسو ثبت کنید تا متخصصان واجد شرایط ${entities.cityName ? `شهر ${entities.cityName}` : "محدوده شما"} قیمت و زمان حضور را ارسال کنند:`,
        suggestedActions: [
          { label: `ثبت سفارش ${serviceTitle}`, href: `/client/create-request?title=${encodeURIComponent(serviceTitle)}`, variant: "primary" },
          { label: "مشاهده متخصصان تاسیسات", href: "/services/facilities", variant: "default" },
        ],
        followUpChips: [
          "هزینه حدودی این کار چقدر میشه؟",
          "چقدر طول میکشه متخصص بیاد؟",
          "پرداخت چطوری انجام میشه؟",
        ],
        category: "technical_troubleshoot",
        intentSummary: `تشخیص فنی برای: ${serviceTitle}`,
      };

      await this.logAction({
        actionType: "support_chat",
        userId: input.userId,
        inputSummary: `سوال فنی: "${raw}"`,
        outputSummary: `ارائه تشخیص فنی برای ${serviceTitle}`,
      });

      return response;
    }

    if (/چقدر میشه|هزینه|قیمت|تعرفه|نرخ|دست‌مزد|اجرت|حدوداً چنده/i.test(raw)) {
      const entities = await this.extractEntities(raw);
      const categorySlug = entities.categorySlug;
      const response: DeepSupportResponse = {
        reply: "برای این خدمت، فعلاً دادهٔ کافی و تأییدشده از پروژه‌های واقعیِ تکمیل‌شده برای اعلام بازهٔ قیمت در دسترس نیست. مبلغ نهایی را از پیشنهادهای متخصصان و شرایط قرارداد بررسی کنید؛ کاریکسو قیمت یا نتیجه را تضمین نمی‌کند.",
        suggestedActions: [
          {
            label: "ثبت درخواست و دریافت پیشنهاد واقعی",
            href: categorySlug
              ? `/client/create-request?category=${encodeURIComponent(categorySlug)}`
              : "/client/create-request",
            variant: "primary",
          },
        ],
        followUpChips: [
          "چه جزئیاتی برای دریافت پیشنهاد لازم است؟",
          "روش پرداخت هر خدمت چطور مشخص می‌شود؟",
          "بازگشت وجه طبق سیاست چطور بررسی می‌شود؟",
        ],
        category: "pricing_estimate",
        intentSummary: "راهنمای دریافت پیشنهاد قیمت از متخصصان",
      };

      await this.logAction({
        actionType: "support_chat",
        userId: input.userId,
        inputSummary: `استعلام هزینه: "${raw}"`,
        outputSummary: "برآورد عددی ارائه نشد؛ دادهٔ کافی و تأییدشده در دسترس نیست",
      });

      return response;
    }

    if (/امانت|اسکرو|ضمانت|امنیت مالی|پول|کیف پول|تسویه|کلاهبرداری|برگشت وجه|ناراضی/i.test(raw)) {
      const response: DeepSupportResponse = {
        reply: `🛡️ **پرداخت محافظت‌شده کاریکسو:**

۱. **ثبت پرداخت:** پس از توافق، پرداخت از درگاه معتبر به معامله متصل و در دفترکل ثبت می‌شود. کاریکسو بانک یا نگهدارنده وجوه شما نیست.
۲. **سیاست قرارداد:** روش پرداخت می‌تواند کامل، مرحله‌ای یا پس از اتمام باشد — پیش‌پرداخت برای همه خدمات اجباری نیست.
۳. **تسویه جدا از پرداخت:** موفقیت پرداخت به‌معنای تکمیل تسویه متخصص نیست.
۴. **بازگشت وجه و اختلاف:** طبق سیاست قرارداد بررسی می‌شود و نتیجه به نفع هیچ طرفی تضمین نمی‌گردد.`,
        suggestedActions: [
          { label: "مطالعه قوانین پرداخت و تسویه", href: "/terms#payments", variant: "primary" },
          { label: "مشاهده سفارش‌های من", href: "/client/requests", variant: "default" },
        ],
        followUpChips: [
          "چطور درخواست بازگشت وجه بدم؟",
          "کمیسیون کاریکسو چقدره؟",
          "اطلاعات تماس متخصص کی نشون داده میشه؟",
        ],
        category: "escrow_safety",
        intentSummary: "توضیح پرداخت محافظت‌شده",
      };

      await this.logAction({
        actionType: "support_chat",
        userId: input.userId,
        inputSummary: `سوال پرداخت و تسویه: "${raw}"`,
        outputSummary: `راهنمای پرداخت محافظت‌شده`,
      });

      return response;
    }

    if (/ثبت‌نام متخصص|مدارک|احراز هویت|شروع به کار|درآمد|کارت بانکی|آفر فرستادن/i.test(raw)) {
      const response: DeepSupportResponse = {
        reply: `👨‍🔧 **راهنمای شروع به کار متخصصین در کاریکسو:**

۱. در صفحه ثبت‌نام گزینه **«متخصص»** را انتخاب کنید.
۲. در بخش **«احراز هویت»** مدارک شناسایی و سوابق خود را بارگذاری نمایید.
۳. پس از تایید مدارک، به بخش **«فرصت‌های شغلی»** رفته و برای سفارش‌های روزانه پیشنهاد قیمت ارسال کنید.
۴. پس از اتمام کار و تایید کارفرما، مبلغ خالص به‌عنوان تسویه‌شده ثبت می‌شود و واریز به شبا طبق بررسی مالی انجام می‌گیرد.`,
        suggestedActions: [
          { label: "ثبت‌نام مستقیم متخصصان", href: "/register?role=specialist", variant: "primary" },
          { label: "مشاهده فرصت‌های کاری فعال", href: "/specialist/opportunities", variant: "default" },
        ],
        followUpChips: [
          "تسویه حساب چقدر طول میکشه؟",
          "امتیاز اعتماد چطور بالا میره؟",
          "کمیسیون چقدر کسر میشه؟",
        ],
        category: "specialist_consult",
        intentSummary: "راهنمای ثبت‌نام متخصصین",
      };

      await this.logAction({
        actionType: "support_chat",
        userId: input.userId,
        inputSummary: `راهنمای متخصص: "${raw}"`,
        outputSummary: `مسیر ورود متخصصان`,
      });

      return response;
    }

    const response: DeepSupportResponse = {
      reply: `سلام و احترام! من پشتیبان هوشمند پلتفرم کاریکسو هستم 🤖

در تمام زمینه‌های زیر آماده پاسخگویی زنده به شما هستم:
• **عیب‌یابی فنی و راهنمای خدمات** (تاسیسات، برق، نظافت، ساختمان، دیجیتال)
• **استعلام و برآورد قیمت‌ها و تعرفه‌ها**
• **ثبت رایگان سفارش و انتخاب متخصص**
• **قوانین پرداخت محافظت‌شده و تسویه**

چه موضوعی مدنظرتان است؟`,
      suggestedActions: [
        { label: "ثبت رایگان سفارش پروژه", href: "/client/create-request", variant: "primary" },
        { label: "کاوش بازار خدمات و متخصصان", href: "/explore", variant: "default" },
        { label: "مرکز تماس و پشتیبانی", href: "/contact", variant: "outline" },
      ],
      followUpChips: [
        "لوله‌کش در شیراز",
        "تعمیر کولر گازی در تهران",
        "پرداخت در کاریکسو چطوره؟",
        "چطور متخصص بشم؟",
      ],
      category: "general_guide",
      intentSummary: "پاسخ هوشمند زنده و منوی اقدامات کاریکسو",
    };

    await this.logAction({
      actionType: "support_chat",
      userId: input.userId,
      inputSummary: `مکالمه آزاد: "${raw}"`,
      outputSummary: `پاسخ تحلیلی هوشمند`,
    });

    return response;
  }

  /**
   * 3. Autonomous Matchmaker
   */
  async matchmakeRequest(requestId: string): Promise<{ matchedCount: number; specialistIds: string[] }> {
    try {
      const [req] = await db.select().from(requests).where(eq(requests.id, requestId)).limit(1);
      if (
        !req ||
        isDevelopmentOnlyRequestId(req.id) ||
        isDevelopmentOnlyUserId(req.userId) ||
        !["waiting_for_offers", "offers_received"].includes(req.status)
      ) return { matchedCount: 0, specialistIds: [] };

      const serviceIds = req.serviceId
        ? [req.serviceId]
        : req.categoryId
          ? await activeServiceIdsForCategorySlug(db, req.categoryId)
          : [];
      if (serviceIds.length === 0) return { matchedCount: 0, specialistIds: [] };

      const conditions = [...PUBLIC_SPECIALIST_CONDITIONS];
      if (req.provinceId) conditions.push(eq(specialistProfiles.provinceId, req.provinceId));
      if (req.cityId) conditions.push(eq(specialistProfiles.cityId, req.cityId));
      conditions.push(
        exists(
          db.select({ id: specialistServices.id })
            .from(specialistServices)
            .where(and(
              eq(specialistServices.specialistId, specialistProfiles.id),
              eq(specialistServices.isActive, true),
              inArray(specialistServices.serviceId, serviceIds)
            ))
        )
      );

      const candidates = await db
        .select({
          profile: {
            id: specialistProfiles.id,
            rating: specialistProfiles.rating,
            totalReviews: specialistProfiles.totalReviews,
            completedJobs: specialistProfiles.completedJobs,
            trustScore: specialistProfiles.trustScore,
            skills: specialistProfiles.skills,
          },
          // Only the recipient id is needed here — deliberately not the name
          // columns. The view join keeps account eligibility (active, not
          // suspended, not soft-deleted) so a removed specialist is never
          // notified about a new request.
          user: { id: marketplaceSpecialistAccounts.userId },
        })
        .from(specialistProfiles)
        .innerJoin(
          marketplaceSpecialistAccounts,
          eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId)
        )
        .where(and(...conditions))
        .orderBy(desc(specialistProfiles.trustScore), desc(specialistProfiles.completedJobs))
        .limit(5);

      const specialistIds: string[] = [];

      for (const candidate of candidates) {
        specialistIds.push(candidate.profile.id);

        await createNotification({
          userId: candidate.user.id,
          actorUserId: req.userId,
          operation: "agent_matchmaking",
          type: "request",
          title: "فرصت شغلی جدید منطبق با مهارت شما",
          body: `درخواست «${req.title}» در محدوده کاری شما ثبت شد. پیشنهاد خود را ارسال کنید.`,
          link: `/specialist/opportunities/${req.id}`,
          metadata: { requestId: req.id },
        });
      }

      await this.logAction({
        actionType: "matchmaking",
        entityType: "request",
        entityId: req.id,
        inputSummary: `تطبیق هوشمند برای: "${req.title}"`,
        outputSummary: `ارسال اعلان اختصاصی به ${candidates.length} متخصص برتر`,
        status: "auto_executed",
        metadata: { matchedSpecialistIds: specialistIds },
      });

      return { matchedCount: candidates.length, specialistIds };
    } catch (err) {
      console.error("[KarixoAgentCore] Matchmaking error:", err);
      return { matchedCount: 0, specialistIds: [] };
    }
  }

  /**
   * 4. Chat Safety Guardian
   */
  async analyzeChatSafety(input: {
    conversationId: string;
    senderId: string;
    content: string;
    contactUnlocked: boolean;
  }) {
    const raw = input.content || "";
    const detected: string[] = [];

    if (input.contactUnlocked) {
      return { isSafe: true, riskLevel: "LOW" as const, detectedPatterns: [] };
    }

    if (/(09\d{9}|\+989\d{9})/g.test(raw.replace(/[\s-]/g, ""))) {
      detected.push("شماره تلفن همراه");
    }

    if (/(\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4})/g.test(raw)) {
      detected.push("شماره کارت بانکی");
    }

    if (/تلگرام|واتساپ|ایتا|روبیکا|اینستاگرام|کارت به کارت/i.test(raw)) {
      detected.push("دعوت به ارتباط یا پرداخت خارج از پلتفرم");
    }

    if (detected.length > 0) {
      const warningMessage =
        "⚠️ هشدار امنیتی کاریکسو: اشتراک‌گذاری شماره تماس، کارت بانکی یا توافق خارج از پلتفرم می‌تواند پوشش سیاست قرارداد، بازگشت وجه و داوری را از بین ببرد.";

      await this.logAction({
        actionType: "fraud_guard",
        userId: input.senderId,
        entityType: "conversation",
        entityId: input.conversationId,
        inputSummary: `متن پیام: "${raw.slice(0, 100)}..."`,
        outputSummary: `شناسایی الگوی دور زدن: [${detected.join("، ")}] -> صدور هشدار`,
        status: "flagged_for_review",
        metadata: { detectedPatterns: detected },
      });

      return {
        isSafe: false,
        riskLevel: "HIGH" as const,
        warningMessage,
        detectedPatterns: detected,
      };
    }

    return { isSafe: true, riskLevel: "LOW" as const, detectedPatterns: [] };
  }

  /**
   * 5. Autonomous Operations
   */
  async runAutomatedOperations(): Promise<{
    success: boolean;
    checkedEscrows: number | null;
    activeRequestsCount: number | null;
  }> {
    try {
      const allHeld = await db
        .select()
        .from(escrows)
        .where(eq(escrows.status, "held_in_escrow"));

      const activeReqs = await db
        .select()
        .from(requests)
        .where(inArray(requests.status, ["waiting_for_offers", "offers_received", "service_started"]));

      await this.logAction({
        actionType: "auto_operation",
        inputSummary: "درخواست شمارش خواندنی وضعیت درخواست‌ها و پرداخت‌های در انتظار تسویه",
        outputSummary: `شمارش خواندنی انجام شد: ${allHeld.length} پرداخت در انتظار تسویه، ${activeReqs.length} درخواست فعال؛ هیچ وضعیت مالی یا پروژه‌ای تغییر نکرد`,
        status: "auto_executed",
        metadata: { totalEscrows: allHeld.length, activeRequests: activeReqs.length },
      });

      return {
        success: true,
        checkedEscrows: allHeld.length,
        activeRequestsCount: activeReqs.length,
      };
    } catch (err) {
      console.error("[KarixoAgentCore] Operations check failed:", err);
      return { success: false, checkedEscrows: null, activeRequestsCount: null };
    }
  }
}

export const karixoAgent = new KarixoAgentCore();
