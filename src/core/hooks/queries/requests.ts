// ─── KARIXO REQUEST QUERIES (P6) ───────────────────────────────────────────
// useQuery/useMutation for the requests domain. Role-scoped keys: the
// /api/requests endpoint is role-dependent, so the key carries the caller's
// role to keep client vs specialist caches separate (no cross-role pollution).

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn } from "./apiQuery";

export interface RequestListItem {
  id: string;
  title: string;
  description?: string;
  categoryName?: string | null;
  status: string;
  offerCount?: number;
  isUrgent?: boolean;
  createdAt?: string;
  budgetMin?: number;
  budgetMax?: number;
  selectedSpecialistId?: string | null;
  provinceName?: string | null;
  cityName?: string | null;
}

/** Client dashboard / specialist opportunities — GET /api/requests (role-scoped). */
export function useRequestsQuery(role: string) {
  return useQuery({
    queryKey: queryKeys.requests.all(role),
    queryFn: () =>
      apiQueryFn<{ requests?: RequestListItem[] }>("/api/requests").then((d) => d.requests ?? []),
  });
}
