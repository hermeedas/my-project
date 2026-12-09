import { redirect } from "next/navigation";

// `/admin` has no dashboard of its own — send staff to the real one.
// The guard lives in the (panel) layout, so this only ever runs for an
// authenticated staff member; guests are bounced to /admin/login by the proxy.
export default function AdminIndexPage() {
  redirect("/admin/dashboard");
}
