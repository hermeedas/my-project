import { notFound } from "next/navigation";
import { AppPage } from "@/components/layout/AppPage";
import { hasPublicSpecialistProfile } from "@/services/search/specialistSearch";
import SpecialistProfileLoader from "@/components/specialist/SpecialistProfileLoader";

// This product page is not an SEO landing page. Server-render a generic
// shell after an eligibility check; retrieve public profile fields only in
// the product UI, from the noindex API that rechecks eligibility.
export const dynamic = "force-dynamic";

export default async function SpecialistProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await hasPublicSpecialistProfile(id))) notFound();
  return <AppPage maxWidth="5xl" footer><SpecialistProfileLoader key={id} id={id} /></AppPage>;
}
