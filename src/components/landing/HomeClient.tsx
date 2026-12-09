import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { SmoothScrollProvider } from "@/components/landing/SmoothScrollProvider";
import { InteractiveCursor } from "@/components/landing/InteractiveCursor";
import { Hero } from "@/components/landing/Hero";
import { LandoMarquee } from "@/components/landing/LandoMarquee";
import { InteractiveBentoShowcase, type FeaturedLandingCategory } from "@/components/landing/InteractiveBentoShowcase";
import { InstantPriceEstimator } from "@/components/landing/InstantPriceEstimator";
import { ProcessTimeline } from "@/components/landing/ProcessTimeline";
import { EscrowInteractivePipeline } from "@/components/landing/EscrowInteractivePipeline";
import { TrustStatsBento } from "@/components/landing/TrustStatsBento";
import { LandoFooterCTA } from "@/components/landing/LandoFooterCTA";


export default function HomeClient({ featuredCategories }: { featuredCategories: FeaturedLandingCategory[] }) {
  return (
    <SmoothScrollProvider>
      {/* NOTE: no `overflow-x-hidden` here — an overflow value other than
          `visible` on an ancestor turns it into the sticky header's scroll
          container, which silently disables `position: sticky` on the Navbar.
          Horizontal clipping is already handled globally by `body { overflow-x:
          hidden }` in globals.css, so nothing is lost. */}
      <div className="relative flex min-h-screen w-full min-w-0 max-w-full flex-col bg-[#050507] text-white selection:bg-blue-600/30 selection:text-white [&>*]:min-w-0">
        {/* Hardware-accelerated Magnetic Cursor */}
        <InteractiveCursor />

        {/* Top Navigation */}
        <Navbar />

        {/* 1. Premium aurora hero — pure CSS/HTML, no scroll-pinned 3D canvas */}
        <Hero />

        {/* 2. Infinite Ticker Marquee */}
        <LandoMarquee />

        {/* 3. Bento Grid Showcase & Live Search */}
        <InteractiveBentoShowcase categories={featuredCategories} />

        {/* 4. Honest pricing guidance — no unsupported market averages */}
        <InstantPriceEstimator />

        {/* 4.5 Interactive payment 4-stage pipeline */}
        <EscrowInteractivePipeline />

        {/* 5. Process Timeline (4 Steps) */}
        <ProcessTimeline />

        {/* 6. Product trust rules (no invented counters) */}
        <TrustStatsBento />

        {/* 7. Massive Backdrop CTA */}
        <LandoFooterCTA />

        {/* Footer */}
        <Footer />
      </div>
    </SmoothScrollProvider>
  );
}
