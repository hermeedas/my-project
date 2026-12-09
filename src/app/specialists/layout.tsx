import type { ReactNode } from "react";
import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";

const page = publicPages.specialists;
export const metadata = pageMetadata({ ...page, dynamicImage: true });

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
