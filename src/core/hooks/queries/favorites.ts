// ─── KARIXO FAVORITE QUERIES (P6) ──────────────────────────────────────────
// TanStack hooks for the favorites domain (FavoriteButton + favorites page).
// The toggle mutation is optimistic UI-only (a favorite is not money): the
// id list in the cache is flipped instantly and restored from the snapshot on
// failure. Pure helpers are unit-tested.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn, apiMutate } from "./apiQuery";

export function useFavoritesQuery() {
  return useQuery({
    queryKey: queryKeys.favorites.all,
    queryFn: () => apiQueryFn<{ specialistIds: string[] }>("/api/favorites"),
    select: (d) => d.specialistIds,
  });
}

export interface SpecialistListItem {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  bio: string;
  rating: number;
  totalReviews: number;
  completedJobs: number;
  skills: string[];
  provinceName: string;
  isVerified: boolean;
}

/** Full specialist directory — used by the favorites page to resolve ids → cards. */
export function useAllSpecialistsQuery() {
  return useQuery({
    queryKey: queryKeys.specialists.all,
    queryFn: () =>
      apiQueryFn<{ items?: SpecialistListItem[] }>("/api/specialists").then((d) => d.items ?? []),
  });
}

// ── Pure optimistic helpers (unit-tested) ──────────────────────────────────

export function toggleFavoriteId(ids: string[], specialistId: string, save: boolean): string[] {
  const set = new Set(ids);
  if (save) set.add(specialistId);
  else set.delete(specialistId);
  return [...set];
}

export interface FavoriteMutationInput {
  specialistId: string;
  save: boolean;
}

export function useFavoriteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ specialistId, save }: FavoriteMutationInput) =>
      save
        ? apiMutate("/api/favorites", { method: "POST", body: { specialistId } })
        : apiMutate(`/api/favorites?specialistId=${encodeURIComponent(specialistId)}`, {
            method: "DELETE",
          }),
    onMutate: async ({ specialistId, save }: FavoriteMutationInput) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.favorites.all });
      const key = queryKeys.favorites.all;
      const previous =
        queryClient.getQueryData<{ specialistIds: string[] }>(key) ?? { specialistIds: [] };
      queryClient.setQueryData(key, {
        specialistIds: toggleFavoriteId(previous.specialistIds, specialistId, save),
      });
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context) queryClient.setQueryData(queryKeys.favorites.all, context.previous);
    },
  });
}
