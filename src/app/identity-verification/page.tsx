import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { SESSION_COOKIE, validateSessionAccount } from "@/app/api/_lib/session-manager";
import { identityTargetAttested,pilotEnvironment, pilotUser } from "@/services/identity/pilot-config";
import { IdentityPilotForm } from "./pilot-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "احراز هویت آزمایشی",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function IdentityPilotPage() {
  if (!pilotEnvironment(process.env) || !(await identityTargetAttested(process.env))) notFound();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = token ? await validateSessionAccount(token) : null;
  if (!user || !pilotUser(process.env, user.id, user.role)) notFound();
  return <main dir="rtl" className="mx-auto w-full max-w-2xl space-y-6 px-4 py-10">
    <header className="space-y-3">
      <p className="text-sm font-medium">آزمایش در محیط جداگانه</p>
      <h1 className="text-2xl font-bold sm:text-3xl">احراز هویت کاریکسو</h1>
      <p className="text-sm leading-7">این صفحه فقط برای داده‌های آزمونِ مجاز است. نتیجهٔ آن اثری بر رزرو، مدارک تخصصی یا تسویه ندارد.</p>
    </header>
    <IdentityPilotForm />
  </main>;
}
