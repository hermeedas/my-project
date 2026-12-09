// ─── KARIXO BANK & SHETAB PROVIDER INTERFACE ────────────────────────────────
// Real Shetab Card & IBAN Verification Engine with 30 Iranian Bank BIN Prefixes,
// Luhn algorithm, ISO-13616 standard validation, and FinTech provider seams.

import { irIbanValid, luhnValid } from "@/core/utils/bankCard";

export interface BankAccountInput {
  cardNumber: string;
  iban: string;
  bankName: string;
  holderName: string;
}

export interface BankVerificationResult {
  verified: boolean;
  unavailable?: true;
  message: string;
  bankName?: string;
  cardPrefix?: string;
  accountNumber?: string;
}

export interface BankProvider {
  readonly name: string;
  verifyAccount(input: BankAccountInput): Promise<BankVerificationResult>;
}

/** Comprehensive BIN table for all Iranian commercial & state banks. */
export const IRANIAN_BANK_BINS: Record<string, string> = {
  "603799": "بانک ملی ایران",
  "589210": "بانک سپه",
  "627648": "بانک توسعه صادرات",
  "627961": "بانک صنعت و معدن",
  "603770": "بانک کشاورزی",
  "628023": "بانک مسکن",
  "627760": "پست بانک ایران",
  "502908": "بانک توسعه تعاون",
  "627412": "بانک اقتصاد نوین",
  "622106": "بانک پارسیان",
  "502229": "بانک پاسارگاد",
  "627488": "بانک کارآفرین",
  "621986": "بانک سامان",
  "639346": "بانک سینا",
  "639607": "بانک سرمایه",
  "636214": "بانک آینده",
  "502806": "بانک شهر",
  "502938": "بانک دی",
  "603769": "بانک صادرات ایران",
  "610433": "بانک ملت",
  "627353": "بانک تجارت",
  "589463": "بانک رفاه کارگران",
  "627381": "بانک انصار",
  "505785": "بانک ایران زمین",
  "636795": "بانک مرکزی",
  "504172": "بانک رسالت",
  "505801": "موسسه اعتباری کوثر",
  "606373": "بانک مهر ایران",
  "606256": "موسسه اعتباری ملل",
  "639599": "بانک قوامین",
};

/** Resolves the official bank name from the first 6 digits of a card number. */
export function getBankNameFromCardNumber(cardNumber: string): string | null {
  const digits = cardNumber.replace(/\D/g, "");
  if (digits.length < 6) return null;
  const bin = digits.slice(0, 6);
  return IRANIAN_BANK_BINS[bin] || null;
}

export class FailClosedBankProvider implements BankProvider {
  readonly name = "fail_closed";

  async verifyAccount(): Promise<BankVerificationResult> {
    return { verified: false, unavailable: true, message: "تایید واقعی حساب بانکی در این محیط پیکربندی نشده است" };
  }
}

export class MockBankProvider implements BankProvider {
  readonly name = "mock";

  async verifyAccount(input: BankAccountInput): Promise<BankVerificationResult> {
    const cardDigits = input.cardNumber.replace(/\D/g, "");
    if (!/^\d{16}$/.test(cardDigits)) {
      return { verified: false, message: "شماره کارت بانکی باید دقیقاً ۱۶ رقم باشد" };
    }

    if (!luhnValid(cardDigits)) {
      return { verified: false, message: "شماره کارت بانکی معتبر نیست (الگوریتم لوهن)" };
    }

    const iban = input.iban.replace(/\s+/g, "").toUpperCase();
    if (!/^IR\d{24}$/.test(iban)) {
      return { verified: false, message: "شماره شبا باید ۲۴ رقم و با IR آغاز شود" };
    }

    if (!irIbanValid(iban)) {
      return { verified: false, message: "شماره شبا با الگوریتم استاندار شاپرک مطابقت ندارد" };
    }

    const holder = input.holderName.trim();
    if (holder.length < 3) {
      return { verified: false, message: "نام و نام خانوادگی دارنده حساب الزامی است" };
    }

    const detectedBank = getBankNameFromCardNumber(cardDigits);

    return {
      verified: true,
      message: "در محیط آزمایشی فقط قالب کارت و شماره شبا بررسی شد",
      bankName: detectedBank || input.bankName.trim() || "بانک معتبر عضو شتاب",
    };
  }
}
