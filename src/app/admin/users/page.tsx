"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Eye,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";

interface UserStats {
  totalUsers: number;
  activeUsers: number;
  blockedUsers: number;
  deletedUsers: number;
  verifiedPhoneCount: number;
  googleUsersCount: number;
  totalBookings: number;
  totalCollectedPaise: number;
}

interface AdminUserRow {
  id: string;
  username: string | null;
  email: string | null;
  phoneE164: string | null;
  avatarUrl: string | null;
  authProvider: "PHONE_OTP" | "GOOGLE" | "BOTH";
  hasPhone: boolean;
  isBlocked: boolean;
  isDeleted: boolean;
  status: "ACTIVE" | "BLOCKED" | "DELETED";
  noShowCount: number;
  warningCount: number;
  freeBookingRestrictedUntil: string | null;
  deletedAt: string | null;
  createdAt: string;
  bookingCount: number;
  activeBookingCount: number;
  completedBookingCount: number;
  cancelledBookingCount: number;
  totalSpentPaise: number;
  lastBookingAt: string | null;
  legacyBookingCount: number;
  openDisputeCount: number;
  reviewCount: number;
  activeSessionCount: number;
  removalMode: "HARD_DELETE" | "ANONYMIZE";
}

interface UserDetailResponse {
  user: {
    id: string;
    username: string | null;
    email: string | null;
    phoneE164: string | null;
    authProvider: string;
    isBlocked: boolean;
    isDeleted: boolean;
    noShowCount: number;
    warningCount: number;
    createdAt: string;
    deletedAt: string | null;
  };
  recentBookings: Array<{
    id: string;
    bookingCode: string;
    venueName: string;
    businessDate: string;
    status: string;
    totalPaise: number;
    actualCollectedPaise: number | null;
  }>;
  disputes: Array<{
    id: string;
    bookingId: string;
    status: string;
    reason: string;
    createdAt: string;
  }>;
  activeSessions: Array<{
    id: string;
    deviceName: string | null;
    authKind: string;
    createdAt: string;
  }>;
  registeredDevices: number;
  auditEvents: Array<{
    id: string;
    action: string;
    actorLabel: string;
    createdAt: string;
  }>;
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

const AUTH_LABEL: Record<string, string> = {
  GOOGLE: "Google",
  PHONE_OTP: "Mobile OTP",
  BOTH: "Google + OTP",
};

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: "bg-lime-100 text-[#3F6212] border-lime-200",
  BLOCKED: "bg-amber-100 text-amber-800 border-amber-200",
  DELETED: "bg-slate-200 text-slate-600 border-slate-300",
};

