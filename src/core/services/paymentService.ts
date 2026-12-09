// ─── KARIXO PAYMENT SERVICE ───────────────────────────────────────────────
// Handles payments, escrow, settlements. Abstracts away payment gateway.

import { apiService } from "./apiService";
import { loggerService } from "./loggerService";

export interface PaymentTransaction {
  id: string;
  requestId: string;
  amount: number;
  commissionAmount: number;
  settlementAmount: number;
  type: "payment" | "settlement" | "refund" | "commission";
  method: "online_gateway" | "cash" | "manual_settlement";
  status: PaymentStatus;
  gatewayRef?: string;
  paidAt?: string;
  settledAt?: string;
  createdAt: string;
}

export type PaymentStatus =
  | "created"
  | "payment_pending"
  | "paid"
  | "held_in_escrow"
  | "service_completed"
  | "release_requested"
  | "settled"
  | "refunded"
  | "disputed"
  | "cancelled";

export interface EscrowInfo {
  id: string;
  transactionId: string;
  requestId: string;
  amount: number;
  commissionRate: number;
  commissionAmount: number;
  settlementAmount: number;
  status: PaymentStatus;
}

export interface PaymentRules {
  commissionPercentage: number;
  prePaymentPercentage: number;
  minimumTransactionAmount: number;
  maximumTransactionAmount: number;
  settlementDelayHours: number;
}

class PaymentService {
  private rules: PaymentRules | null = null;

  async getRules(): Promise<PaymentRules> {
    if (this.rules) return this.rules;
    const res = await apiService.get<PaymentRules>("/payments/rules");
    if (res.success && res.data) {
      this.rules = res.data;
      return this.rules;
    }
    // Default fallback rules
    return {
      commissionPercentage: 10,
      prePaymentPercentage: 100,
      minimumTransactionAmount: 50000,
      maximumTransactionAmount: 100000000,
      settlementDelayHours: 24,
    };
  }

  async createPrePayment(requestId: string, amount?: number): Promise<{
    success: boolean;
    transaction?: PaymentTransaction;
    gatewayUrl?: string;
    message: string;
  }> {
    // The amount is NOT sent to the server — the payable amount is derived
    // server-side from the persisted accepted offer. The optional param is
    // kept only for backward-compatible call sites; it is never trusted.
    const res = await apiService.post<{
      transaction: PaymentTransaction;
      gatewayUrl: string;
    }>("/payments/create", { requestId, type: "payment" });

    if (res.success && res.data) {
      loggerService.info("Payment created", { requestId, amount, transactionId: res.data.transaction.id });
      return {
        success: true,
        transaction: res.data.transaction,
        gatewayUrl: res.data.gatewayUrl,
        message: "پرداخت ایجاد شد. در حال انتقال به درگاه پرداخت...",
      };
    }
    return { success: false, message: res.error || "خطا در ایجاد پرداخت" };
  }

  async verifyPayment(
    transactionId: string,
    gatewayRef: string
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post("/payments/verify", { transactionId, gatewayRef });
    if (res.success) {
      loggerService.info("Payment verified", { transactionId, gatewayRef });
    }
    return {
      success: res.success,
      message: res.message || (res.success ? "پرداخت با موفقیت تایید شد" : res.error || "خطا در تایید پرداخت"),
    };
  }

  async requestSettlement(requestId: string): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post("/payments/settlement/request", { requestId });
    return {
      success: res.success,
      message: res.message || (res.success ? "درخواست تسویه ثبت شد" : res.error || "خطا در ثبت درخواست تسویه"),
    };
  }

  async requestRefund(
    transactionId: string,
    reason: string
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiService.post("/payments/refund", { transactionId, reason });
    return {
      success: res.success,
      message: res.message || (res.success ? "درخواست بازگشت وجه ثبت شد" : res.error || "خطا در ثبت بازگشت وجه"),
    };
  }

  async getEscrowStatus(requestId: string): Promise<EscrowInfo | null> {
    const res = await apiService.get<EscrowInfo>(`/payments/escrow/${requestId}`);
    return res.data || null;
  }

  async getTransactions(params?: {
    status?: PaymentStatus;
    page?: number;
    limit?: number;
  }): Promise<{ transactions: PaymentTransaction[]; total: number }> {
    const query = new URLSearchParams();
    if (params?.status) query.set("status", params.status);
    if (params?.page) query.set("page", String(params.page));
    if (params?.limit) query.set("limit", String(params.limit));
    const res = await apiService.get<{ transactions: PaymentTransaction[]; total: number }>(
      `/payments/transactions?${query}`
    );
    return res.data || { transactions: [], total: 0 };
  }

  calculateCommission(amount: number, rate: number): { commission: number; settlement: number } {
    const commission = Math.round(amount * (rate / 100));
    return {
      commission,
      settlement: amount - commission,
    };
  }

  formatToman(amount: number): string {
    return new Intl.NumberFormat("fa-IR").format(amount) + " تومان";
  }

  formatRial(amount: number): string {
    return new Intl.NumberFormat("fa-IR").format(amount * 10) + " ریال";
  }

  getStatusLabel(status: PaymentStatus): string {
    const labels: Record<PaymentStatus, string> = {
      created: "ایجاد شده",
      payment_pending: "در انتظار پرداخت",
      paid: "پرداخت شده",
      held_in_escrow: "پرداخت محافظت‌شده",
      service_completed: "خدمات تکمیل شد",
      release_requested: "درخواست تسویه",
      settled: "تسویه شد",
      refunded: "بازگشت داده شد",
      disputed: "مورد اختلاف",
      cancelled: "لغو شد",
    };
    return labels[status] || status;
  }
}

export const paymentService = new PaymentService();
