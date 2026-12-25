import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { FloorBoard } from "@/components/admin/FloorBoard";

export default async function AdminHomePage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  return <FloorBoard role={admin.role} />;
}
