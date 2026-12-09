// ─── eNAMAD (نماد اعتماد الکترونیکی) TRUST SEAL ────────────────────────────
// The seal is issued per-domain by the Iranian e-commerce authority and is the
// trust mark visitors look for before paying on an Iranian site, so it lives in
// the site footer — visible on the landing page and on every public page that
// renders <Footer/> (about, contact, faq, terms, privacy, services, specialists,
// search, explore, requests, service landing pages).
//
// Two rules shape this file:
//
//   1. The mark-up is not ours to "improve". eNamad's verifier looks for the
//      exact anchor target and the `code` attribute on the image, so the seal is
//      rendered as a plain <img> (not next/image, which would proxy and rename
//      the request) and the official attributes are kept verbatim:
//      `referrerpolicy="origin"` on both the link and the image — eNamad matches
//      the referrer against the registered domain.
//
//   2. It must not hurt the page: the image is a dynamic endpoint, so it is
//      lazy-loaded and its box is sized in CSS to keep the layout stable, and
//      `rel="noopener"` secures the new tab while still sending the origin
//      referrer eNamad expects (hence not `noreferrer`).
//
// Keep the id/code pair in one place; renewing the seal is a one-line change.

const ENAMAD_ID = "8325272";
const ENAMAD_CODE = "oCrhP8XqMCf5jcvLC68IHMTqcdQD2I4y";
const ENAMAD_SEAL_URL = `https://trustseal.enamad.ir/?id=${ENAMAD_ID}&Code=${ENAMAD_CODE}`;
const ENAMAD_LOGO_URL = `https://trustseal.enamad.ir/logo.aspx?id=${ENAMAD_ID}&Code=${ENAMAD_CODE}`;

interface EnamadSealProps {
  /** Extra classes for the wrapper (the seal itself keeps its fixed box). */
  className?: string;
  /** Set when the surrounding layout already has a caption of its own. */
  withCaption?: boolean;
  /** `md` in the footer, `sm` where vertical space is tight (payment step). */
  size?: "sm" | "md";
}

const BOX_SIZE: Record<NonNullable<EnamadSealProps["size"]>, string> = {
  sm: "h-[64px] w-[64px] p-1",
  md: "h-[86px] w-[86px] p-1.5",
};

export function EnamadSeal({ className = "", withCaption = true, size = "md" }: EnamadSealProps) {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <a
        href={ENAMAD_SEAL_URL}
        target="_blank"
        rel="noopener"
        referrerPolicy="origin"
        aria-label="نماد اعتماد الکترونیکی (اینماد) — مشاهدهٔ مجوز در سایت رسمی"
        title="نماد اعتماد الکترونیکی — مشاهدهٔ مجوز"
        className={`flex shrink-0 items-center justify-center rounded-xl border border-border bg-white transition-colors hover:border-border-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${BOX_SIZE[size]}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- eNamad's own
            mark-up: a dynamic endpoint behind an official verifier; Next's
            image optimiser would rewrite the URL and the `code` attribute. */}
        <img
          src={ENAMAD_LOGO_URL}
          alt="نماد اعتماد الکترونیکی"
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain"
          // eNamad's verifier reads these two off the <img>; lower-case keys are
          // spread (not camelCase props) so the emitted HTML is byte-identical
          // to the official snippet: referrerpolicy="origin" code="…".
          {...({ referrerpolicy: "origin", code: ENAMAD_CODE } as Record<string, string>)}
        />
      </a>

      {withCaption ? (
        <div className="min-w-0 space-y-0.5">
          <p className="text-[11px] font-bold text-text-secondary">نماد اعتماد الکترونیکی</p>
          <p className="text-[10px] leading-relaxed text-text-muted">
            مجوز رسمی کسب‌وکار آنلاین — برای مشاهده کلیک کنید
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default EnamadSeal;
