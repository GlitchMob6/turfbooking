import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { OwnerPortalClient } from "@/components/marketplace/OwnerPortalClient";

export const dynamic = "force-dynamic";

export default async function ManagerPortalPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role !== "MANAGER" && admin.role !== "OWNER" && admin.role !== "SUPER_ADMIN") {
    redirect("/portal");
  }
  return <OwnerPortalClient actorName={admin.name} role={admin.role} />;
}
