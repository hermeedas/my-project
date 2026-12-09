import ServicesDirectory, { type ServicesDirectoryCategory } from "./ServicesDirectory";
import { PageSeo } from "@/components/seo/PageSeo";
import { publicPages } from "@/services/seo/publicPages";
import { db } from "@/db";
import { fetchCatalogTree } from "@/db/catalog";

// ISR — the directory renders the live DB catalog; regenerate every 5 min.
// Without a reachable DB (build-time prerender) the page renders an empty
// directory rather than failing the build.
export const revalidate = 300;

export default async function ServicesPage() {
  const page = publicPages.services;
  let categories: ServicesDirectoryCategory[] = [];
  let totalSpecialtiesCount = 0;
  try {
    const tree = await fetchCatalogTree(db, { activeOnly: true });
    totalSpecialtiesCount = tree.categories.reduce(
      (sum, cat) => sum + cat.subcategories.reduce((s, sub) => s + sub.specialties.length, 0),
      0
    );
    categories = tree.categories.map((cat) => ({
      slug: cat.slug,
      name: cat.name,
      icon: cat.icon,
      keywords: cat.keywords,
      subcategories: cat.subcategories.map((sub) => ({
        slug: sub.slug,
        name: sub.name,
        keywords: sub.keywords,
        specialties: sub.specialties.map((sp) => ({
          slug: sp.slug,
          name: sp.name,
          keywords: sp.keywords,
        })),
      })),
    }));
  } catch {
    // Build-time without a reachable DB — ISR will fill this in at runtime.
  }
  return (
    <>
      <PageSeo page={page} crumbs={[page]} />
      <ServicesDirectory categories={categories} totalSpecialtiesCount={totalSpecialtiesCount} />
    </>
  );
}
