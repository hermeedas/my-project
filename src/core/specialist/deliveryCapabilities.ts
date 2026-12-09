// ─── KARIXO SERVICE DELIVERY CAPABILITIES ──────────────────────────────────
// Per-service execution model for a specialist. This is NOT a payment engine:
// preferred milestone work is a preference only. Contract payment mode still
// comes from platform PaymentPolicy (resolvePaymentPolicy).
//
// Empty `deliveryModes` means "not yet configured" — existing specialists stay
// eligible for the marketplace. Saving a config requires at least one mode.

import { DEFAULT_PAYMENT_POLICY, type PaymentMode } from "@/core/finance/paymentPolicy";

export const DELIVERY_MODES = ["online", "in_person", "on_site"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export interface ServiceAreaInput {
  cityIds: string[];
  radiusKm: number | null;
  allowsOutsideArea: boolean;
}

export interface DeliveryCapabilityInput {
  deliveryModes: string[];
  requiresVisit: boolean;
  requiresScheduling: boolean;
  acceptsUrgent: boolean;
  serviceArea: ServiceAreaInput;
  durationMinutes: number | null;
  customerPrerequisites: string;
  acceptsMilestoneWork: boolean;
  isActive: boolean;
  /**
   * The specialist's own price for THIS service, in Toman.
   *
   * `null` means "no override" and the booking engine falls back to the
   * catalog's `services.min_price` — exactly the precedence that already exists
   * in `api/bookings`: `serviceConfig?.priceOverride ? … : service?.minPrice`.
   * That column was being READ by the booking engine but no code path could ever
   * WRITE it, so every specialist was priced off the catalog floor.
   *
   * Scope note: `service_booking_configs` is unique per (specialist, service) and
   * the booking engine looks the row up by BOTH ids, so a price written here can
   * only ever affect the writing specialist's own offer. This is deliberately NOT
   * `specialist_services.price`, which no code reads.
   */
  priceOverride: number | null;
}

export interface DeliveryCapabilityView extends DeliveryCapabilityInput {
  isHybrid: boolean;
  locationRequired: boolean;
  platformPaymentMode: PaymentMode;
}

export type CapabilityErrorCode =
  | "DELIVERY_MODE_REQUIRED"
  | "DELIVERY_MODE_INVALID"
  | "VISIT_REQUIRES_PRESENCE"
  | "SERVICE_AREA_REQUIRED"
  | "RADIUS_INVALID"
  | "DURATION_INVALID"
  | "PAYMENT_POLICY_SERVER_CONTROLLED"
  | "PREREQUISITES_TOO_LONG"
  | "PRICE_OVERRIDE_INVALID";

export class CapabilityError extends Error {
  constructor(
    public readonly code: CapabilityErrorCode,
    message: string
  ) {
    super(message);
    this.name = "CapabilityError";
  }
}

const MAX_CITIES = 40;
const MAX_PREREQUISITES = 500;
const MAX_RADIUS_KM = 500;
const MAX_DURATION = 24 * 60 * 14; // two weeks in minutes
// `price_override` is decimal(15,2), so 10^13 - 1 is the column's own ceiling.
// The bound comes from the schema, not from an invented business rule; a price
// above it would be truncated by PostgreSQL and silently change what a customer
// is charged.
const MAX_PRICE_OVERRIDE = 1e13 - 1;
/** Prices are Toman (integer units); sub-1-Toman precision is meaningless. */
const MIN_PRICE_OVERRIDE = 1;

/** Bounds for the per-service price override; shared by the API and the UI. */
export const PRICE_OVERRIDE_BOUNDS = {
  min: MIN_PRICE_OVERRIDE,
  max: MAX_PRICE_OVERRIDE,
} as const;

/**
 * Strict numeric coercion for request-body values.
 *
 * `Number()` is NOT used directly anywhere in this module any more, because it
 * silently coerces types that are never legitimate here: `Number(true) === 1` and
 * `Number([5]) === 5`. On a price that is a 1-Toman charge; on a duration it is a
 * 1-minute job. Both are the specialist's own numbers being rewritten by a
 * malformed request, so they are rejected instead.
 *
 * @returns `null` when the field was omitted / empty (meaning "no value"), the
 *          parsed finite number otherwise.
 * @throws `CapabilityError(code)` for booleans, arrays, objects and any string
 *         that is not purely numeric — including values outside [min, max].
 */
function coerceNumeric(
  raw: unknown,
  code: CapabilityErrorCode,
  messageFa: string,
  bounds?: { min: number; max: number }
): number | null {
  if (raw === undefined || raw === null || raw === "") return null;

  let n: number;
  if (typeof raw === "number") {
    n = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    // A purely-numeric string only: "12abc" and "1,200" are rejected rather than
    // partially parsed, so what is stored is what was typed.
    if (trimmed === "" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      throw new CapabilityError(code, messageFa);
    }
    n = Number(trimmed);
  } else {
    // boolean, array, object, function, symbol — never a number.
    throw new CapabilityError(code, messageFa);
  }

  if (!Number.isFinite(n)) throw new CapabilityError(code, messageFa);
  if (bounds && (n < bounds.min || n > bounds.max)) throw new CapabilityError(code, messageFa);
  return n;
}

export function isDeliveryMode(value: string): value is DeliveryMode {
  return (DELIVERY_MODES as readonly string[]).includes(value);
}

export function uniqueModes(modes: string[]): DeliveryMode[] {
  const seen = new Set<DeliveryMode>();
  for (const raw of modes) {
    const mode = String(raw).trim();
    if (isDeliveryMode(mode)) seen.add(mode);
  }
  return [...seen];
}

export function isHybrid(modes: DeliveryMode[]): boolean {
  const hasOnline = modes.includes("online");
  const hasPresence = modes.includes("in_person") || modes.includes("on_site");
  return hasOnline && hasPresence;
}

export function locationRequired(modes: DeliveryMode[]): boolean {
  return modes.includes("on_site") || modes.includes("in_person");
}

export function hasServiceArea(
  area: ServiceAreaInput,
  specialistFallback?: { cityId?: string | null; maxTravelDistance?: number | null }
): boolean {
  if (area.cityIds.length > 0) return true;
  if (area.radiusKm != null && area.radiusKm > 0) return true;
  if (specialistFallback?.cityId) return true;
  if (specialistFallback?.maxTravelDistance && specialistFallback.maxTravelDistance > 0) {
    return true;
  }
  return false;
}

/** Rejects client attempts to dictate the contract payment mode. */
export function assertNoClientPaymentAuthority(body: Record<string, unknown>): void {
  if (
    body.paymentMode !== undefined ||
    body.payment_mode !== undefined ||
    body.contactUnlockRule !== undefined ||
    body.feePolicyId !== undefined
  ) {
    throw new CapabilityError(
      "PAYMENT_POLICY_SERVER_CONTROLLED",
      "شیوه پرداخت و آزادسازی تماس توسط سیاست پلتفرم تعیین می‌شود"
    );
  }
}

export function parseDeliveryInput(
  body: Record<string, unknown>,
  specialistFallback?: { cityId?: string | null; maxTravelDistance?: number | null }
): DeliveryCapabilityInput {
  assertNoClientPaymentAuthority(body);

  const rawModes = Array.isArray(body.deliveryModes) ? body.deliveryModes.map(String) : [];
  for (const mode of rawModes) {
    if (!isDeliveryMode(mode)) {
      throw new CapabilityError("DELIVERY_MODE_INVALID", "روش ارائه خدمت نامعتبر است");
    }
  }
  const deliveryModes = uniqueModes(rawModes);
  if (deliveryModes.length === 0) {
    throw new CapabilityError("DELIVERY_MODE_REQUIRED", "حداقل یک روش ارائه خدمت را انتخاب کنید");
  }

  const requiresVisit = Boolean(body.requiresVisit);
  const requiresScheduling = Boolean(body.requiresScheduling);
  const acceptsUrgent = Boolean(body.acceptsUrgent);
  const acceptsMilestoneWork = Boolean(body.acceptsMilestoneWork);
  const isActive = body.isActive === undefined ? true : Boolean(body.isActive);

  if (requiresVisit && !deliveryModes.includes("on_site") && !deliveryModes.includes("in_person")) {
    throw new CapabilityError(
      "VISIT_REQUIRES_PRESENCE",
      "بازدید حضوری فقط برای خدمات حضوری یا در محل مشتری قابل تنظیم است"
    );
  }

  const rawArea = (body.serviceArea ?? {}) as Record<string, unknown>;
  const cityIds = Array.isArray(rawArea.cityIds)
    ? [...new Set(rawArea.cityIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, MAX_CITIES)
    : [];
  const rawRadius = coerceNumeric(
    rawArea.radiusKm,
    "RADIUS_INVALID",
    "شعاع خدمت باید بین ۰ تا ۵۰۰ کیلومتر باشد",
    { min: 0, max: MAX_RADIUS_KM }
  );
  const radiusKm: number | null = rawRadius === null ? null : Math.round(rawRadius);
  const serviceArea: ServiceAreaInput = {
    cityIds,
    radiusKm,
    allowsOutsideArea: Boolean(rawArea.allowsOutsideArea),
  };

  if (locationRequired(deliveryModes) && !hasServiceArea(serviceArea, specialistFallback)) {
    throw new CapabilityError(
      "SERVICE_AREA_REQUIRED",
      "برای خدمت حضوری، محدوده یا شهر محل ارائه را مشخص کنید"
    );
  }

  const rawDuration = coerceNumeric(
    body.durationMinutes,
    "DURATION_INVALID",
    "مدت تقریبی خدمت نامعتبر است",
    { min: 0, max: MAX_DURATION }
  );
  // 0 keeps its historical meaning of "not set" rather than "a zero-minute job".
  const durationMinutes: number | null =
    rawDuration === null || rawDuration === 0 ? null : Math.round(rawDuration);

  const customerPrerequisites = String(body.customerPrerequisites ?? "").trim();
  if (customerPrerequisites.length > MAX_PREREQUISITES) {
    throw new CapabilityError("PREREQUISITES_TOO_LONG", "پیش‌نیاز مشتری بیش از حد مجاز است");
  }

  // Empty / null / "" means "no override" — the catalog floor applies, which is
  // the pre-existing behaviour for every config row written before this field
  // existed. A supplied value must be a positive finite number inside the
  // column's precision; anything else is rejected rather than clamped, because a
  // silently clamped price is a price the specialist never agreed to.
  const rawPrice = coerceNumeric(
    body.priceOverride,
    "PRICE_OVERRIDE_INVALID",
    "قیمت خدمت باید عددی مثبت و در محدوده مجاز باشد",
    { min: MIN_PRICE_OVERRIDE, max: MAX_PRICE_OVERRIDE }
  );
  const priceOverride: number | null = rawPrice === null ? null : Math.round(rawPrice);

  return {
    deliveryModes,
    requiresVisit,
    requiresScheduling,
    acceptsUrgent,
    serviceArea,
    durationMinutes,
    customerPrerequisites,
    acceptsMilestoneWork,
    isActive,
    priceOverride,
  };
}

export function toCapabilityView(input: DeliveryCapabilityInput): DeliveryCapabilityView {
  const modes = uniqueModes(input.deliveryModes);
  return {
    ...input,
    deliveryModes: modes,
    isHybrid: isHybrid(modes),
    locationRequired: locationRequired(modes),
    platformPaymentMode: DEFAULT_PAYMENT_POLICY.paymentMode,
  };
}

export function publicCapabilitySummary(
  configs: Array<{
    deliveryModes: string[] | null;
    requiresVisit: boolean | null;
    acceptsUrgent: boolean | null;
    isActive: boolean | null;
  }>
): {
  modes: DeliveryMode[];
  isHybrid: boolean;
  requiresVisit: boolean;
  acceptsUrgent: boolean;
  configured: boolean;
} {
  const modes = uniqueModes(
    configs.filter((c) => c.isActive !== false).flatMap((c) => c.deliveryModes ?? [])
  );
  return {
    modes,
    isHybrid: isHybrid(modes),
    requiresVisit: configs.some((c) => c.isActive !== false && c.requiresVisit),
    acceptsUrgent: configs.some((c) => c.isActive !== false && c.acceptsUrgent),
    configured: modes.length > 0,
  };
}

export const DELIVERY_MODE_LABELS: Record<DeliveryMode, string> = {
  online: "آنلاین",
  in_person: "حضوری (محل متخصص)",
  on_site: "در محل مشتری",
};
