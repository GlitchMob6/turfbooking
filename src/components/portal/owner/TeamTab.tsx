"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Users } from "lucide-react";
import type { TeamMemberDto } from "./types";

interface TeamTabProps {
  venueId: string;
}

/**
 * Strictly read-only team & permissions view.
 * Account creation, password provisioning, and role assignments are centralized
 * under BookYourPlay Super Admin (BR-10).
 */
export function TeamTab({ venueId }: TeamTabProps) {
  const [members, setMembers] = useState<TeamMemberDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTeam = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/owner/venues/${encodeURIComponent(venueId)}/team`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not load venue team.");
      }
      setMembers((data.items || []) as TeamMemberDto[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading team.");
    } finally {
      setLoading(false);
    }
  }, [venueId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadTeam();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadTeam]);

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-base font-extrabold text-[#0F172A]">
            <Users className="h-4 w-4 text-slate-600" />
            Assigned Venue Team ({members.length})
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Read-only view. Creating accounts, resetting passwords, and assigning venue permissions are managed centrally by Super Admin.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5" /> Read-only
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="py-2 pr-3">Name</th>
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Granted Permissions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {members.map((m) => (
              <tr key={m.assignmentId} className={!m.isActive ? "opacity-60" : ""}>
                <td className="py-3 pr-3">
                  <p className="font-bold text-[#0F172A]">{m.name}</p>
                  <p className="text-[11px] text-slate-500">{m.email}</p>
                </td>
                <td className="py-3 pr-3 font-semibold text-slate-700">
                  {m.role}
                </td>
                <td className="py-3 pr-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      m.isActive
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {m.isActive ? "Active" : "Inactive"}
                  </span>
                </td>
                <td className="py-3">
                  <div className="flex flex-wrap gap-1">
                    {m.role === "OWNER" ? (
                      <span className="rounded-md bg-[#ECFCCB] px-2 py-0.5 text-[10px] font-bold text-[#3F6212]">
                        All Owner Venue Permissions
                      </span>
                    ) : m.permissions.length > 0 ? (
                      m.permissions.map((perm) => (
                        <span
                          key={perm}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700"
                        >
                          {perm}
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-400">No explicit permissions</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!loading && !error && members.length === 0 && (
              <tr>
                <td colSpan={4} className="py-8 text-center text-sm text-slate-500">
                  No team members assigned to this venue yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
