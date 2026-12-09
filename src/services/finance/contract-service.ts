// ─── KARIXO SERVICE CONTRACT ───────────────────────────────────────────────
// Created when a specialist is selected. Financial fields are a SNAPSHOT:
// later fee-policy edits never rewrite this row.

import { and, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import { serviceContracts, paymentPlans, requests, categories, feePolicies, paymentPolicies } from "@/db/schema";
import {
  PLATFORM_CURRENCY,
  toDecimalString,
  toMinor,
  toMinorAllowZero,
  fromMinor,
} from "@/core/finance/money";
import { DEFAULT_FEE_POLICY, quoteFees, resolveFeePolicy, type FeeQuote, type FeePolicy } from "@/core/finance/feeEngine";
import {
  DEFAULT_PAYMENT_POLICY,
  type PaymentPolicy,
  resolvePaymentPolicy,
} from "@/core/finance/paymentPolicy";

type Conn = typeof db;

async function resolveStoredFeePolicy(
  categoryId: string | null | undefined,
  serviceId: string | null | undefined,
  amountMinor: bigint
): Promise<FeePolicy> {
  const now = new Date();
  const applicability = [
    eq(feePolicies.isActive, true),
    lte(feePolicies.effectiveFrom, now),
    or(isNull(feePolicies.effectiveUntil), gt(feePolicies.effectiveUntil, now))!,
    categoryId ? or(eq(feePolicies.categoryId, categoryId), isNull(feePolicies.categoryId))! : isNull(feePolicies.categoryId),
    serviceId ? or(eq(feePolicies.serviceId, serviceId), isNull(feePolicies.serviceId))! : isNull(feePolicies.serviceId),
  ];

  const rows = await db.select().from(feePolicies).where(and(...applicability)).orderBy(desc(feePolicies.version)).limit(50);
  const servicePolicy = serviceId ? rows.find((row) => row.serviceId === serviceId) : undefined;
  const categoryPolicy = categoryId ? rows.find((row) => row.categoryId === categoryId && row.serviceId == null) : undefined;
  const globalPolicy = rows.find((row) => row.categoryId == null && row.serviceId == null);
  const legacyPolicy = resolveFeePolicy({ amountMinor, categoryId: categoryId ?? undefined });

  // Preserve existing facilities/digital category rules unless an administrator
  // explicitly publishes a matching category policy. Global policy versions
  // govern the remaining categories and replace the compile-time default.
  const row = servicePolicy ?? categoryPolicy ?? (legacyPolicy.id === DEFAULT_FEE_POLICY.id ? globalPolicy : undefined);
  if (!row) return legacyPolicy;

  return {
    id: row.id,
    version: row.version,
    name: row.name,
    customerFeeType: row.customerFeeType === "fixed" ? "fixed" : "percentage",
    customerFeeValue: Number(row.customerFeeValue),
    specialistFeeType: row.specialistFeeType === "fixed" ? "fixed" : "percentage",
    specialistFeeValue: Number(row.specialistFeeValue),
    minFeeMinor: toMinorAllowZero(row.minFee),
    maxFeeMinor: row.maxFee == null ? null : toMinorAllowZero(row.maxFee),
    currency: (row.currency as "TOMAN" | "IRR") || PLATFORM_CURRENCY,
    categoryId: row.categoryId ?? undefined,
    serviceId: row.serviceId ?? undefined,
    effectiveFrom: row.effectiveFrom,
    effectiveUntil: row.effectiveUntil,
  };
}

async function resolveStoredPaymentPolicy(
  categoryId?: string | null,
  serviceId?: string | null
): Promise<PaymentPolicy> {
  const filters = [
    eq(paymentPolicies.isActive, true),
    categoryId ? or(eq(paymentPolicies.categoryId, categoryId), isNull(paymentPolicies.categoryId))! : isNull(paymentPolicies.categoryId),
    serviceId ? or(eq(paymentPolicies.serviceId, serviceId), isNull(paymentPolicies.serviceId))! : isNull(paymentPolicies.serviceId),
  ];

  const rows = await db.select().from(paymentPolicies).where(and(...filters)).orderBy(desc(paymentPolicies.version)).limit(50);
  const selected = (serviceId ? rows.find((row) => row.serviceId === serviceId) : undefined)
    ?? (categoryId ? rows.find((row) => row.categoryId === categoryId && row.serviceId == null) : undefined)
    ?? rows.find((row) => row.isDefault && row.categoryId == null && row.serviceId == null)
    ?? rows.find((row) => row.categoryId == null && row.serviceId == null);
  if (!selected) return resolvePaymentPolicy({ categoryId });

  // The marketplace currently implements full, upfront payment only. Do not
  // silently snapshot milestone/post-completion policies without their money
  // collection and release workflows.
  if (selected.paymentMode !== "full") throw new Error("UNSUPPORTED_PAYMENT_MODE");

  return {
    id: selected.id,
    version: selected.version,
    name: selected.name,
    paymentMode: selected.paymentMode,
    contactUnlockRule: selected.contactUnlockRule,
    milestoneEnabled: false,
    minPaymentMinor: toMinor(Number(selected.minPayment)),
    refundPolicyVersion: selected.refundPolicyVersion,
    disputeWindowHours: selected.disputeWindowHours,
    reviewWindowHours: selected.reviewWindowHours,
    settlementPolicy: selected.settlementPolicy as PaymentPolicy["settlementPolicy"],
    feePolicyId: selected.feePolicyId ?? "fee_policy_default_v1",
    categoryId: selected.categoryId ?? undefined,
    serviceId: selected.serviceId ?? undefined,
  };
}

export async function quoteForOffer(input: {
  price: number | string;
  categoryId?: string | null;
  serviceId?: string | null;
}): Promise<{ quote: FeeQuote; policy: PaymentPolicy }> {
  const amountMinor = toMinor(input.price);
  const feePolicy = await resolveStoredFeePolicy(input.categoryId, input.serviceId, amountMinor);
  const quote = quoteFees(amountMinor, feePolicy);
  const policy = await resolveStoredPaymentPolicy(input.categoryId, input.serviceId);
  if (amountMinor < policy.minPaymentMinor) throw new Error("PAYMENT_BELOW_MINIMUM");
  return { quote, policy };
}

export async function createContractFromAcceptance(
  conn: Conn,
  input: {
    requestId: string;
    offerId: string;
    customerUserId: string;
    specialistId: string;
    price: number | string;
    categoryId?: string | null;
    serviceId?: string | null;
  }
): Promise<{ contractId: string; quote: FeeQuote; policy: PaymentPolicy }> {
  const { quote, policy } = await quoteForOffer({
    price: input.price,
    categoryId: input.categoryId,
    serviceId: input.serviceId,
  });

  const [existing] = await conn
    .select()
    .from(serviceContracts)
    .where(eq(serviceContracts.requestId, input.requestId))
    .limit(1);
  if (existing) {
    return { contractId: existing.id, quote: quoteFromContractSnapshot(existing), policy };
  }

  const id = `ctr_${input.requestId}`;
  await conn
    .insert(serviceContracts)
    .values({
      id,
      requestId: input.requestId,
      offerId: input.offerId,
      customerUserId: input.customerUserId,
      specialistId: input.specialistId,
      totalAmount: toDecimalString(quote.contractAmountMinor),
      amountMinor: Number(quote.contractAmountMinor),
      currency: quote.currency,
      customerFee: toDecimalString(quote.customerFeeMinor),
      specialistFee: toDecimalString(quote.specialistFeeMinor),
      platformFee: toDecimalString(quote.platformFeeMinor),
      customerPayable: toDecimalString(quote.customerPayableMinor),
      specialistNet: toDecimalString(quote.specialistNetMinor),
      feePolicyId: quote.feePolicyId,
      feePolicyVersion: quote.feePolicyVersion,
      paymentMode: policy.paymentMode,
      contactUnlockRule: policy.contactUnlockRule,
      refundPolicyVersion: policy.refundPolicyVersion,
      disputePolicyVersion: 1,
      paymentTerms: {
        currency: quote.currency,
        rateLabel: quote.rateLabel,
        appliedRule: quote.appliedRule,
        paymentPolicyId: policy.id,
        paymentPolicyVersion: policy.version,
        paymentPolicyName: policy.name,
        paymentPolicyCategoryId: policy.categoryId ?? null,
        paymentPolicyServiceId: policy.serviceId ?? null,
        minPaymentMinor: policy.minPaymentMinor.toString(),
        settlementPolicy: policy.settlementPolicy,
        disputeWindowHours: policy.disputeWindowHours,
        reviewWindowHours: policy.reviewWindowHours,
      },
      status: "active",
    })
    .onConflictDoNothing();

  await conn.insert(paymentPlans).values({ contractId: id, mode: policy.paymentMode });

  return { contractId: id, quote, policy };
}

export async function getContractByRequest(requestId: string) {
  const [row] = await db
    .select()
    .from(serviceContracts)
    .where(eq(serviceContracts.requestId, requestId))
    .limit(1);
  return row ?? null;
}

export function quoteFromContractSnapshot(row: typeof serviceContracts.$inferSelect): FeeQuote {
  return {
    currency: (row.currency as "TOMAN" | "IRR") || PLATFORM_CURRENCY,
    feePolicyId: row.feePolicyId ?? "fee_policy_default_v1",
    feePolicyVersion: row.feePolicyVersion,
    contractAmountMinor: toMinor(row.totalAmount),
    customerFeeMinor: toMinorAllowZero(row.customerFee),
    specialistFeeMinor: toMinorAllowZero(row.specialistFee),
    platformFeeMinor: toMinorAllowZero(row.platformFee),
    customerPayableMinor: toMinor(row.customerPayable),
    specialistNetMinor: toMinorAllowZero(row.specialistNet),
    appliedRule: (row.paymentTerms as { appliedRule?: string } | null)?.appliedRule ?? "snapshot",
    rateLabel: (row.paymentTerms as { rateLabel?: string } | null)?.rateLabel ?? "",
  };
}

export { fromMinor };
