"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutGrid,
  ListChecks,
  IndianRupee,
  Settings,
  Users,
  UserCheck,
  History,
  LogOut,
  ExternalLink,
  Shield,
} from "lucide-react";

interface Props {
  admin: {
    name: string;
    email: string;
    role: "SUPER_ADMIN" | "STAFF";
  };
}

export function AdminNav({ admin }: Props) {
  const pathname = usePathname();
  const router = useRouter();

  const items = [
    { href: "/admin", label: "Floor Grid", icon: LayoutGrid, superOnly: false },
    { href: "/admin/bookings", label: "All Bookings", icon: ListChecks, superOnly: false },
    { href: "/admin/marketplace", label: "BYP Marketplace", icon: Shield, superOnly: true },
    { href: "/admin/users", label: "User Database", icon: UserCheck, superOnly: true },
    { href: "/admin/pricing", label: "Pricing Rules", icon: IndianRupee, superOnly: true },
    { href: "/admin/settings", label: "Settings", icon: Settings, superOnly: true },
    { href: "/admin/staff", label: "Staff Accounts", icon: Users, superOnly: true },
    { href: "/admin/audit-logs", label: "Audit Logs", icon: History, superOnly: true },
  ].filter((item) => !item.superOnly || admin.role === "SUPER_ADMIN");

  async function logout() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-white lg:min-h-screen lg:w-64 lg:border-b-0 lg:border-r">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <Link href="/admin" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-700 text-white">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">BookYourPlay Ops</p>
            <p className="text-[11px] font-medium text-emerald-700">
              {admin.role === "SUPER_ADMIN" ? "Super Admin" : "Ground Staff"}
            </p>
          </div>
        </Link>
      </div>

      <nav className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-1 lg:flex-col">
        {items.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                active
                  ? "bg-emerald-50 text-emerald-800"
                  : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-emerald-700" : "text-slate-400"}`} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-100 p-4">
        <div className="mb-3 hidden lg:block">
          <p className="truncate text-xs font-semibold text-slate-900">{admin.name}</p>
          <p className="truncate text-[11px] text-slate-500">{admin.email}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Live Site
          </Link>
          <button
            type="button"
            onClick={logout}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </div>
    </aside>
  );
}
