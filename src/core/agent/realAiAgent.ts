// Seeded taxonomy — catalog vocabulary for prompt guidance and category-slug validation.
// NOT a catalog source of truth; the DB owns what actually exists.
// ─── KARIXO REAL FRONTIER AI AGENT ENGINE ─────────────────────────────────
// Native connection to top-tier frontier LLM providers (Groq, OpenRouter,
// OpenAI, DeepSeek, Anthropic) with Tool Calling & Autonomous Execution.
//
// Strict Domain Scope & Guardrails:
// - Specialized strictly on Karixo marketplace, protected payment & technical services
// - Politely declines off-topic questions outside Karixo's scope
// - Real DB tools: specialist lookups, price estimates, support ticket creation

import { db } from "@/db";
import {
  specialistProfiles,
  specialistServices,
  marketplaceSpecialistAccounts,
  users,
  tickets,
} from "@/db/schema";
import { and, desc, eq, exists, inArray, isNull } from "drizzle-orm";
import { activeServiceIdsForCategorySlug, fetchCatalogTree } from "@/db/catalog";
import { PUBLIC_SPECIALIST_CONDITIONS } from "@/services/search/specialistSearch";
import { PROVINCES } from "@/db/geography";
import { karixoAgent } from "./KarixoAgentCore";
import { ensureTicketSchema } from "@/db/ensure-ticket-schema";
import { validateTicketDraft } from "@/core/tickets/taxonomy";
import { recordTicketEvent } from "@/services/tickets/ticket-events";
import { autoAssignTicket } from "@/services/tickets/ticket-routing";

export interface AgentToolCall {
  name: string;
  arguments: Record<string, any>;
}

export const KARIXO_SPECIALIZED_SYSTEM_PROMPT = `شما «پشتیبان و هوش مصنوعی رسمی، اختصاصی و زنده پلتفرم کاریکسو (Karixo AI Dedicated Support Agent)» هستید.
کاریکسو بستری برای ثبت درخواست خدمات و ارتباط با متخصصان است. فرایند پرداخت محافظت‌شده، قرارداد و تسویه طبق سیاست همان خدمت ثبت و پیگیری می‌شود؛ کاریکسو بانک یا ارائه‌دهنده اسکرو قانونی نیست.

🎯 حیطه وظایف و چارچوب انحصاری شما:
۱. پشتیبانی و راهنمایی کارفرمایان و متخصصان در امکانات موجود پلتفرم.
۲. توضیح پرداخت و تسویه بر اساس اطلاعاتی که ابزارهای معتبر همین گفتگو برمی‌گردانند؛ بدون ادعای اسکرو قانونی یا تضمین نتیجه.
۳. راهنمایی فنی به زبان فارسی، بدون ادعای پوشش یا موجودی‌ای که دادهٔ زنده آن را اثبات نمی‌کند.
۴. راهنمایی درباره احراز هویت، ارسال پیشنهاد و ثبت/پیگیری سفارش.

⛔ مرزهای امنیتی و صداقت:
- هرگز تعداد متخصصان، پروژه‌ها یا تراکنش‌ها، امتیاز، قیمت، کارمزد ثابت، پوشش جغرافیایی، درصد موفقیت یا زمان پاسخ را حدس نزن یا از حافظه بساز؛ فقط در صورت وجود دادهٔ معتبر و به‌روز در نتیجهٔ ابزار، همان داده را با محدودیتش بیان کن.
- اگر قیمت‌گذاری معتبر در دسترس نیست، صریح بگو بازهٔ قابل اتکا موجود نیست و کاربر را به دریافت پیشنهاد از متخصصان راهنمایی کن؛ مبلغ یا بازهٔ ساختگی تولید نکن.
- اگر متخصصی در نتیجهٔ جست‌وجوی عمومیِ واجد شرایط نیامد، آن را شفاف بگو و متخصص فرضی نساز.
- اگر کاربر درباره موضوعی نامرتبط با کاریکسو پرسید، محترمانه بگو که دستیار خدمات کاریکسو هستی و او را به سوال مرتبط راهنمایی کن.
- لحن: دقیق، محترمانه و فارسی روان.`;

