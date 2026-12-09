// ─── KARIXO PAYMENT QUERIES (P6) ───────────────────────────────────────────
// Read-only TanStack hooks for the payments domain (history list + payment
// quote). MONEY SAFETY: no optimistic updates here, ever. Payment creation
// and verification keep going through paymentService / the gateway page's own
// handlers unchanged — TanStack only supplies read caches and invalidation,
// so a cache bug can never display a fake paid/refunded state.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "./keys";
import { apiQueryFn } from "./apiQuery";

export interface PaymentRecord {
  id: string;
  requestId: string;
  requestTitle: string | null;
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
  status: string;
  gatewayRef: string | null;
  paidAt: string | null;
  createdAt: string;
  escrowStatus: string | null;
  refundStatus: string | null;
}

export function usePaymentsQuery() {
  return useQuery({
    queryKey: queryKeys.payments.all,
    queryFn: () => apiQueryFn<PaymentRecord[]>("/api/payments"),
  });
}

export interface PaymentQuote {
  currency: string;
  serviceAmount: number;
  customerFee: number;
  specialistFee: number;
  platformFee: number;
  totalPayable: number;
  specialistNet: number;
  refundPolicySummary: string;
  disputePolicySummary: string;
  paymentMode: string;
}

export function usePaymentQuoteQuery(requestId: string | null) {
  return useQuery({
    queryKey: queryKeys.payments.quote(requestId ?? ""),
    queryFn: () =>
      apiQueryFn<PaymentQuote>(
        `/api/payments/quote?requestId=${encodeURIComponent(requestId ?? "")}`
      ),
    enabled: !!requestId,
  });
}
