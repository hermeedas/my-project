import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { runWithRlsUserIdentity } from "@/db/rls-identity";
import {
  serviceBookingConfigs,
  specialistServices,
  services,
  categories,
} from "@/db/schema";
import { requireCallerUser, getSpecialistProfileForUser } from "../../../_lib/slice";
import { requireCapability } from "../../../_lib/capability";
import { logActivity } from "../../../_lib/activity";
import {
  CapabilityError,
  parseDeliveryInput,
  toCapabilityView,
} from "@/core/specialist/deliveryCapabilities";
import { DEFAULT_PAYMENT_POLICY } from "@/core/finance/paymentPolicy";
import { resolveServiceBookingProfile } from "@/db/service-booking-db";
import { resolveRiskProfiles } from "@/db/catalog";
import { riskLabelFa } from "@/db/service-risk";
import { ensureQualificationRows } from "@/core/trust/qualification-db";
import { isIdentityApproved } from "@/core/trust/qualification";
import {
  bookingTypeForMode,
  workflowLabelFa,
  type ServiceBookingMode,
} from "@/db/service-workflow";
import { DEFAULT_DEPOSIT_PERCENTAGE } from "@/db/service-deposit";
import { safeServiceErrorCode } from "@/core/observability/error-code";

function serializeConfig(
  row: typeof serviceBookingConfigs.$inferSelect,
  service: { id: string; name: string; slug: string; categoryId: string; categoryName: string | null }
) {
  const view = toCapabilityView({
    deliveryModes: row.deliveryModes ?? [],
    requiresVisit: row.requiresVisit,
    requiresScheduling: row.requiresScheduling,
    acceptsUrgent: row.acceptsUrgent,
    serviceArea: {
      cityIds: row.serviceAreaCityIds ?? [],
      radiusKm: row.serviceRadiusKm,
      allowsOutsideArea: row.allowsOutsideArea,
    },
    durationMinutes: row.durationMinutes,
    customerPrerequisites: row.customerPrerequisites ?? "",
    acceptsMilestoneWork: row.acceptsMilestoneWork,
    isActive: row.isActive,
    // decimal() reads back as a string; the view carries a number so the UI and
    // the booking engine agree on one type. null = no override (catalog floor).
    priceOverride: row.priceOverride === null || row.priceOverride === undefined
      ? null
      : Number(row.priceOverride),
  });
  return {
    id: row.id,
    serviceId: row.serviceId,
    serviceName: service.name,
    serviceSlug: service.slug,
    categoryId: service.categoryId,
    categoryName: service.categoryName,
    bookingType: row.bookingType,
    serviceCategory: row.serviceCategory,
    serviceCategoryLabelFa: workflowLabelFa(row.serviceCategory as never),
    bookingMode: row.bookingMode,
    ...view,
  };
}

async function requireSpecialist(req: NextRequest) {
  const auth = await requireCallerUser(req);
  if (!auth.ok) return { ok: false as const, res: auth.res };
  if (auth.callerUser.user.role !== "specialist") {
    return {
      ok: false as const,
      res: NextResponse.json({ error: "FORBIDDEN", message: "مخصوص متخصصین" }, { status: 403 }),
    };
  }
  const profile = await getSpecialistProfileForUser(auth.callerUser.user.id);
  if (!profile) {
    return {
      ok: false as const,
      res: NextResponse.json({ error: "NOT_FOUND", message: "پروفایل یافت نشد" }, { status: 404 }),
    };
  }
  return {
    ok: true as const,
    profile,
    userId: auth.callerUser.user.id,
    // Exposed so the capability gate can resolve from the SESSION identity,
    // never from anything in the request body.
    callerUser: auth.callerUser,
  };
}