export default function AdminUsersPage() {
  const [stats, setStats] = useState<UserStats | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [authFilter, setAuthFilter] = useState("ALL");
  const [phoneFilter, setPhoneFilter] = useState("ALL");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [detail, setDetail] = useState<UserDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<AdminUserRow | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [forceRemove, setForceRemove] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (authFilter !== "ALL") params.set("auth", authFilter);
      if (phoneFilter !== "ALL") params.set("phone", phoneFilter);
      const res = await fetch(`/api/admin/users?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load users.");
      setStats(data.stats);
      setUsers(data.users || []);
    } catch (e) {
      setMsg({
        type: "err",
        text: e instanceof Error ? e.message : "Failed to load user database.",
      });
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, authFilter, phoneFilter]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadUsers();
    }, 120);
    return () => clearTimeout(t);
  }, [loadUsers]);

  async function openDetail(user: AdminUserRow) {
    setDetailLoading(true);
    setDetail(null);
    try {
      const res = await fetch(`/api/admin/users/${user.id}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load user.");
      setDetail(data as UserDetailResponse);
    } catch (e) {
      setMsg({
        type: "err",
        text: e instanceof Error ? e.message : "Could not load user details.",
      });
    } finally {
      setDetailLoading(false);
    }
  }

  async function toggleBlock(user: AdminUserRow) {
    setBusyId(user.id);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBlocked: !user.isBlocked }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed.");
      setMsg({
        type: "ok",
        text: user.isBlocked
          ? `Unblocked ${user.username || user.email || "user"}.`
          : `Blocked ${user.username || user.email || "user"} and revoked active sessions.`,
      });
      void loadUsers();
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusyId(null);
    }
  }

  async function resetWarnings(userId: string) {
    setBusyId(userId);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetWarnings: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reset failed.");
      setMsg({ type: "ok", text: "Cleared no-shows and warnings." });
      void loadUsers();
      setDetail(null);
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusyId(null);
    }
  }

  async function confirmRemoveUser() {
    if (!removeTarget || confirmText.trim().toUpperCase() !== "DELETE") return;
    setBusyId(removeTarget.id);
    setMsg(null);
    try {
      const qs = forceRemove ? "?force=true" : "";
      const res = await fetch(`/api/admin/users/${removeTarget.id}${qs}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.code === "HAS_ACTIVE_OBLIGATIONS") {
          setMsg({ type: "err", text: data.error });
          setForceRemove(true);
          return;
        }
        throw new Error(data.error || "Removal failed.");
      }
      setMsg({
        type: "ok",
        text:
          data.mode === "HARD_DELETE"
            ? "User permanently deleted from database."
            : "User personal data erased & anonymized (financial booking records retained for audit).",
      });
      setRemoveTarget(null);
      setConfirmText("");
      setForceRemove(false);
      setDetail(null);
      void loadUsers();
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusyId(null);
    }
  }

  const verifiedPct =
    stats && stats.activeUsers + stats.blockedUsers > 0
      ? Math.round(
          (stats.verifiedPhoneCount / (stats.activeUsers + stats.blockedUsers)) *
            100
        )
      : 0;

  return (
    <div className="max-w-7xl space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#0F172A] p-6 text-white">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#A3E635]">
            BookYourPlay (BYP) · Super Admin Console
          </p>
          <h1 className="mt-1 text-2xl font-extrabold">User Database</h1>
          <p className="mt-1 text-sm text-slate-300">
            Search players, inspect booking activity &amp; verification status, block abuse, or permanently remove user data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadUsers()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#A3E635] px-4 py-2.5 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16]"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            msg.type === "ok"
              ? "border-lime-200 bg-lime-50 text-[#3F6212]"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {msg.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{msg.text}</span>
          <button
            type="button"
            onClick={() => setMsg(null)}
            className="ml-auto rounded p-0.5 hover:bg-black/5"
            aria-label="Dismiss"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">Active Players</p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
              {stats.activeUsers}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.totalUsers} total · {stats.blockedUsers} blocked ·{" "}
              {stats.deletedUsers} removed
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">Phone Verified</p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
              {verifiedPct}%
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.verifiedPhoneCount} verified numbers
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">Google Accounts</p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
              {stats.googleUsersCount}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Customer OAuth logins
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">
              Total Bookings / Collected
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
              {formatInr(stats.totalCollectedPaise)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.totalBookings} marketplace bookings
            </p>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, email, phone, or user ID..."
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="BLOCKED">Blocked</option>
          <option value="DELETED">Removed</option>
        </select>
        <select
          value={authFilter}
          onChange={(e) => setAuthFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
        >
          <option value="ALL">All Auth Types</option>
          <option value="GOOGLE">Google</option>
          <option value="PHONE_OTP">Mobile OTP</option>
          <option value="BOTH">Google + OTP</option>
        </select>
        <select
          value={phoneFilter}
          onChange={(e) => setPhoneFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
        >
          <option value="ALL">All Phones</option>
          <option value="VERIFIED">Verified Phone</option>
          <option value="NEEDS_PHONE">Needs Phone</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Contact &amp; Auth</th>
                <th className="px-4 py-3">Bookings</th>
                <th className="px-4 py-3">Collected</th>
                <th className="px-4 py-3">Trust</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" />
                    <p className="mt-2 text-xs">Loading user database...</p>
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    <UserCheck className="mx-auto h-6 w-6 text-slate-300" />
                    <p className="mt-2 text-sm font-medium">No matching users found.</p>
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const displayName =
                    u.username || (u.isDeleted ? "Deleted User" : "Unnamed Player");
                  const initials = displayName
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((s) => s[0]?.toUpperCase() ?? "")
                    .join("");
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-xs font-extrabold text-[#A3E635]">
                            {initials || "P"}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[#0F172A]">
                              {displayName}
                            </p>
                            <p className="truncate font-mono text-[10px] text-slate-400">
                              {u.id.slice(0, 8)}…
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs font-medium text-slate-800">
                          {u.email || (u.isDeleted ? "Erased" : "—")}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            {AUTH_LABEL[u.authProvider] ?? u.authProvider}
                          </span>
                          {u.hasPhone ? (
                            <span className="inline-flex items-center gap-0.5 text-[11px] text-[#3F6212]">
                              <Phone className="h-3 w-3" /> {u.phoneE164}
                            </span>
                          ) : !u.isDeleted ? (
                            <span className="text-[11px] text-amber-700">
                              Phone unverified
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <p className="font-semibold text-[#0F172A]">
                          {u.bookingCount}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {u.activeBookingCount > 0
                            ? `${u.activeBookingCount} active`
                            : `${u.completedBookingCount} done`}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-[#0F172A]">
                        {formatInr(u.totalSpentPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        <p className="text-slate-700">
                          {u.noShowCount} no-show{u.noShowCount === 1 ? "" : "s"}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {u.warningCount} warn · {u.activeSessionCount} sess
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                            STATUS_STYLE[u.status] ?? ""
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatShortDate(u.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openDetail(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            title="View user details"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </button>
                          {!u.isDeleted && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => void toggleBlock(u)}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                title={u.isBlocked ? "Unblock user" : "Block user"}
                              >
                                <Ban className="h-3.5 w-3.5" />
                                {u.isBlocked ? "Unblock" : "Block"}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => {
                                  setRemoveTarget(u);
                                  setConfirmText("");
                                  setForceRemove(false);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                title="Remove user and delete data"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Details Modal */}
      {(detail || detailLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            {detailLoading || !detail ? (
              <div className="py-10 text-center">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F172A]">
                      {detail.user.username || "Deleted User"}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {detail.user.email || "Email erased"} ·{" "}
                      {detail.user.phoneE164 || "No verified phone"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetail(null)}
                    className="rounded-lg p-1.5 hover:bg-slate-100"
                    aria-label="Close"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs">
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      {detail.activeSessions.length}
                    </p>
                    <p className="text-slate-500">Active Sessions</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      {detail.registeredDevices}
                    </p>
                    <p className="text-slate-500">Push Devices</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      {detail.user.noShowCount} / {detail.user.warningCount}
                    </p>
                    <p className="text-slate-500">No-shows / Warns</p>
                  </div>
                </div>

                {!detail.user.isDeleted &&
                  (detail.user.noShowCount > 0 || detail.user.warningCount > 0) && (
                    <button
                      type="button"
                      onClick={() => void resetWarnings(detail.user.id)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Reset No-shows &amp; Warnings
                    </button>
                  )}

                <div>
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Recent Bookings ({detail.recentBookings.length})
                  </h3>
                  {detail.recentBookings.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">
                      No bookings yet.
                    </p>
                  ) : (
                    <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {detail.recentBookings.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-[#0F172A]">
                              {b.bookingCode} · {b.venueName}
                            </p>
                            <p className="text-slate-500">
                              {b.businessDate} · {b.status}
                            </p>
                          </div>
                          <span className="font-bold tabular-nums text-[#0F172A]">
                            {formatInr(b.actualCollectedPaise ?? b.totalPaise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {detail.auditEvents.length > 0 && (
                  <div>
                    <h3 className="text-sm font-bold text-[#0F172A]">
                      Admin / Account History
                    </h3>
                    <div className="mt-2 space-y-1 text-xs text-slate-600">
                      {detail.auditEvents.map((ev) => (
                        <p key={ev.id}>
                          <span className="font-semibold">{ev.action}</span> by{" "}
                          {ev.actorLabel} · {formatShortDate(ev.createdAt)}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Remove User Confirmation Modal */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-100 p-2 text-rose-700">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-[#0F172A]">
                  Remove User &amp; Delete Data
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  {removeTarget.username || removeTarget.email || removeTarget.id}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {removeTarget.removalMode === "HARD_DELETE" ? (
                <p>
                  This user has <strong>no booking history</strong>. Their row,
                  sessions, and devices will be <strong>permanently deleted</strong>{" "}
                  from the database.
                </p>
              ) : (
                <p>
                  This user has <strong>{removeTarget.bookingCount} booking(s)</strong>.
                  All personal data (name, email, phone, Google link, avatar),
                  sessions, and push devices will be{" "}
                  <strong>permanently erased &amp; anonymized</strong> while
                  keeping financial records intact for audit compliance.
                </p>
              )}
              {(removeTarget.activeBookingCount > 0 ||
                removeTarget.openDisputeCount > 0) && (
                <label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                  <input
                    type="checkbox"
                    checked={forceRemove}
                    onChange={(e) => setForceRemove(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Force remove even though this user has{" "}
                    {removeTarget.activeBookingCount} active booking(s) /{" "}
                    {removeTarget.openDisputeCount} open dispute(s).
                  </span>
                </label>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Type <span className="font-mono font-bold">DELETE</span> to confirm
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRemoveTarget(null);
                  setConfirmText("");
                  setForceRemove(false);
                }}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  confirmText.trim().toUpperCase() !== "DELETE" ||
                  busyId === removeTarget.id
                }
                onClick={() => void confirmRemoveUser()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyId === removeTarget.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                Remove User
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
