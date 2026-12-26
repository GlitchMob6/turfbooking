"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, XCircle, RefreshCw } from "lucide-react";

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
  businessDate: string;
  status: string;
  totalPaise: number;
  reservationFeePaise: number;
  remainingDuePaise: number;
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

export function OwnerPortalClient({
  actorName,
  role,
}: {
  actorName: string;
  role: string;
}) {
  const [venues, setVenues] = useState<VenueRow[]>([]);
  const [venueId, setVenueId] = useState("");
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [balance, setBalance] = useState<CommissionBalance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadBookings = useCallback(async (vId: string) => {
    if (!vId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/owner/bookings?venueId=${encodeURIComponent(vId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load bookings");
      setBookings(data.items || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading bookings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const vRes = await fetch("/api/owner/venues");
      if (vRes.ok && active) {
        const data = await vRes.json();
        const items = (data.items || []) as VenueRow[];
        setVenues(items);
        if (items.length > 0) setVenueId((prev) => prev || items[0]!.id);
      }
      if (role === "OWNER") {
        const fRes = await fetch("/api/owner/finance");
        if (fRes.ok && active) {
          const data = await fRes.json();
          setBalance(data.commissionBalance || null);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [role]);

  useEffect(() => {
    if (!venueId) return;
    let active = true;
    (async () => {
      const res = await fetch(
        `/api/owner/bookings?venueId=${encodeURIComponent(venueId)}`
      );
      if (!active) return;
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load bookings");
        return;
      }
      setBookings(data.items || []);
    })();
    return () => {
      active = false;
    };
  }, [venueId]);

  async function decide(bookingId: string, action: "approve" | "reject") {
    const reason =
      action === "reject"
        ? window.prompt("Rejection reason (required — 100% refund triggered):")
        : null;
    if (action === "reject" && (!reason || reason.trim().length < 3)) return;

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
    await loadBookings(venueId);
  }

  const pending = bookings.filter((b) => b.status === "PENDING_APPROVAL");

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#0F172A] px-6 py-5 text-white">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
            Bookyourplace (BYT) · {role} Portal
          </p>
          <h1 className="mt-1 text-2xl font-bold">Welcome, {actorName}</h1>
        </div>
        <div className="flex items-center gap-3">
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
          <button
            onClick={() => void loadBookings(venueId)}
            className="inline-flex items-center gap-1 rounded-xl bg-[#84CC16] px-4 py-2 text-sm font-bold text-[#0F172A]"
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {balance && (
        <section className="grid gap-4 sm:grid-cols-4">
          {[
            ["Accrued (2%)", balance.accruedPaise],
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
                  </p>
                  <p className="text-xs text-slate-600">
                    {b.businessDate} · Total {formatInr(b.totalPaise)} · Fee{" "}
                    {formatInr(b.reservationFeePaise)} · Remaining{" "}
                    {formatInr(b.remainingDuePaise)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => void decide(b.id, "approve")}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#84CC16] px-4 py-2 text-sm font-bold text-[#0F172A]"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Approve
                  </button>
                  <button
                    onClick={() => void decide(b.id, "reject")}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700"
                  >
                    <XCircle className="h-4 w-4" /> Reject (100% Refund)
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">All Venue Bookings</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-4">Code</th>
                <th className="py-2 pr-4">Customer</th>
                <th className="py-2 pr-4">Date</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4 text-right">Total</th>
                <th className="py-2 text-right">Remaining</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id} className="border-b border-slate-100">
                  <td className="py-2.5 pr-4 font-semibold">{b.bookingCode}</td>
                  <td className="py-2.5 pr-4">{b.customerName}</td>
                  <td className="py-2.5 pr-4">{b.businessDate}</td>
                  <td className="py-2.5 pr-4 text-xs font-semibold">{b.status}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">
                    {formatInr(b.totalPaise)}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {formatInr(b.remainingDuePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
