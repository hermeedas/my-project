// ─── KARIXO OFFER QUERIES (P6) ─────────────────────────────────────────────
// TanStack hooks for the specialist offers page. Cancel is NOT optimistic
// (the plan's optimistic list is favorites/offers read-state; cancelling a
// pending offer is a state change, so we invalidate and let server truth
// render — simpler and unambiguous).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn, apiMutate } from "./apiQuery";

export interface Offer {
  id: string;
  requestId: string;
  price: number;
  estimatedDays: number | null;
  description: string | null;
  attachments: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
  requestTitle: string | null;
  requestStatus: string | null;
  categoryName: string | null;
  clientName: string | null;
}

export function useOffersQuery() {
  return useQuery({
    queryKey: queryKeys.offers.all,
    queryFn: () => apiQueryFn<{ offers?: Offer[] }>("/api/offers").then((d) => d.offers ?? []),
  });
}

export function useCancelOfferMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offerId: string) =>
      apiMutate(`/api/offers/${encodeURIComponent(offerId)}/cancel`, { method: "POST" }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.offers.all });
    },
  });
}
