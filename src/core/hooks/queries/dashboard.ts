// ─── KARIXO DASHBOARD QUERIES (P6) ─────────────────────────────────────────
// Read-only queries for the client + specialist dashboards: top specialists
// (public explore feed) and the specialist self-summary. No mutations here —
// dashboards just render cache-backed lists.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn } from "./apiQuery";

export interface SpecialistSummary {
  id: string;
  name: string | null;
  avatarUrl: string | null;
  isAvailable: boolean;
  verificationStatus: string;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  responseTimeMinutes: number | null;
  trustScore: number;
  newOpportunities: number;
  activeOffers: number;
  activeProjects: number;
  monthlyEarnings: number;
  availableBalance: number;
  profileCompletionScore: number;
}

export function useSpecialistSummaryQuery() {
  return useQuery({
    queryKey: queryKeys.specialistSummary.all,
    queryFn: () => apiQueryFn<SpecialistSummary>("/api/specialists/me/summary"),
  });
}

export interface SpecialistQualificationSummary {
  identity: {
    status: string;
    state: string;
    approved: boolean;
    nationalCardApproved: boolean;
    selfieApproved: boolean;
    licenseApproved: boolean;
    certificateApproved: boolean;
  };
  summary: {
    totalServices: number;
    approved: number;
    pending: number;
    reviewRequired: number;
    rejected: number;
    suspended: number;
    needsLicense: number;
    actionRequired: number;
  };
  services: Array<{
    serviceId: string;
    serviceName: string;
    qualified: boolean;
    status: string;
    statusLabelFa: string;
    nextActionFa: string;
  }>;
}

export function useSpecialistQualificationsQuery() {
  return useQuery({
    queryKey: queryKeys.specialistQualifications.all,
    queryFn: () =>
      apiQueryFn<SpecialistQualificationSummary>("/api/specialists/me/qualifications"),
  });
}

export interface TopSpecialist {
  id: string;
  name: string;
  rating: number | null;
  completedJobs: number;
  trustScore: number;
  skills: string[];
  bio: string | null;
}

export function useTopSpecialistsQuery() {
  return useQuery({
    queryKey: queryKeys.specialists.explore("rating"),
    queryFn: () =>
      apiQueryFn<{ items?: TopSpecialist[] }>("/api/explore/specialists?sort=rating").then(
        (d) => d.items ?? []
      ),
  });
}
