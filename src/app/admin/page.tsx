import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { FloorBoard } from "@/components/admin/FloorBoard";

export default async function AdminHomePage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/admin/login");
  // Fail-closed: legacy single-arena FloorBoard supports SUPER_ADMIN & STAFF only
  if (admin.role !== "SUPER_ADMIN" && admin.role !== "STAFF") {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-slate-800 shadow-sm">
        <h1 className="text-lg font-semibold">Marketplace Portal Coming Soon</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your role ({admin.role}) will use the Bookyourplace multi-venue portal. The
          legacy single-arena floor board is restricted to SUPER_ADMIN and STAFF.
        </p>
      </div>
    );
  }
  return <FloorBoard role={admin.role} />;
}
