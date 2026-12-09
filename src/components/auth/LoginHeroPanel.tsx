import { ShieldCheck, Star, Zap } from "lucide-react";
import { KarixoLogo } from "@/components/ui/KarixoLogo";

// Deterministic particle field (fixed values, not Math.random) so the
// server-rendered markup always matches the client — avoids hydration
// mismatches while still feeling organic and alive. Percentages are
// relative to the FULL page width (see <LoginPageBackground />), so the
// particles are distributed continuously across both columns.
const PARTICLES = [
  { top: "12%", left: "18%", size: 3, opacity: 0.32, duration: 9, delay: 0 },
  { top: "22%", left: "72%", size: 2, opacity: 0.28, duration: 11, delay: 1.2 },
  { top: "8%", left: "48%", size: 2, opacity: 0.22, duration: 8, delay: 2.4 },
  { top: "34%", left: "12%", size: 2.5, opacity: 0.3, duration: 12, delay: 0.6 },
  { top: "40%", left: "88%", size: 3, opacity: 0.26, duration: 10, delay: 3 },
  { top: "58%", left: "24%", size: 2, opacity: 0.24, duration: 13, delay: 1.8 },
  { top: "64%", left: "80%", size: 2.5, opacity: 0.3, duration: 9.5, delay: 0.9 },
  { top: "76%", left: "40%", size: 2, opacity: 0.2, duration: 11.5, delay: 2.1 },
  { top: "18%", left: "60%", size: 1.5, opacity: 0.18, duration: 14, delay: 4 },
  { top: "50%", left: "50%", size: 1.5, opacity: 0.16, duration: 15, delay: 2.7 },
  { top: "84%", left: "62%", size: 2, opacity: 0.22, duration: 10.5, delay: 1.4 },
  { top: "30%", left: "30%", size: 1.5, opacity: 0.2, duration: 12.5, delay: 3.3 },
  { top: "70%", left: "10%", size: 2, opacity: 0.25, duration: 9, delay: 0.3 },
  { top: "6%", left: "82%", size: 2, opacity: 0.2, duration: 13.5, delay: 2 },
  { top: "90%", left: "20%", size: 1.5, opacity: 0.18, duration: 11, delay: 3.6 },
  { top: "46%", left: "6%", size: 2, opacity: 0.22, duration: 10, delay: 1.6 },
];

const BADGES = [
  { icon: <ShieldCheck size={14} />, label: "پرداخت امن" },
  { icon: <Star size={14} />, label: "متخصصان تأییدشده" },
  { icon: <Zap size={14} />, label: "پاسخگویی سریع" },
];

/**
 * Full-bleed, single continuous background for the entire login screen.
 *
 * Rendered ONCE as a viewport-fixed layer sitting behind BOTH columns, so
 * the dark-navy-to-corporate-blue gradient, tech grid, particles and glow
 * flow seamlessly edge-to-edge with no seam between the form and hero
 * columns. The two columns only separate CONTENT via layout — never color
 * or background.
 */