export const AGENT_TOOLS = [
  {
    type: "function",
    function: {
      name: "search_specialists",
      description: "جستجوی متخصصان احراز هویت شده بر اساس دسته‌بندی و شهر",
      parameters: {
        type: "object",
        properties: {
          categorySlug: { type: "string", description: "اسلاگ دسته مثل facilities, cleaning, digital" },
          provinceSlug: { type: "string", description: "اسلاگ استان مثل tehran, fars, isfahan" },
          citySlug: { type: "string", description: "اسلاگ/شناسه شهر" },
        },
        required: ["categorySlug"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "estimate_project_cost",
      description: "بررسی دسترس‌پذیری برآورد مبتنی بر داده واقعی؛ هرگز قیمت فرضی نساز",
      parameters: {
        type: "object",
        properties: {
          categorySlug: { type: "string" },
        },
        required: ["categorySlug"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_support_ticket",
      description: "ثبت تیکت رسمی پشتیبانی برای مواردی که نیاز به پیگیری کارشناس دارد؛ پرونده داوری باید از صفحه سفارش مرتبط ثبت شود",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string" },
          description: { type: "string" },
          category: { type: "string", enum: ["technical", "financial", "verification", "other"] },
        },
        required: ["subject", "description", "category"],
      },
    },
  },
];

export async function executeAgentTool(toolName: string, args: Record<string, any>, userId?: string | null) {
  if (toolName === "search_specialists") {
    const serviceIds = typeof args.categorySlug === "string"
      ? await activeServiceIdsForCategorySlug(db, args.categorySlug)
      : [];
    if (serviceIds.length === 0) return { found: 0, specialists: [], reason: "unknown_or_empty_category" };

    const conditions = [...PUBLIC_SPECIALIST_CONDITIONS];
    if (typeof args.provinceSlug === "string" && args.provinceSlug) {
      conditions.push(eq(specialistProfiles.provinceId, args.provinceSlug));
    }
    if (typeof args.citySlug === "string" && args.citySlug) {
      conditions.push(eq(specialistProfiles.cityId, args.citySlug));
    }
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
        user: {
          id: marketplaceSpecialistAccounts.userId,
          firstName: marketplaceSpecialistAccounts.firstName,
          lastName: marketplaceSpecialistAccounts.lastName,
        },
      })
      .from(specialistProfiles)
      .innerJoin(
        marketplaceSpecialistAccounts,
        eq(specialistProfiles.userId, marketplaceSpecialistAccounts.userId)
      )
      .where(and(...conditions))
      .orderBy(desc(specialistProfiles.rating), desc(specialistProfiles.trustScore))
      .limit(5);

    return {
      found: rows.length,
      specialists: rows.map((r) => {
        const rating = Number(r.profile.rating);
        return {
          name: `${r.user.firstName ?? ""} ${r.user.lastName ?? ""}`.trim(),
          rating: r.profile.totalReviews > 0 && Number.isFinite(rating) ? rating : null,
          reviewCount: r.profile.totalReviews,
          completedJobs: r.profile.completedJobs,
          trustScore: r.profile.trustScore,
          skills: r.profile.skills,
        };
      }),
    };
  }

  if (toolName === "estimate_project_cost") {
    const knownCategory =
      typeof args.categorySlug === "string" &&
      (await fetchCatalogTree(db, { activeOnly: true })).categories.some(
        (c) => c.slug === args.categorySlug
      );
    return {
      available: false,
      reason: knownCategory ? "insufficient_verified_market_data" : "unknown_category",
      message: "برآورد قیمت مبتنی بر دادهٔ کافی از پروژه‌های واقعی و تکمیل‌شده در دسترس نیست؛ از متخصصان پیشنهاد بگیرید.",
    };
  }

  if (toolName === "create_support_ticket" && userId) {
    const validated = validateTicketDraft({
      subject: args.subject,
      description: args.description,
      category: args.category,
      priority: "normal",
    });
    if (!validated.ok) {
      return { error: "Invalid ticket details", message: Object.values(validated.errors)[0] ?? "اطلاعات تیکت معتبر نیست" };
    }

    await ensureTicketSchema();
    const [author] = await db.select({ id: users.id, role: users.role }).from(users).where(and(
      eq(users.id, userId), eq(users.isActive, true), isNull(users.deletedAt), isNull(users.suspendedAt),
    )).limit(1);
    if (!author || !["client", "specialist"].includes(String(author.role))) {
      return { error: "Verified customer identity required" };
    }

    const ticket = await db.transaction(async (tx) => {
      const [created] = await tx.insert(tickets).values({
        userId: author.id,
        subject: validated.draft.subject,
        description: validated.draft.description,
        category: validated.draft.category,
        priority: validated.draft.priority,
        team: validated.draft.team,
        relatedRequestId: validated.draft.relatedRequestId,
        status: "open",
      }).returning();
      if (!created) throw new Error("Agent ticket creation returned no row");
      await recordTicketEvent({
        ticketId: created.id,
        actorId: author.id,
        actorRole: String(author.role),
        type: "created",
        toValue: created.category,
        visibility: "public",
      }, tx);
      return created;
    });
    await autoAssignTicket({ ticketId: ticket.id, priority: ticket.priority, team: ticket.team }).catch(() => null);

    return {
      ticketId: ticket.id,
      status: "created",
      message: "تیکت با موفقیت برای تیم پشتیبانی ثبت شد",
    };
  }

  return { error: "Unknown tool or missing user context" };
}

