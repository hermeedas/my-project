"use client";

import { Heart } from "lucide-react";
import { showToast } from "@/components/ui/Toast";
import { useFavoritesQuery, useFavoriteMutation } from "@/core/hooks/queries/favorites";

interface FavoriteButtonProps {
  specialistId: string;
  variant?: "icon" | "full";
  className?: string;
}

export function FavoriteButton({ specialistId, variant = "icon", className = "" }: FavoriteButtonProps) {
  // P6: favorites are TanStack server state. `saved` is derived from the
  // shared ["favorites"] cache; the toggle mutation flips that cache
  // optimistically and rolls it back on failure (UI-only optimistic — a
  // favorite is not money). The favorites page and every card stay in sync
  // automatically.
  const favoritesQuery = useFavoritesQuery();
  const favoriteMutation = useFavoriteMutation();

  const ready = !favoritesQuery.isPending;
  const saved = favoritesQuery.data?.includes(specialistId) ?? false;
  const loading = favoriteMutation.isPending;

  const toggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (loading) return;

    const next = !saved;
    favoriteMutation.mutate(
      { specialistId, save: next },
      {
        onSuccess: (data) => {
          showToast("success", data.message || (next ? "به علاقه‌مندی‌ها اضافه شد" : "از علاقه‌مندی‌ها حذف شد"));
        },
        onError: (err) => {
          showToast("error", err instanceof Error ? err.message : "خطا در ذخیره‌سازی");
        },
      }
    );
  };

  if (variant === "full") {
    return (
      <button
        onClick={toggle}
        disabled={loading || !ready}
        aria-pressed={saved}
        className={`w-full flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm
          font-medium transition-all disabled:opacity-50 ${
            saved
              ? "border-danger/40 bg-danger/10 text-danger"
              : "border-border text-text-secondary hover:border-border-light hover:text-text"
          } ${className}`}
      >
        <Heart size={16} className={saved ? "fill-danger" : ""} />
        {saved ? "ذخیره شده" : "افزودن به علاقه‌مندی‌ها"}
      </button>
    );
  }

  return (
    <button
      onClick={toggle}
      disabled={loading || !ready}
      aria-label={saved ? "حذف از علاقه‌مندی‌ها" : "افزودن به علاقه‌مندی‌ها"}
      aria-pressed={saved}
      className={`p-2 rounded-xl transition-all disabled:opacity-50 ${
        saved ? "text-danger bg-danger/10" : "text-text-muted hover:text-danger hover:bg-surface"
      } ${className}`}
    >
      <Heart size={18} className={saved ? "fill-danger" : ""} />
    </button>
  );
}