export async function GET(req: NextRequest) {
  const staff = await requireSpecialist(req);
  if (!staff.ok) return staff.res;
  return runWithRlsUserIdentity({ kind: "user", subject: staff.userId }, async () => {

  const rows = await db
    .select({
      config: serviceBookingConfigs,
      serviceId: services.id,
      serviceName: services.name,
      serviceSlug: services.slug,
      categoryId: services.categoryId,
      categoryName: categories.name,
    })
    .from(serviceBookingConfigs)
    .innerJoin(services, eq(serviceBookingConfigs.serviceId, services.id))
    .leftJoin(categories, eq(services.categoryId, categories.id))
    .where(eq(serviceBookingConfigs.specialistId, staff.profile.id));

  const offered = await db
    .select({
      id: specialistServices.id,
      serviceId: services.id,
      serviceName: services.name,
      serviceSlug: services.slug,
      categoryId: services.categoryId,
      categoryName: categories.name,
      isActive: specialistServices.isActive,
    })
    .from(specialistServices)
    .innerJoin(services, eq(specialistServices.serviceId, services.id))
    .leftJoin(categories, eq(services.categoryId, categories.id))
    .where(eq(specialistServices.specialistId, staff.profile.id));

  // DB-authoritative catalog for the picker: active service + active
  // subcategory + active top-level category only, with the DB-resolved risk
  // decision (override → seeded rule → fail-closed). Seed-only fields are not
  // exposed; this is the same data /api/catalog/active serves publicly, plus
  // the evidence hints the specialist needs for the requirement preview.
  const allCategoryRows = await db
    .select({ id: categories.id, slug: categories.slug, name: categories.name, icon: categories.icon, parentId: categories.parentId, isActive: categories.isActive })
    .from(categories);
  const categoryById = new Map(allCategoryRows.map((c) => [c.id, c]));
  const activeServiceRows = await db
    .select({ id: services.id, name: services.name, slug: services.slug, categoryId: services.categoryId })
    .from(services)
    .where(eq(services.isActive, true));
  const riskMap = await resolveRiskProfiles(db, activeServiceRows);
  const catalog: Array<{
    id: string;
    name: string;
    slug: string;
    categoryId: string;
    categoryName: string;
    categoryIcon: string;
    subcategoryId: string;
    subcategoryName: string;
    risk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null;
    requiresLicense: boolean;
    riskLabelFa: string | null;
    evidenceHints: string[];
  }> = [];
  for (const svc of activeServiceRows) {
    const sub = categoryById.get(svc.categoryId);
    if (!sub || !sub.isActive) continue;
    const top = sub.parentId ? categoryById.get(sub.parentId) : undefined;
    if (top && !top.isActive) continue;
    const main = top ?? sub;
    const resolved = riskMap.get(svc.id);
    catalog.push({
      id: svc.id,
      name: svc.name,
      slug: svc.slug,
      categoryId: main.id,
      categoryName: main.name,
      categoryIcon: main.icon ?? "🗂️",
      subcategoryId: sub.id,
      subcategoryName: sub.name,
      risk: resolved?.risk ?? null,
      requiresLicense: resolved?.requiresLicense ?? false,
      riskLabelFa: resolved?.risk ? riskLabelFa(resolved.risk) : null,
      evidenceHints: resolved?.profile?.evidenceHints ?? [],
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      configs: rows.map((r) =>
        serializeConfig(r.config, {
          id: r.serviceId,
          name: r.serviceName,
          slug: r.serviceSlug,
          categoryId: r.categoryId,
          categoryName: r.categoryName,
        })
      ),
      offered,
      catalog,
      platformPayment: {
        paymentMode: DEFAULT_PAYMENT_POLICY.paymentMode,
        contactUnlockRule: DEFAULT_PAYMENT_POLICY.contactUnlockRule,
        note: "شیوه پرداخت و آزادسازی تماس توسط سیاست پلتفرم تعیین می‌شود و از این صفحه قابل تغییر نیست.",
      },
      specialistFallback: {
        cityId: staff.profile.cityId,
        maxTravelDistance: staff.profile.maxTravelDistance,
      },
    },
  });
  });
}