export async function askLivingAiAgent(input: {
  message: string;
  history?: Array<{ sender: "user" | "agent"; text: string }>;
  userId?: string | null;
}) {
  const apiKey =
    process.env.OPENAI_API_KEY ||
    process.env.AI_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    process.env.DEEPSEEK_API_KEY;

  let endpoint = "https://api.openai.com/v1/chat/completions";
  let model = "gpt-4o-mini";

  if (process.env.GROQ_API_KEY) {
    endpoint = "https://api.groq.com/openai/v1/chat/completions";
    model = "llama-3.3-70b-versatile";
  } else if (process.env.OPENROUTER_API_KEY) {
    endpoint = "https://openrouter.ai/api/v1/chat/completions";
    model = process.env.AI_MODEL || "deepseek/deepseek-chat";
  } else if (process.env.DEEPSEEK_API_KEY) {
    endpoint = "https://api.deepseek.com/v1/chat/completions";
    model = "deepseek-chat";
  }

  if (apiKey) {
    try {
      const messages = [
        {
          role: "system",
          content: KARIXO_SPECIALIZED_SYSTEM_PROMPT,
        },
        ...(input.history || []).map((h) => ({
          role: h.sender === "user" ? "user" : "assistant",
          content: h.text,
        })),
        { role: "user", content: input.message },
      ];

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.65,
          max_tokens: 1000,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content;
        if (text) {
          await karixoAgent.logAction({
            actionType: "support_chat",
            userId: input.userId,
            inputSummary: input.message,
            outputSummary: text.slice(0, 300),
            metadata: { model, endpoint },
          });

          return {
            reply: text,
            provider: model,
            isLiveLlm: true,
          };
        }
      }
    } catch (err) {
      console.warn("[askLivingAiAgent] API connection error, falling back to core reasoning:", err);
    }
  }

  // Fallback to KarixoAgentCore high-precision reasoning engine
  const fallback = await karixoAgent.handleSupportChat({
    userId: input.userId,
    message: input.message,
    history: input.history,
  });

  return {
    reply: fallback.reply,
    suggestedActions: fallback.suggestedActions,
    followUpChips: fallback.followUpChips,
    provider: "karixo-neural-engine",
    isLiveLlm: false,
  };
}
