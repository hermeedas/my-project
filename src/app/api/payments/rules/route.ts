import { NextResponse } from "next/server";
import { PLATFORM_CURRENCY } from "@/core/finance/money";
import {
  PLATFORM_CUSTOMER_FEE_PERCENTAGE,
  PLATFORM_DEFAULT_COMMISSION_PERCENTAGE,
  PLATFORM_MAX_TRANSACTION_AMOUNT,
  PLATFORM_MIN_TRANSACTION_AMOUNT,
  PLATFORM_PRE_PAYMENT_PERCENTAGE,
  PLATFORM_SETTLEMENT_DELAY_HOURS,
} from "@/core/finance/platformRates";

export async function GET() {
  return NextResponse.json({
    success: true,
    data: {
      currency: PLATFORM_CURRENCY,
      commissionPercentage: PLATFORM_DEFAULT_COMMISSION_PERCENTAGE,
      customerFeePercentage: PLATFORM_CUSTOMER_FEE_PERCENTAGE,
      prePaymentPercentage: PLATFORM_PRE_PAYMENT_PERCENTAGE,
      minimumTransactionAmount: PLATFORM_MIN_TRANSACTION_AMOUNT,
      maximumTransactionAmount: PLATFORM_MAX_TRANSACTION_AMOUNT,
      settlementDelayHours: PLATFORM_SETTLEMENT_DELAY_HOURS,
      paymentMode: "full",
    },
  });
}