function safeDatabaseErrorFields(error: unknown): Record<string, string | string[]> {
  const fields: Record<string, string | string[]> = {};
  const chain: string[] = [];
  let current = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
    const value = current as Record<string, unknown>;
    const name = value.name ?? (value.constructor as { name?: unknown } | undefined)?.name;
    if (typeof name === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(name)) chain.push(name);
    const message = value.message;
    if (typeof message === "string") {
      const deniedTable = message.match(/^permission denied for table "?([A-Za-z0-9_]+)"?$/i);
      const deniedColumn = message.match(/^permission denied for column "?([A-Za-z0-9_]+)"? of relation "?([A-Za-z0-9_]+)"?$/i);
      const rlsTable = message.match(/^new row violates row-level security policy for table "?([A-Za-z0-9_]+)"?$/i);
      if (deniedTable) chain.push(`PERMISSION_DENIED_TABLE_${deniedTable[1]}`);
      else if (deniedColumn) chain.push(`PERMISSION_DENIED_COLUMN_${deniedColumn[1]}_ON_${deniedColumn[2]}`);
      else if (rlsTable) chain.push(`RLS_POLICY_DENIED_${rlsTable[1]}`);
      else if (/^[A-Z][A-Z0-9_]{0,80}$/.test(message)) chain.push(message);
    }
    for (const key of ["schema", "table", "column", "constraint", "routine"]) {
      const field = value[key];
      if (typeof field === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(field)) fields[key] ??= field;
    }
    current = value.cause;
  }
  if (chain.length) fields.errorChain = chain;
  return fields;
}

