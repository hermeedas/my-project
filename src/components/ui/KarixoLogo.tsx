import Image from "next/image";
import Link from "next/link";

// ─── KARIXO BRAND LOGO (official asset) ──────────────────────────────────
// Single lockup for navbar / dashboards / auth / hero.
// Asset: /public/brand/logo/karixo-logo.png (3D K, transparent padding).
// Small sizes optically scale so the mark sits next to the wordmark
// instead of looking like a padded square.

export const KARIXO_LOGO_SRC = "/brand/logo/karixo-logo.png";

const sizedByClassName = (className: string) =>
  /(?:^|\s)(?:h-|w-|size-|min-h-|min-w-)/.test(className);

export function KarixoLogo({
  size = 40,
  withWordmark = true,
  showTagline,
  stacked = false,
  className = "",
  priority = false,
}: {
  size?: number;
  withWordmark?: boolean;
  showTagline?: boolean;
  /** Stack logo + wordmark vertically (default is the horizontal lockup). */
  stacked?: boolean;
  className?: string;
  priority?: boolean;
}) {
  const tagline = showTagline ?? (withWordmark && size >= 48);
  const fillParent = !withWordmark && sizedByClassName(className);
  const compact = size < 32;
  const wordClass = compact
    ? "text-sm"
    : size >= 48
      ? "text-2xl"
      : "text-[17px] sm:text-lg";
  const flex = stacked ? "flex-col items-center text-center" : "items-center";

  return (
    <span className={`inline-flex select-none ${flex} ${withWordmark ? (stacked ? "gap-3" : "gap-2") : ""} ${className}`}>
      <span
        className={
          fillParent
            ? "relative block h-full w-full shrink-0"
            : "relative inline-block shrink-0"
        }
        style={fillParent ? undefined : { width: size, height: size }}
      >
        <Image
          src={KARIXO_LOGO_SRC}
          alt={withWordmark ? "" : "KARIXO"}
          width={size}
          height={size}
          priority={priority}
          className={`h-full w-full object-contain ${
            size <= 56 ? "origin-center scale-[1.18]" : ""
          } ${
            size <= 64
              ? "drop-shadow-[0_2px_8px_rgba(37,99,235,0.35)]"
              : "drop-shadow-[0_4px_14px_rgba(0,180,255,0.45)]"
          }`}
        />
      </span>

      {withWordmark && (
        <span className={`${compact ? "hidden sm:flex" : "flex"} flex-col leading-none ${stacked ? "items-center gap-1" : ""}`}>
          <span className={`font-black tracking-tight text-text ${wordClass}`}>
            کاریکسو
          </span>
          {tagline && (
            <span className={`font-medium text-text-faint ${stacked ? "mt-1.5 text-[11px]" : "mt-1 text-[10px]"}`}>
              بازار هوشمند خدمات
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/** Home-linked lockup for dashboard / staff / chat chrome. */
export function KarixoBrandLink({
  href = "/",
  size = 36,
  className = "",
  priority = false,
  onClick,
}: {
  href?: string;
  size?: number;
  className?: string;
  priority?: boolean;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href as never}
      aria-label="کاریکسو"
      onClick={onClick}
      className={`inline-flex shrink-0 items-center ${className}`}
    >
      <KarixoLogo size={size} withWordmark priority={priority} />
    </Link>
  );
}