export function LoginPageBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 hidden overflow-hidden lg:block"
      style={{
        background:
          // Soft, off-center lighting — kept gentle so it reads as ambient glow, not spotlights.
          "radial-gradient(circle at 76% 32%, rgba(96,165,250,0.30) 0%, transparent 46%)," +
          "radial-gradient(circle at 88% 82%, rgba(14,165,233,0.20) 0%, transparent 42%)," +
          "radial-gradient(circle at 14% 78%, rgba(37,99,235,0.10) 0%, transparent 40%)," +
          // Single continuous base gradient spanning the FULL page width —
          // soft dark navy at the left edge (form side, never pure black)
          // smoothly resolving into organizational blue at the right edge
          // (hero side). No hard stops.
          "linear-gradient(90deg, #080d1c 0%, #0a1226 22%, #0d1f42 46%, #143d92 76%, #1d4ed8 100%)",
      }}
    >
      {/* Mesh / technology grid — extremely faint, slow drifting, spans full width */}
      <div
        className="animate-hero-mesh absolute -inset-16 opacity-[0.06]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px)," +
            "linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage: "radial-gradient(ellipse 70% 60% at 68% 45%, black 0%, transparent 78%)",
          WebkitMaskImage: "radial-gradient(ellipse 70% 60% at 68% 45%, black 0%, transparent 78%)",
        }}
      />

      {/* Smart connecting lines — a faint node graph spanning the full page */}
      <svg
        className="animate-hero-lines absolute inset-0 h-full w-full"
        viewBox="0 0 1400 800"
        preserveAspectRatio="none"
        fill="none"
      >
        <g stroke="#93c5fd" strokeWidth="1">
          <line x1="120" y1="150" x2="340" y2="110" />
          <line x1="340" y1="110" x2="600" y2="240" />
          <line x1="600" y1="240" x2="880" y2="170" />
          <line x1="880" y1="170" x2="1120" y2="140" />
          <line x1="220" y1="430" x2="460" y2="470" />
          <line x1="460" y1="470" x2="740" y2="420" />
          <line x1="740" y1="420" x2="980" y2="490" />
          <line x1="980" y1="490" x2="1180" y2="430" />
          <line x1="340" y1="110" x2="220" y2="430" />
          <line x1="600" y1="240" x2="460" y2="470" />
          <line x1="740" y1="420" x2="680" y2="660" />
          <line x1="980" y1="490" x2="940" y2="670" />
          <line x1="380" y1="670" x2="680" y2="660" />
        </g>
        <g fill="#bfdbfe">
          <circle cx="120" cy="150" r="2.5" />
          <circle cx="340" cy="110" r="2.5" />
          <circle cx="600" cy="240" r="2.5" />
          <circle cx="880" cy="170" r="2.5" />
          <circle cx="1120" cy="140" r="2.5" />
          <circle cx="220" cy="430" r="2.5" />
          <circle cx="460" cy="470" r="2.5" />
          <circle cx="740" cy="420" r="2.5" />
          <circle cx="980" cy="490" r="2.5" />
          <circle cx="1180" cy="430" r="2.5" />
          <circle cx="380" cy="670" r="2.5" />
          <circle cx="680" cy="660" r="2.5" />
          <circle cx="940" cy="670" r="2.5" />
        </g>
      </svg>

      {/* Floating light particles — distributed across the full width */}
      <div className="absolute inset-0">
        {PARTICLES.map((p, i) => (
          <span
            key={i}
            className="animate-hero-particle absolute rounded-full bg-white"
            style={{
              top: p.top,
              left: p.left,
              width: p.size,
              height: p.size,
              opacity: p.opacity,
              // @ts-expect-error -- custom property consumed by keyframes
              "--particle-opacity": p.opacity,
              animationDuration: `${p.duration}s`,
              animationDelay: `${p.delay}s`,
              boxShadow: "0 0 6px 1px rgba(191, 219, 254, 0.6)",
            }}
          />
        ))}
      </div>

      {/* Soft wave glow near the bottom edge, spanning full width */}
      <svg
        className="animate-hero-wave absolute inset-x-0 bottom-0 h-64 w-full"
        viewBox="0 0 1400 300"
        preserveAspectRatio="none"
      >
        <path
          d="M0,190 C250,120 480,240 700,190 C920,140 1150,220 1400,170 L1400,300 L0,300 Z"
          fill="url(#karixoWaveGradient)"
        />
        <defs>
          <linearGradient id="karixoWaveGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>

      {/* Vignette to keep edges calm and focus centered on the hero content */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 70% 45%, transparent 40%, rgba(4,7,16,0.5) 100%)",
        }}
      />
    </div>
  );
}

interface LoginHeroPanelProps {
  /** Main heading under the logo. Defaults to the login-screen copy. */
  title?: string;
  /** Supporting line under the title. */
  subtitle?: string;
  /** Optional smaller third line. Pass null to hide it. */
  tagline?: string | null;
}

/**
 * The right-side (desktop-only) brand hero CONTENT for the auth screens.
 * Purely presentational: conveys trust, technology, and a living brand
 * without competing with the form column for attention.
 *
 * Shared by /login and /register so both screens are visually identical;
 * only the copy differs via props.
 *
 * This column intentionally has NO background of its own — the unified
 * <LoginPageBackground /> (rendered once, behind both columns) is what
 * paints the entire screen. Only content is separated by the two-column
 * layout, never color.
 */
export function LoginHeroPanel({
  title = "کاریکسو",
  subtitle = "پلتفرم هوشمند خدمات تخصصی",
  tagline = "ارتباط امن، پرداخت مطمئن، اجرای حرفه‌ای خدمات",
}: LoginHeroPanelProps = {}) {
  return (
    <div className="relative z-10 hidden w-1/2 items-center justify-center p-12 lg:flex">
      <div className="relative flex flex-col items-center text-center">
        <div className="animate-hero-float">
          <div className="animate-hero-logo">
            <KarixoLogo size={150} withWordmark={false} className="h-56 w-56 justify-center sm:h-64 sm:w-64 [&_svg]:h-full [&_svg]:w-full" />
          </div>
        </div>

        <h1 className="mt-8 text-4xl font-black text-white">{title}</h1>
        <p className="mt-3 text-lg text-white/85">{subtitle}</p>
        {tagline && <p className="mt-2 text-sm text-white/55">{tagline}</p>}

        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          {BADGES.map((badge) => (
            <span
              key={badge.label}
              className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs text-white/80 backdrop-blur-sm"
            >
              {badge.icon}
              {badge.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
