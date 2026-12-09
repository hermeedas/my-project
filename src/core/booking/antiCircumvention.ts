// ─── MARKETPLACE ANTI CIRCUMVENTION PROTECTION — PHASE 3 ─────────────────
// Detects sensitive info sharing before contract/payment: phone, email, links, Telegram, Instagram, direct address.

export type DetectedType =
  | "phone"
  | "mobile"
  | "email"
  | "url"
  | "telegram"
  | "instagram"
  | "whatsapp"
  | "card"
  | "iban"
  | "address"
  | "none";

export interface DetectionResult {
  detected: boolean;
  type: DetectedType;
  value?: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  messageFa: string;
  shouldFlag: boolean;
  shouldWarn: boolean;
  shouldBlock: boolean; // never block harshly, only flag + warning per requirements
}

// Iranian mobile: 09xx, +98 9xx, 0xx
const MOBILE_REGEX = /(?:\+98|0)?9\d{9}/g;
const PHONE_REGEX = /0\d{2,3}[- ]?\d{7,8}/g; // landline
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|[a-zA-Z0-9-]+\.(com|ir|net|org|co|app|io)[^\s]*)/gi;
const TELEGRAM_REGEX = /(?:t\.me\/|@|telegram\.me\/)([a-zA-Z0-9_]{5,}|[a-zA-Z0-9_]+)/gi;
const INSTAGRAM_REGEX = /(?:instagram\.com\/|@)([a-zA-Z0-9_.]{3,})/gi;
const WHATSAPP_REGEX = /(?:wa\.me\/|whatsapp|واتساپ|واتس‌اپ)/gi;
const CARD_REGEX = /\b(?:\d[ -]?){15,16}\d\b/g;
const IBAN_REGEX = /\bIR[0-9]{24}\b/gi;

// Tehran address patterns: خیابان, کوچه, پلاک, etc — but we should be careful not to flag normal addresses
const ADDRESS_KEYWORDS = ["پلاک", "واحد", "طبقه"];

function hasAddressPattern(text: string): boolean {
  // Only flag if contains explicit address invitation before contract
  const lower = text.toLowerCase();
  // Very specific: "آدرس من", "بیا به آدرس", "خونه ما"
  const explicit = ["آدرس من", "آدرس دقیق", "بیا به", "خونه ما", "منزل ما"];
  return explicit.some(p => lower.includes(p) || text.includes(p));
}

