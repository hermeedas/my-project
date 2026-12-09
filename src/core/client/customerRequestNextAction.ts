// Customer-facing next step for a request status.
// Derived only from the request lifecycle — no client-side money math.

export interface CustomerRequestNextAction {
  /** True when the customer should act now (not just wait). */
  attention: boolean;
  label: string;
  href: string;
}

export function getCustomerRequestNextAction(
  status: string,
  requestId: string
): CustomerRequestNextAction | null {
  const detail = `/client/requests/${requestId}`;
  switch (status) {
    case "waiting_for_offers":
      return { attention: false, label: "منتظر پیشنهاد متخصصان", href: detail };
    case "offers_received":
      return { attention: true, label: "پیشنهادها را بررسی کنید", href: detail };
    case "specialist_selected":
      return { attention: true, label: "ادامه قرارداد و پرداخت", href: detail };
    case "waiting_payment":
      return {
        attention: true,
        label: "ادامه پرداخت طبق قرارداد",
        href: `/client/payment?request=${encodeURIComponent(requestId)}`,
      };
    case "payment_confirmed":
    case "contact_unlocked":
      return { attention: false, label: "هماهنگی طبق قرارداد", href: detail };
    case "service_started":
      return { attention: false, label: "خدمت در حال انجام است", href: detail };
    case "service_completed":
      return { attention: true, label: "پایان کار را تایید کنید", href: detail };
    case "customer_confirmed":
    case "waiting_settlement":
      return { attention: false, label: "تسویه جدا از پرداخت در حال ثبت است", href: detail };
    case "disputed":
      return { attention: true, label: "اختلاف در حال بررسی است", href: `${detail}/dispute` };
    case "settled":
    case "cancelled":
    case "created":
      return null;
    default:
      return null;
  }
}

export function isCustomerRequestOpen(status: string): boolean {
  return !["settled", "cancelled"].includes(status);
}
