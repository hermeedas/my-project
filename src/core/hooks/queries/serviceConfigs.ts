// ─── PER-SERVICE BOOKING CONFIGS — query hook (Phase 4) ─────────────────────
// Reuses the EXISTING endpoint `GET /api/specialists/me/service-booking-configs`
// and the EXISTING source of truth for the workflow dimension:
// `service_booking_configs.service_category`, which Phase 1 made server-derived
// from the canonical taxonomy + risk classifier (`src/db/service-workflow.ts`).
//
// Nothing here re-derives a workflow category or re-declares the enum. The DTO
// mirrors what the route already returns, including its own Persian label
// (`workflowLabelFa`) and the derived `isHybrid` / `locationRequired` view.
//
// PRESENTATION ONLY: this is a render hint. Every write goes back through the
// same route, which is capability-gated server-side.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn } from "./apiQuery";
import type { ServiceBookingMode, ServiceWorkflowCategory } from "@/db/service-workflow";

export interface ServiceConfigDto {
  id: string;
  serviceId: string;
  serviceName: string;
  serviceSlug: string;
  categoryId: string;
  categoryName: string | null;
  /** Server-derived; a specialist may never set this directly. */
  serviceCategory: ServiceWorkflowCategory;
  /** The route's own Persian label, from `workflowLabelFa`. */
  serviceCategoryLabelFa: string;
  bookingType: "direct" | "approval_required" | "no_booking";
  /** The specialist may narrow this within the risk-derived allow-list. */
  bookingMode: ServiceBookingMode;
  deliveryModes: string[];
  requiresVisit: boolean;
  requiresScheduling: boolean;
  acceptsUrgent: boolean;
  serviceArea: {
    cityIds: string[];
    radiusKm: number | null;
    allowsOutsideArea: boolean;
  };
  durationMinutes: number | null;
  customerPrerequisites: string;
  acceptsMilestoneWork: boolean;
  isActive: boolean;
  /**
   * The specialist's own price for this service in Toman, or null when the
   * catalog floor applies. This is the column `api/bookings` reads to price a
   * booking, so it is the only per-specialist price that has any effect.
   */
  priceOverride: number | null;
  isHybrid: boolean;
  locationRequired: boolean;
}

export interface OfferedServiceDto {
  id: string;
  serviceId: string;
  serviceName: string;
  serviceSlug: string;
  categoryId: string;
  categoryName: string | null;
  isActive: boolean;
}

export interface ServiceConfigsDto {
  configs: ServiceConfigDto[];
  offered: OfferedServiceDto[];
  catalog: Array<{
    id: string;
    name: string;
    slug: string;
    categoryId: string;
    categoryName: string | null;
  }>;
  platformPayment: {
    paymentMode: string;
    contactUnlockRule: string;
    note: string;
  };
  specialistFallback: {
    cityId: string | null;
    maxTravelDistance: number | null;
  };
}

/**
 * The specialist's per-service configs. `enabled` defaults to true but callers
 * outside the specialist workspace pass false, so a client never fires a request
 * the server would answer with a 403.
 */
export function useServiceConfigsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.specialistServiceConfigs.all,
    queryFn: () => apiQueryFn<ServiceConfigsDto>("/api/specialists/me/service-booking-configs"),
    enabled,
    staleTime: 60_000,
  });
}
