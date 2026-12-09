import { redirect } from "next/navigation";

// Legacy read-only catalog view — superseded by the DB-backed admin catalog
// at /admin/catalog. Kept as a redirect so old bookmarks and the SEO panel's
// "بازگشت به خدمات" link never dead-end.
export default function LegacyAdminServicesRedirect() {
  redirect("/admin/catalog");
}
