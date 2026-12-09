// ─── KARIXO QUERY FN (P6) ───────────────────────────────────────────────────
// The standard queryFn for TanStack Query over the existing REST routes.
// Normalizes the app's ApiResponse envelope:
//   * success:true      → returns `data` (typed)
//   * !success / !res.ok → THROWS an Error(message) so react-query's retry /
//                          error states behave correctly (pages render
//                          ErrorState with a manual retry affordance)
//   * network failure    → throws Error("NETWORK_ERROR…") (same as apiService)
//
// Auth: the session is an HttpOnly cookie sent automatically on same-origin
// fetch; authHeaders() only adds the legacy Bearer fallback when a legacy
// token exists. This mirrors exactly what the migrated pages did before.

import { authHeaders } from "@/components/auth/session";

export interface ApiEnvelope<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export async function apiQueryFn<T>(path: string, options?: { signal?: AbortSignal; headers?: Record<string, string> }): Promise<T> {
  return (await apiQueryEnvelope<T>(path, options)).data as T;
}

export async function apiQueryEnvelope<T, Envelope = ApiEnvelope<T>>(path: string, options?: { signal?: AbortSignal; headers?: Record<string, string> }): Promise<Envelope> {
  let res: Response;
  try {
    res = await fetch(path, { signal: options?.signal, headers: { ...authHeaders(), ...options?.headers } });
  } catch {
    throw new Error("NETWORK_ERROR: خطا در ارتباط با سرور. اتصال اینترنت خود را بررسی کنید.");
  }

  const body = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;

  if (!res.ok || !body?.success) {
    const message =
      body?.message || body?.error || (res.ok ? "خطایی رخ داده است" : `خطای ${res.status}`);
    const err = new Error(message) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = body?.error;
    throw err;
  }
  return body as Envelope;
}

/** POST/PATCH/DELETE mutation body helper — returns the parsed envelope. */
export async function apiMutate<T = unknown>(
  path: string,
  options: { method?: "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown; headers?: Record<string, string> } = {}
): Promise<ApiEnvelope<T>> {
  const { method = "POST", body } = options;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", ...authHeaders(), ...options.headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("NETWORK_ERROR: خطا در ارتباط با سرور. اتصال اینترنت خود را بررسی کنید.");
  }
  const data = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!res.ok || !data?.success) {
    const message = data?.message || data?.error || `خطای ${res.status}`;
    const err = new Error(message) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = data?.error;
    throw err;
  }
  return data;
}
