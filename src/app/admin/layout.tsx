import { getCurrentAdmin } from "@/lib/admin-auth";
import { AdminNav } from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await getCurrentAdmin();

  // /admin/login renders inside this layout without sidebar
  if (!admin) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#f6f8f7] lg:flex-row">
      <AdminNav admin={admin} />
      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
