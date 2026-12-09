import { StaffLoginScreen } from "@/components/auth/StaffLoginScreen";

// ─── ORGANIZATIONAL LOGIN ENTRY: /super-admin/login ─────────────────────────────────────────────
// One credentials form per organizational audience. `?next=` / `?username=`
// are read HERE (server) so the form itself is server-rendered — the entry key
// still travels with every request and the server decides whether this
// audience may authenticate here, and where it lands afterwards.
export default async function SuperAdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; username?: string }>;
}) {
  const params = await searchParams;
  return (
    <StaffLoginScreen
      entryKey="super-admin"
      initialNext={params.next ?? null}
      initialUsername={params.username ?? null}
    />
  );
}
