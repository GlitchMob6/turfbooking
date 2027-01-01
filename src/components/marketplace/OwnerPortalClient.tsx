"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  CheckCircle2,
  XCircle,
  RefreshCw,
  LogOut,
  Search,
  UserCheck,
  Wallet,
  Ban,
} from "lucide-react";

interface VenueRow {
  id: string;
  name: string;
  slug: string;
  city: string;
  timezone: string;
  approvalDeadlineMinutes: number;
}

interface BookingRow {
  id: string;
  bookingCode: string;
  customerName: string;
  customerPhone: string;
  venueTimezone: string;
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  totalPaise: number;
  reservationFeePaise: number;
  reservationFeeStatus: string;
  remainingDuePaise: number;
  actualCollectedPaise: number | null;
  collectionStatus: string;
  collectionMethod: string | null;
  varianceReason: string | null;
  approvalDeadlineAt: string | null;
}

interface CommissionBalance {
  accruedPaise: number;
  adjustmentsPaise: number;
  settledPaise: number;
  balanceDuePaise: number;
}

function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatTimeRange(startIso: string, endIso: string, tz: string) {
  const fmt = new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: tz || "Asia/Kolkata",
  });
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`;
}

const STATUS_BADGE: Record<string, string> = {
  PENDING_PAYMENT: "bg-amber-100 text-amber-800",
  PENDING_APPROVAL: "bg-blue-100 text-blue-800",
  APPROVED: "bg-emerald-100 text-emerald-800",
  ATTENDANCE_CONFIRMED: "bg-emerald-200 text-emerald-900",
  CHECKED_IN: "bg-lime-200 text-lime-900",
  COMPLETED: "bg-slate-200 text-slate-800",
  REJECTED: "bg-rose-100 text-rose-700",
  APPROVAL_EXPIRED: "bg-rose-100 text-rose-700",
  CANCELLED_BY_CUSTOMER: "bg-slate-100 text-slate-600",
  CANCELLED_BY_VENUE: "bg-rose-100 text-rose-700",
  AUTO_CANCELLED_NO_CONFIRM: "bg-amber-100 text-amber-800",
  NO_SHOW: "bg-rose-100 text-rose-700",
  PAYMENT_FAILED: "bg-rose-100 text-rose-700",
};

interface StaffVenueAssignment {
  venueId: string | null;
  permissions?: unknown;
}

/**
 * Pure, fail-closed approval visibility helper.
 * - OWNER and SUPER_ADMIN retain inherent approval visibility.
 * - STAFF and MANAGER require explicit "bookings.approve" returned by the server
 *   for the selected venue; absent/malformed/unavailable permissions fail closed.
 */
export function resolveCanApproveForVenue(params: {
  role: string;
  venueId: string;
  assignedVenues: StaffVenueAssignment[] | null | undefined;
}): boolean {
  if (params.role === "OWNER" || params.role === "SUPER_ADMIN") {
    return true;
  }
  if (params.role !== "STAFF" && params.role !== "MANAGER") {
    return false;
  }
  if (!params.venueId || !Array.isArray(params.assignedVenues)) {
    return false;
  }
  const assignment = params.assignedVenues.find(
    (a) => a && typeof a === "object" && a.venueId === params.venueId
  );
  if (!assignment || !Array.isArray(assignment.permissions)) {
    return false;
  }
  return assignment.permissions.includes("bookings.approve");
}

/**
 * Unified real-time Marketplace Ops & Booking Logs interface shared by
 * OWNER, MANAGER, and STAFF (all backed by live marketplace_bookings).
 */
export function OwnerPortalClient({
  actorName,
  role,
  initialAssignedVenues = null,
}: {
  actorName: string;
  role: string;
  initialAssignedVenues?: StaffVenueAssignment[] | null;
}) {
  const router = useRouter();

  const [venues, setVenues] = useState<VenueRow[]>([]);
  const [venueId, setVenueId] = useState("");
  const [assignedVenues, setAssignedVenues] = useState<
    StaffVenueAssignment[] | null
  >(initialAssignedVenues);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [balance, setBalance] = useState<CommissionBalance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [newRequestAlert, setNewRequestAlert] = useState<string | null>(null);
  const knownPendingRef = useRef<Set<string> | null>(null);

  const canApprove = resolveCanApproveForVenue({
    role,
    venueId,
    assignedVenues,
  });

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      setTimeout(() => setAlertsEnabled(true), 0);
    }
  }, []);

  function playAlertChime() {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1175, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // Audio autoplay restrictions are harmless
    }
  }

  async function enableAlerts() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotice("Browser notifications are not supported on this device.");
      return;
    }
    const perm = await Notification.requestPermission();
    setAlertsEnabled(perm === "granted");
    if (perm === "granted") {
      setNotice("Live booking request alerts enabled!");
      playAlertChime();
    }
  }

  const loadBookings = useCallback(
    async (vId: string, silent = false) => {
      if (!vId) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const endpoint =
          role === "STAFF"
            ? `/api/staff/bookings?venueId=${encodeURIComponent(vId)}`
            : `/api/owner/bookings?venueId=${encodeURIComponent(vId)}`;
        const res = await fetch(endpoint, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load bookings");
        const rows = (data.items || []) as BookingRow[];
        setBookings(rows);

        const pendingNow = rows.filter((b) => b.status === "PENDING_APPROVAL");
        const currentIds = new Set(pendingNow.map((b) => b.id));
        if (knownPendingRef.current === null) {
          knownPendingRef.current = currentIds;
        } else {
          const fresh = pendingNow.filter(
            (b) => !knownPendingRef.current!.has(b.id)
          );
          knownPendingRef.current = currentIds;
          if (fresh.length > 0) {
            const latest = fresh[0]!;
            const msg = `${fresh.length} new booking request${fresh.length > 1 ? "s" : ""}: ${latest.bookingCode} (${latest.customerName} · ${formatInr(latest.totalPaise)})`;
            setNewRequestAlert(msg);
            playAlertChime();
            if (
              typeof window !== "undefined" &&
              "Notification" in window &&
              Notification.permission === "granted"
            ) {
              new Notification("New Turf Booking Request", {
                body: msg,
                tag: `byt-req-${latest.id}`,
              });
            }
          }
        }
      } catch (e) {
        if (!silent) {
          setError(e instanceof Error ? e.message : "Error loading bookings");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [role]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const vRes = await fetch("/api/owner/venues", { cache: "no-store" });
      if (vRes.ok && active) {
        const data = await vRes.json();
        const items = (data.items || []) as VenueRow[];
        setVenues(items);
        if (items.length > 0) setVenueId((prev) => prev || items[0]!.id);
      }
      if (role === "OWNER") {
        const fRes = await fetch("/api/owner/finance", { cache: "no-store" });
        if (fRes.ok && active) {
          const data = await fRes.json();
          setBalance(data.commissionBalance || null);
        }
      }
      if (role === "STAFF" || role === "MANAGER") {
        try {
          const meRes = await fetch("/api/staff/me", { cache: "no-store" });
          if (meRes.ok && active) {
            const meData = await meRes.json();
            const list = meData?.user?.assignedVenues;
            setAssignedVenues(Array.isArray(list) ? list : null);
          } else if (active) {
            setAssignedVenues(null);
          }
        } catch {
          if (active) setAssignedVenues(null);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [role]);

  useEffect(() => {
    if (!venueId) return;
    knownPendingRef.current = null;
    const t = setTimeout(() => {
      void loadBookings(venueId);
    }, 0);
    const poll = setInterval(() => {
      void loadBookings(venueId, true);
    }, 15_000);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
    };
  }, [venueId, loadBookings]);

  async function decide(bookingId: string, action: "approve" | "reject") {
    const reason =
      action === "reject"
        ? window.prompt("Rejection reason (required — 100% refund triggered):")
        : null;
    if (action === "reject" && (!reason || reason.trim().length < 3)) return;

    setBusyId(bookingId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/owner/bookings/${bookingId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: action === "reject" ? JSON.stringify({ reason }) : "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `Failed to ${action} booking`);
        return;
      }
      setNotice(
        action === "approve"
          ? "Booking approved! Customer notified."
          : "Booking rejected and 100% refund queued (if fee was paid)."
      );
      await loadBookings(venueId);
    } finally {
      setBusyId(null);
    }
  }

  async function checkIn(b: BookingRow) {
    setBusyId(b.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/staff/bookings/${b.id}/check-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Check-in failed.");
        return;
      }
      setNotice(`Checked in ${b.bookingCode}.`);
      await loadBookings(venueId);
    } finally {
      setBusyId(null);
    }
  }

  async function completeBooking(b: BookingRow) {
    const defaultRupees = String(Math.round(b.remainingDuePaise / 100));
    const entered = window.prompt(
      `Actual amount collected in ₹ for ${b.bookingCode} (due: ₹${defaultRupees}):`,
      defaultRupees
    );
    if (entered === null) return;
    const collectedPaise = Math.round(Number(entered) * 100);
    if (!Number.isFinite(collectedPaise) || collectedPaise < 0) {
      setError("Enter a valid collected amount in ₹.");
      return;
    }

    const methodInput = window
      .prompt("Collection method (CASH, UPI, CARD, or OTHER):", "UPI")
      ?.trim()
      .toUpperCase();
    const collectionMethod =
      methodInput && ["CASH", "UPI", "CARD", "OTHER"].includes(methodInput)
        ? methodInput
        : "UPI";

    let varianceReason: string | undefined;
    if (collectedPaise !== b.remainingDuePaise) {
      const reason = window.prompt(
        "Amount differs from remaining due. Enter mandatory variance reason (min 3 chars):"
      );
      if (!reason || reason.trim().length < 3) {
        setError("Variance reason is required when collected amount differs.");
        return;
      }
      varianceReason = reason.trim();
    }

    setBusyId(b.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/staff/bookings/${b.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualCollectedPaise: collectedPaise,
          collectionMethod,
          varianceReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not complete booking.");
        return;
      }
      setNotice(`Completed ${b.bookingCode} · Receipt issued to customer.`);
      await loadBookings(venueId);
    } finally {
      setBusyId(null);
    }
  }

  async function markNoShow(b: BookingRow) {
    if (!window.confirm(`Mark ${b.bookingCode} as NO_SHOW?`)) return;
    setBusyId(b.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/staff/bookings/${b.id}/no-show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not mark no-show.");
        return;
      }
      setNotice(`Marked ${b.bookingCode} as NO_SHOW.`);
      await loadBookings(venueId);
    } finally {
      setBusyId(null);
    }
  }

  async function handleLogout() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  const pending = useMemo(
    () => bookings.filter((b) => b.status === "PENDING_APPROVAL"),
    [bookings]
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== "ALL" && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.bookingCode.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        b.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [bookings, statusFilter, search]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#0F172A] px-6 py-5 text-white">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
            BookYourPlay (BYP) · {role} Ops &amp; Booking Logs
          </p>
          <h1 className="mt-1 text-2xl font-bold">Welcome, {actorName}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {venues.length > 0 && (
            <select
              className="rounded-xl bg-[#1E293B] px-3 py-2 text-sm text-white"
              value={venueId}
              onChange={(e) => setVenueId(e.target.value)}
            >
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.timezone})
                </option>
              ))}
            </select>
          )}
          {pending.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-extrabold text-[#0F172A]">
              <Bell className="h-3.5 w-3.5" />
              {pending.length} pending
            </span>
          )}
          {!alertsEnabled && (
            <button
              type="button"
              onClick={() => void enableAlerts()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#A3E635]/60 px-3 py-2 text-xs font-semibold text-[#A3E635] hover:bg-white/10"
            >
              <Bell className="h-3.5 w-3.5" /> Enable Alerts
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadBookings(venueId)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16]"
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
          <Link
            href="/"
            className="rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            Live Site
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1 rounded-xl border border-rose-400/50 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/50"
          >
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </header>

      {newRequestAlert && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#84CC16] bg-[#ECFCCB] px-4 py-3 text-sm font-bold text-[#3F6212]">
          <span className="inline-flex items-center gap-2">
            <Bell className="h-4 w-4" />
            {newRequestAlert}
          </span>
          <button
            type="button"
            onClick={() => setNewRequestAlert(null)}
            className="rounded-lg border border-[#4D7C0F]/30 px-2.5 py-1 text-xs font-semibold hover:bg-white/50"
          >
            Dismiss
          </button>
        </div>
      )}

      {venues.length === 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          No venues are assigned to your account yet. Ask your Super Admin to assign a venue in{" "}
          <strong>/admin/staff</strong> or register a venue under your owner account.
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-lime-900">
          {notice}
        </div>
      )}

      {balance && (
        <section className="grid gap-4 sm:grid-cols-4">
          {[
            ["Accrued Commission (2%)", balance.accruedPaise],
            ["Adjustments", balance.adjustmentsPaise],
            ["Settled", balance.settledPaise],
            ["Balance Due", balance.balanceDuePaise],
          ].map(([label, val]) => (
            <div
              key={label as string}
              className="rounded-2xl border border-slate-200 bg-white p-4"
            >
              <p className="text-xs font-medium text-slate-500">{label as string}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                {formatInr(val as number)}
              </p>
            </div>
          ))}
        </section>
      )}

      {canApprove && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-bold text-slate-900">
            Approval Inbox ({pending.length} pending manual approval)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Every booking requires manual approval. Rejections and expired requests trigger 100% reservation-fee refund.
          </p>

          {loading ? (
            <p className="mt-4 text-sm text-slate-500">Loading bookings...</p>
          ) : pending.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">
              No pending requests right now.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {pending.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-blue-200 bg-blue-50/60 p-4"
                >
                  <div>
                    <p className="font-bold text-slate-900">
                      {b.bookingCode} · {b.customerName}
                      {b.customerPhone ? ` (${b.customerPhone})` : ""}
                    </p>
                    <p className="text-xs text-slate-600">
                      {b.businessDate} ·{" "}
                      {formatTimeRange(b.startAt, b.endAt, b.venueTimezone)} · Total{" "}
                      {formatInr(b.totalPaise)} · Fee {formatInr(b.reservationFeePaise)} · Due{" "}
                      {formatInr(b.remainingDuePaise)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void decide(b.id, "approve")}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void decide(b.id, "reject")}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" /> Reject (100% Refund)
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Booking Logs &amp; Operations ({filteredLogs.length})
            </h2>
            <p className="text-xs text-slate-500">
              Check in arriving players, record collected payment (with mandatory variance reason), or mark no-shows.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code / name / phone"
                className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[#0F172A]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="ATTENDANCE_CONFIRMED">Attendance Confirmed</option>
              <option value="CHECKED_IN">Checked In</option>
              <option value="COMPLETED">Completed</option>
              <option value="NO_SHOW">No Show</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED_BY_CUSTOMER">Cancelled</option>
            </select>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Player</th>
                <th className="py-2 pr-3">Slot</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 pr-3 text-right">Due / Collected</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.map((b) => {
                const badgeClass =
                  STATUS_BADGE[b.status] ?? "bg-slate-100 text-slate-700";
                const canCheckIn =
                  b.status === "APPROVED" || b.status === "ATTENDANCE_CONFIRMED";
                const canComplete = b.status === "CHECKED_IN";
                return (
                  <tr key={b.id}>
                    <td className="py-3 pr-3 font-mono text-xs font-bold text-slate-900">
                      {b.bookingCode}
                    </td>
                    <td className="py-3 pr-3">
                      <p className="font-medium text-slate-900">{b.customerName}</p>
                      <p className="text-[11px] text-slate-500">
                        {b.customerPhone || "—"}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-xs text-slate-700">
                      <p className="font-semibold">{b.businessDate}</p>
                      <p>{formatTimeRange(b.startAt, b.endAt, b.venueTimezone)}</p>
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${badgeClass}`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-right font-medium tabular-nums">
                      {formatInr(b.totalPaise)}
                    </td>
                    <td className="py-3 pr-3 text-right text-xs tabular-nums">
                      {b.actualCollectedPaise != null ? (
                        <span className="font-bold text-emerald-700">
                          {formatInr(b.actualCollectedPaise)} ({b.collectionMethod ?? "PAID"})
                        </span>
                      ) : (
                        <span className="text-slate-600">
                          Due {formatInr(b.remainingDuePaise)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canApprove && b.status === "PENDING_APPROVAL" && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => void decide(b.id, "approve")}
                            className="rounded-lg bg-[#A3E635] px-2.5 py-1 text-[11px] font-bold text-[#0F172A]"
                          >
                            Approve
                          </button>
                        )}
                        {canCheckIn && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void checkIn(b)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-bold text-[#A3E635]"
                            >
                              <UserCheck className="h-3 w-3" /> Check In
                            </button>
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void markNoShow(b)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700"
                            >
                              <Ban className="h-3 w-3" /> No Show
                            </button>
                          </>
                        )}
                        {canComplete && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => void completeBooking(b)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white"
                          >
                            <Wallet className="h-3 w-3" /> Complete &amp; Collect
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                    {loading ? "Loading bookings..." : "No bookings found for this venue yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
