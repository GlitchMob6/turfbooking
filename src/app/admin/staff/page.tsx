"use client";

import { useState, useEffect, useCallback } from "react";
import { UserPlus, Loader2, CheckCircle2, AlertCircle } from "lucide-react";

interface AssignedVenue {
  venueId: string;
  venueName: string;
}

interface StaffRow {
  id: string;
  email: string;
  name: string;
  role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
  isActive: boolean;
  hasTotp: boolean;
  assignedVenues?: AssignedVenue[];
}

interface VenueOption {
  id: string;
  name: string;
  city: string;
}

export default function AdminStaffPage() {
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [venues, setVenues] = useState<VenueOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"STAFF" | "MANAGER" | "SUPER_ADMIN">("STAFF");
  const [venueId, setVenueId] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/staff", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Forbidden");
      setStaff(data.staff || []);
      setVenues(data.venues || []);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function addStaff(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/admin/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        name,
        password,
        role,
        venueId: role !== "SUPER_ADMIN" && venueId ? venueId : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Could not create account" });
      return;
    }
    setEmail("");
    setName("");
    setPassword("");
    setVenueId("");
    setMsg({ type: "ok", text: `Created ${role} credentials for ${data.staff.email}.` });
    load();
  }

  async function toggleActive(row: StaffRow) {
    const res = await fetch(`/api/admin/staff/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !row.isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Update failed" });
      return;
    }
    load();
  }

  async function deleteStaff(row: StaffRow) {
    const ok = window.confirm(
      `Permanently delete "${row.name}" (${row.email})? Accounts with historical bookings or audit records must be disabled instead.`
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/staff/${row.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Delete failed" });
      return;
    }
    setMsg({ type: "ok", text: `Deleted account ${row.email}.` });
    load();
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">Staff &amp; Portal Credentials</h1>
        <p className="text-sm text-slate-500">
          Super Admin only. Create Staff, Manager, or Super Admin login credentials and assign venues.
          To create Venue Owner credentials &amp; register venues, use the{" "}
          <a href="/admin/marketplace" className="font-semibold text-emerald-700 underline">
            Marketplace Console
          </a>
          .
        </p>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {msg.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          {msg.text}
        </div>
      )}

      <form
        onSubmit={addStaff}
        className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-6"
      >
        <input
          required
          placeholder="Full name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          required
          type="password"
          placeholder="Strong password (10+)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as "STAFF" | "MANAGER" | "SUPER_ADMIN")}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="STAFF">Ground Staff</option>
          <option value="MANAGER">Venue Manager</option>
          <option value="SUPER_ADMIN">Super Admin</option>
        </select>
        <select
          disabled={role === "SUPER_ADMIN"}
          value={venueId}
          onChange={(e) => setVenueId(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 disabled:text-slate-400"
        >
          <option value="">Assign venue (optional)</option>
          {venues.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} {v.city ? `(${v.city})` : ""}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          <UserPlus className="h-4 w-4" /> Create
        </button>
      </form>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-700" />
          </div>
        ) : (
          <div className="mobile-scroll-x">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-bold">Name</th>
                  <th className="px-4 py-3 font-bold">Email</th>
                  <th className="px-4 py-3 font-bold">Role</th>
                  <th className="px-4 py-3 font-bold">Assigned Venues</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 text-right font-bold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{s.name}</td>
                    <td className="px-4 py-3 text-slate-600">{s.email}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {s.role}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {s.assignedVenues && s.assignedVenues.length > 0
                        ? s.assignedVenues.map((v) => v.venueName).join(", ")
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          s.isActive
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {s.isActive ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleActive(s)}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {s.isActive ? "Disable" : "Re-enable"}
                        </button>
                        {s.role !== "OWNER" && (
                          <button
                            type="button"
                            onClick={() => void deleteStaff(s)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
