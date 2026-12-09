import type { ReactNode } from "react";
import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { PageSeo } from "@/components/seo/PageSeo";

const page = publicPages.explore;
export const metadata = pageMetadata({ ...page, dynamicImage: true });

export default function Layout({ children }: { children: ReactNode }) {
  return <><PageSeo page={page} crumbs={[page]} />{children}</>;
}
