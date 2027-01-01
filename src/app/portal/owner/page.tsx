import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { OwnerPortalShell } from "@/components/portal/owner/OwnerPortalShell";

export const dynamic = "force-dynamic";

export default async function OwnerPortalPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role !== "OWNER" && admin.role !== "SUPER_ADMIN") {
    redirect("/portal");
  }
  return <OwnerPortalShell actorName={admin.name} role={admin.role} />;
}