export function detectCircumvention(content: string, isBeforeContract: boolean = true): DetectionResult {
  const trimmed = content.trim();

  // Skip very short or obvious non-sensitive
  if (trimmed.length < 5) {
    return { detected: false, type: "none", riskLevel: "LOW", messageFa: "", shouldFlag: false, shouldWarn: false, shouldBlock: false };
  }

  // Phone / Mobile — but avoid flagging normal numbers like "ساعت 12" or "12:00"
  // We check for 09 pattern which is more specific
  const mobileMatch = trimmed.match(MOBILE_REGEX);
  if (mobileMatch) {
    // Additional check: avoid false positive for numbers that are clearly not phone (e.g. order numbers)
    // Iranian mobile must be 11 digits starting with 09, or 12 with +98
    const validMobile = mobileMatch.filter(m => {
      const digits = m.replace(/\D/g, "");
      return (digits.length === 11 && digits.startsWith("09")) || (digits.length === 12 && digits.startsWith("989"));
    });
    if (validMobile.length > 0 && isBeforeContract) {
      return {
        detected: true,
        type: "mobile",
        value: validMobile[0],
        riskLevel: "HIGH",
        messageFa: "برای امنیت معامله، لطفاً شماره تماس را فقط بعد از قرارداد و پرداخت امن داخل KARIXO به اشتراک بگذارید.",
        shouldFlag: true,
        shouldWarn: true,
        shouldBlock: false, // per requirement: not too strict
      };
    }
  }

  // Email
  const emailMatch = trimmed.match(EMAIL_REGEX);
  if (emailMatch && isBeforeContract) {
    return {
      detected: true,
      type: "email",
      value: emailMatch[0],
      riskLevel: "HIGH",
      messageFa: "برای امنیت، لطفاً ایمیل را خارج از KARIXO به اشتراک نگذارید. پرداخت و ارتباط امن داخل پلتفرم است.",
      shouldFlag: true,
      shouldWarn: true,
      shouldBlock: false,
    };
  }

  // URL / Website
  const urlMatch = trimmed.match(URL_REGEX);
  if (urlMatch && isBeforeContract) {
    // Filter out karixo.ir itself and very generic
    const external = urlMatch.filter(u => !u.toLowerCase().includes("karixo"));
    if (external.length > 0) {
      return {
        detected: true,
        type: "url",
        value: external[0],
        riskLevel: "MEDIUM",
        messageFa: "لینک خارجی شناسایی شد — برای امنیت معامله، لطفاً ارتباط و پرداخت را داخل KARIXO انجام دهید.",
        shouldFlag: true,
        shouldWarn: true,
        shouldBlock: false,
      };
    }
  }

  if (isBeforeContract && (WHATSAPP_REGEX.test(trimmed) || trimmed.includes("واتساپ"))) {
    return {
      detected: true,
      type: "whatsapp",
      value: "whatsapp",
      riskLevel: "HIGH",
      messageFa: "شناسه واتساپ شناسایی شد — لطفاً ارتباط را داخل KARIXO نگه دارید.",
      shouldFlag: true,
      shouldWarn: true,
      shouldBlock: false,
    };
  }

  if (isBeforeContract && IBAN_REGEX.test(trimmed)) {
    return {
      detected: true,
      type: "iban",
      value: "iban",
      riskLevel: "HIGH",
      messageFa: "شماره شبا شناسایی شد — پرداخت مستقیم خارج از پلتفرم مجاز نیست.",
      shouldFlag: true,
      shouldWarn: true,
      shouldBlock: false,
    };
  }

  if (isBeforeContract) {
    const cards = trimmed.match(CARD_REGEX);
    if (cards && cards.some((c) => c.replace(/\D/g, "").length >= 16)) {
      return {
        detected: true,
        type: "card",
        value: "card",
        riskLevel: "HIGH",
        messageFa: "شماره کارت شناسایی شد — لطفاً پرداخت را فقط از درگاه KARIXO انجام دهید.",
        shouldFlag: true,
        shouldWarn: true,
        shouldBlock: false,
      };
    }
  }

  // Telegram
  if (trimmed.toLowerCase().includes("telegram") || trimmed.toLowerCase().includes("تلگرام") || trimmed.includes("t.me")) {
    const tgMatch = trimmed.match(TELEGRAM_REGEX);
    if (tgMatch && isBeforeContract) {
      return {
        detected: true,
        type: "telegram",
        value: tgMatch[0],
        riskLevel: "HIGH",
        messageFa: "شناسه تلگرام شناسایی شد — برای امنیت، لطفاً خارج از KARIXO ارتباط نگیرید.",
        shouldFlag: true,
        shouldWarn: true,
        shouldBlock: false,
      };
    }
  }

  // Instagram
  if (trimmed.toLowerCase().includes("instagram") || trimmed.toLowerCase().includes("اینستا") || trimmed.includes("instagram.com")) {
    const instaMatch = trimmed.match(INSTAGRAM_REGEX);
    if (instaMatch && isBeforeContract) {
      // Avoid flagging @ inside email already caught
      if (!trimmed.includes("@") || trimmed.toLowerCase().includes("instagram")) {
        return {
          detected: true,
          type: "instagram",
          value: instaMatch[0],
          riskLevel: "MEDIUM",
          messageFa: "شناسه اینستاگرام شناسایی شد — برای حفظ امنیت معامله داخل KARIXO بمانید.",
          shouldFlag: true,
          shouldWarn: true,
          shouldBlock: false,
        };
      }
    }
  }

  // Direct address before contract — only explicit invitations
  if (hasAddressPattern(trimmed) && isBeforeContract) {
    return {
      detected: true,
      type: "address",
      value: trimmed.slice(0, 50),
      riskLevel: "MEDIUM",
      messageFa: "برای امنیت، لطفاً آدرس دقیق را فقط بعد از قرارداد و پرداخت امن به اشتراک بگذارید.",
      shouldFlag: true,
      shouldWarn: true,
      shouldBlock: false,
    };
  }

  // No detection or not before contract
  return {
    detected: false,
    type: "none",
    riskLevel: "LOW",
    messageFa: "",
    shouldFlag: false,
    shouldWarn: false,
    shouldBlock: false,
  };
}

// Helper to check if conversation is before contract (not paid, not contact unlocked)
export function isConversationBeforeContract(requestStatus?: string, bookingStatus?: string): boolean {
  // If request is before payment_confirmed/contact_unlocked, it's before contract
  const beforeRequestStatuses = ["created", "waiting_for_offers", "offers_received", "specialist_selected", "waiting_payment"];
  const beforeBookingStatuses = ["pending", "confirmed", "payment_pending"];

  if (requestStatus && beforeRequestStatuses.includes(requestStatus)) return true;
  if (bookingStatus && beforeBookingStatuses.includes(bookingStatus)) return true;
  
  // If no status provided, assume before contract for safety
  if (!requestStatus && !bookingStatus) return true;

  return false;
}
