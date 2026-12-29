import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { OwnerPortalClient } from "@/components/marketplace/OwnerPortalClient";

export const dynamic = "force-dynamic";

export default async function StaffPortalPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role === "SUPER_ADMIN") redirect("/admin/marketplace");
  if (admin.role === "OWNER") redirect("/portal/owner");
  if (admin.role === "MANAGER") redirect("/portal/manager");
  return <OwnerPortalClient actorName={admin.name} role={admin.role} />;
}
