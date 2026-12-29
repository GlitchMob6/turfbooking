import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function PortalHubPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role === "SUPER_ADMIN") redirect("/admin/marketplace");
  if (admin.role === "OWNER") redirect("/portal/owner");
  if (admin.role === "MANAGER") redirect("/portal/manager");
  redirect("/portal/staff");
}
