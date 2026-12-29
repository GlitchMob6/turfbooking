import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { FloorBoard } from "@/components/admin/FloorBoard";

export default async function AdminHomePage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.role === "STAFF") redirect("/portal/staff");
  if (admin.role === "OWNER") redirect("/portal/owner");
  if (admin.role === "MANAGER") redirect("/portal/manager");
  return <FloorBoard role={admin.role} />;
}
