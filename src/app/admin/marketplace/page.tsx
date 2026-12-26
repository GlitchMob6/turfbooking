import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { SuperAdminMarketplaceClient } from "@/components/marketplace/SuperAdminMarketplaceClient";

export const dynamic = "force-dynamic";

export default async function AdminMarketplacePage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role !== "SUPER_ADMIN") {
    redirect("/portal");
  }
  return <SuperAdminMarketplaceClient />;
}