export async function POST(req: NextRequest) {
  let operation = "session.resolve";
  let table = "sessions/users/specialist_profiles";
  try {
    const staff = await requireSpecialist(req);
    if (!staff.ok) return staff.res;
    operation = "capability.resolve";
    table = "capability_context";
    return await runWithRlsUserIdentity({ kind: "user", subject: staff.userId }, async () => {

  // Capability gate (§I.3.1 / §I.3.4). `services` is a BASELINE capability —
  // enabled at registration, because claiming a service is the first rung of the
  // ladder and locking it would be a dead-end. What this adds over the old
  // role-only check is that a SUSPENDED or deleted account can no longer claim
  // services (F-13: §D.5 flagged this endpoint as having no gate at all, so any
  // specialist could claim any service including CRITICAL ones). The per-service
  // risk decision stays where it belongs: the claim creates a `review_required`
  // qualification row, and `getServiceEligibility` refuses the transaction until
  // an admin approves it.
  const capGate = await requireCapability(staff.callerUser, "services");
  if (!capGate.ok) return capGate.res;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "بدنه نامعتبر است" }, { status: 400 });
  }

  // Accept a slug ("ac-repair") OR a canonical svc_ id ("svc_ac_repair") —
  // seeded or admin-created. DB-authoritative: the row must exist and be
  // active, and the whole tree (service+subcategory+category) must be active.
  const requestedServiceId = String(body.serviceId ?? "").trim();
  if (!requestedServiceId) {
    return NextResponse.json({ error: "VALIDATION_ERROR", message: "شناسه خدمت الزامی است" }, { status: 400 });
  }
  operation = "catalog.resolve_service_and_risk";
  table = "services/categories/service_risk_overrides";
  const resolvedService = await resolveServiceBookingProfile(db, requestedServiceId);
  if (!resolvedService || !resolvedService.selectable) {
    return NextResponse.json({ error: "NOT_FOUND", message: "خدمت در کاتالوگ یافت نشد" }, { status: 404 });
  }
  const serviceId = resolvedService.serviceId;

  let parsed;
  try {
    parsed = parseDeliveryInput(body, {
      cityId: staff.profile.cityId,
      maxTravelDistance: staff.profile.maxTravelDistance,
    });
  } catch (err) {
    if (err instanceof CapabilityError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 400 });
    }
    throw err;
  }

  // ── Workflow derivation (server-authoritative) ────────────────────────────
  // `service_category` and `booking_mode` were never written by ANY code path,
  // so all 901 services sat on their column defaults (appointment /
  // direct_booking) and `POST /api/bookings` fell back to reading both FROM THE
  // REQUEST BODY — a caller could try to downgrade a MEDIUM-risk service from
  // approval_required to direct_booking. Both now derive from the canonical
  // taxonomy + risk classifier; the specialist may narrow the mode within the
  // risk-derived allow-list, and a customer can never dictate either.
  const workflow = resolvedService.profile;

  // Legacy clients send `bookingType`; map it onto the same allow-list so the
  // two spellings cannot be used to smuggle in a mode the risk tier forbids.
  const legacyModeFromBookingType: ServiceBookingMode | null =
    body.bookingType === "direct"
      ? "direct_booking"
      : body.bookingType === "approval_required"
        ? "approval_required"
        : body.bookingType === "no_booking"
          ? "disabled"
          : null;
  const requestedMode =
    typeof body.bookingMode === "string" ? (body.bookingMode as ServiceBookingMode) : null;
  const candidateMode = requestedMode ?? legacyModeFromBookingType;

  let bookingMode: ServiceBookingMode = workflow.defaultBookingMode;
  let rejectedBookingMode: string | null = null;
  if (candidateMode !== null) {
    if ((workflow.allowedBookingModes as string[]).includes(candidateMode)) bookingMode = candidateMode;
    else rejectedBookingMode = String(candidateMode);
  }
  const bookingType = bookingTypeForMode(bookingMode);

  const values = {
    bookingType,
    // Derived, never client-supplied.
    serviceCategory: workflow.defaultServiceCategory,
    bookingMode,
    durationMinutes: parsed.durationMinutes,
    isActive: parsed.isActive,
    deliveryModes: parsed.deliveryModes,
    requiresVisit: parsed.requiresVisit,
    requiresScheduling: parsed.requiresScheduling,
    acceptsUrgent: parsed.acceptsUrgent,
    serviceAreaCityIds: parsed.serviceArea.cityIds,
    serviceRadiusKm: parsed.serviceArea.radiusKm,
    allowsOutsideArea: parsed.serviceArea.allowsOutsideArea,
    customerPrerequisites: parsed.customerPrerequisites || null,
    acceptsMilestoneWork: parsed.acceptsMilestoneWork,
    // The one price column the booking engine actually reads
    // (`api/bookings`: basePrice = serviceConfig?.priceOverride ?? service.minPrice).
    // Written here for the first time; validated by parseDeliveryInput, and the
    // row is unique per (specialist, service) so it can only ever price this
    // specialist's own offer.
    //
    // Drizzle models decimal() as a STRING on the way in (and out), so the
    // validated number is stringified at the persistence boundary. The view
    // hands the UI a number; the column keeps exact decimal text. Same pattern as
    // `depositAmount` above.
    priceOverride: parsed.priceOverride === null ? null : String(parsed.priceOverride),
    updatedAt: new Date(),
  };

  operation = "claim.lookup";
  table = "specialist_services";
  const [existingClaim] = await db
    .select({ id: specialistServices.id })
    .from(specialistServices)
    .where(and(
      eq(specialistServices.specialistId, staff.profile.id),
      eq(specialistServices.serviceId, serviceId)
    ))
    .limit(1);

  if (existingClaim) {
    operation = "claim.synchronize";
    await db
      .update(specialistServices)
      .set({ isActive: parsed.isActive })
      .where(and(
        eq(specialistServices.specialistId, staff.profile.id),
        eq(specialistServices.serviceId, serviceId)
      ));
  } else {
    operation = "claim.insert";
    await db.execute(sql`INSERT INTO public.specialist_services
      (specialist_id,service_id,is_active)
      VALUES (${staff.profile.id},${serviceId},${parsed.isActive})`);
  }

  // Every claimed service gets a deterministic qualification row via the
  // shared engine — never a client-supplied status.
  operation = "qualification.ensure";
  table = "services/service_risk_overrides/specialist_service_qualifications";
  await ensureQualificationRows(db, {
    specialistId: staff.profile.id,
    identityApproved: isIdentityApproved(staff.profile.verificationStatus),
    serviceIds: [serviceId],
  });

  operation = "configuration.lookup";
  table = "service_booking_configs";
  const [existing] = await db
    .select()
    .from(serviceBookingConfigs)
    .where(
      and(eq(serviceBookingConfigs.specialistId, staff.profile.id), eq(serviceBookingConfigs.serviceId, serviceId))
    )
    .limit(1);

  let saved: typeof serviceBookingConfigs.$inferSelect;
  if (existing) {
    operation = "configuration.update";
    table = "service_booking_configs";
    const [updated] = await db
      .update(serviceBookingConfigs)
      .set(values)
      .where(eq(serviceBookingConfigs.id, existing.id))
      .returning();
    saved = updated;
  } else {
    operation = "configuration.insert";
    table = "service_booking_configs";
    // Name only the columns granted to karixo_runtime. Drizzle includes
    // DEFAULT-valued id/created_at columns in INSERT; the least-privilege RLS
    // contract intentionally does not grant INSERT on those columns.
    await db.execute(sql`INSERT INTO public.service_booking_configs
      (specialist_id,service_id,booking_type,service_category,booking_mode,is_deposit_required,deposit_percentage,
       duration_minutes,price_override,is_active,delivery_modes,requires_visit,requires_scheduling,accepts_urgent,
       service_area_city_ids,service_radius_km,allows_outside_area,customer_prerequisites,accepts_milestone_work,updated_at)
      VALUES (${staff.profile.id},${serviceId},${values.bookingType},${values.serviceCategory},${values.bookingMode},
       ${workflow.supportsDeposit},${workflow.supportsDeposit ? DEFAULT_DEPOSIT_PERCENTAGE : 0},${values.durationMinutes},
       ${values.priceOverride},${values.isActive},${JSON.stringify(values.deliveryModes)}::jsonb,${values.requiresVisit},
       ${values.requiresScheduling},${values.acceptsUrgent},${JSON.stringify(values.serviceAreaCityIds)}::jsonb,
       ${values.serviceRadiusKm},${values.allowsOutsideArea},${values.customerPrerequisites},
       ${values.acceptsMilestoneWork},${values.updatedAt})`);
    const [inserted] = await db
      .select()
      .from(serviceBookingConfigs)
      .where(and(
        eq(serviceBookingConfigs.specialistId, staff.profile.id),
        eq(serviceBookingConfigs.serviceId, serviceId)
      ))
      .limit(1);
    if (!inserted) throw new Error("Inserted service configuration could not be read back");
    saved = inserted;
  }

  operation = "configuration.response_category_lookup";
  table = "categories";
  const [category] = await db.select({ name: categories.name }).from(categories).where(eq(categories.id, resolvedService.categoryId)).limit(1);

  operation = "activity.append";
  table = "user_activity_logs";
  await logActivity({
    userId: staff.userId,
    action: "service_capability_saved",
    entityType: "service_booking_config",
    entityId: saved.id,
    metadata: { serviceId, deliveryModes: parsed.deliveryModes },
  });

  return NextResponse.json({
    success: true,
    message: "نحوه ارائه این خدمت ذخیره شد",
    workflow: {
      serviceCategory: workflow.defaultServiceCategory,
      serviceCategoryLabelFa: workflowLabelFa(workflow.defaultServiceCategory),
      bookingMode,
      allowedBookingModes: workflow.allowedBookingModes,
      reasonFa: workflow.reasonFa,
      supportsMilestones: workflow.supportsMilestones,
      supportsDeposit: workflow.supportsDeposit,
      // Non-fatal: an override the risk tier forbids is ignored, not accepted,
      // and the caller is told which modes ARE available.
      rejectedBookingMode,
    },
    data: serializeConfig(saved, {
      id: resolvedService.serviceId,
      name: resolvedService.name,
      slug: resolvedService.slug,
      categoryId: resolvedService.categoryId,
      categoryName: category?.name ?? null,
    }),
  });
    });
  } catch (error) {
    console.error("[service-config] save failed", {
      operation,
      table,
      sqlstate: safeServiceErrorCode(error),
      ...safeDatabaseErrorFields(error),
    });
    return NextResponse.json(
      { error: "SERVICE_CONFIG_SAVE_FAILED", message: "ذخیره تنظیم خدمت انجام نشد؛ خطای امن سرور ثبت شد" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  return POST(req);
}
