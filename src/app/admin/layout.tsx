import { getCurrentAdmin } from "@/lib/admin-auth";
import { AdminNav } from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await getCurrentAdmin();

  // /admin/login renders inside this layout without sidebar.
  // Legacy single-arena admin portal is scoped strictly to SUPER_ADMIN / STAFF until Phase 7 portals land.
  if (!admin || (admin.role !== "SUPER_ADMIN" && admin.role !== "STAFF")) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f8f7] lg:flex-row">
      <AdminNav admin={{ name: admin.name, email: admin.email, role: admin.role }} />
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
