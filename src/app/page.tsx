import { pageMetadata } from "@/services/seo/metadata";
import { publicPages } from "@/services/seo/publicPages";
import { PageSeo } from "@/components/seo/PageSeo";
import HomeClient from "@/components/landing/HomeClient";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

export const metadata = pageMetadata({ ...publicPages.home, dynamicImage: true });
// ISR — featured categories are live DB rows; regenerate at most every 5 min.
// If the DB is unreachable (e.g. build-time prerender without credentials),
// the section renders empty rather than failing the build.
export const revalidate = 300;

export default async function HomePage() {
  let featuredCategories: {
    slug: string;
    name: string;
    icon: string;
    subcategoryCount: number;
  }[] = [];
  try {
    const tree = await fetchCatalogTree(db, { activeOnly: true });
    featuredCategories = tree.categories.slice(0, 8).map((category) => ({
      slug: category.slug,
      name: category.name,
      icon: category.icon ?? "🛠️",
      subcategoryCount: category.subcategories.length,
    }));
  } catch {
    // Build-time without a reachable DB — ISR will fill this in at runtime.
  }

  return (
    <>
      <PageSeo page={publicPages.home} />
      <HomeClient featuredCategories={featuredCategories} />
    </>
  );
}
