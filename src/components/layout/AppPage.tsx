import type { ReactNode } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";

const widths = {
  "3xl": "max-w-3xl",
  "4xl": "max-w-4xl",
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
  "7xl": "max-w-7xl",
  full: "max-w-[1600px]",
} as const;

interface AppPageProps {
  children: ReactNode;
  maxWidth?: keyof typeof widths;
  footer?: boolean;
  className?: string;
}

export function AppPage({ children, maxWidth = "7xl", footer = false, className = "" }: AppPageProps) {
  return (
    <div className="flex min-h-screen flex-col bg-bg text-text">
      <Navbar />
      <main
        id="main-content"
        className={`mx-auto w-full min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 ${widths[maxWidth]} ${className}`}
      >
        {children}
      </main>
      {footer ? <Footer /> : null}
    </div>
  );
}
