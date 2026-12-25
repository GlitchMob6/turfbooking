"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Plus,
  RefreshCw,
  X,
  Loader2,
  CheckCircle2,
  IndianRupee,
  Ban,
  Calendar,
  Clock,
  Users,
  AlertCircle,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { formatIstDate, formatIstTimeLabel } from "@/lib/time";

interface ScheduleData {
  businessDate: string;
  slots: Array<{
    offsetMinutes: number;
    startAtIso: string;
    endAtIso: string;
    startLabel: string;
    endLabel: string;
  }>;
  turfs: Array<{
    id: string;
    code: string;
    name: string;
    fullTurfMultiplier: number;
    grounds: Array<{ id: string; code: string; name: string }>;
  }>;
  allocations: Array<{
    groundId: string;
    bookingId: string;
    bookingCode: string;
    source: "ONLINE" | "OFFLINE" | "BLOCK";
    scope: "GROUND" | "FULL_TURF";
    turfId: string;
    customerName: string;
    customerPhone: string;
    startAt: string;
    endAt: string;
    durationMinutes: number;
    status: string;
    paymentMethod: string;
    paymentStatus: string;
    totalPaise: number;
    notes: string | null;
  }>;
}

interface StatsData {
  revenuePaidPaise: number;
  pendingCollectPaise: number;
  occupancyPercent: number;
  totalBookings: number;
  onlineCount: number;
  offlineCount: number;
  activeHolds: number;
}

interface Props {
  role: "SUPER_ADMIN" | "STAFF";
}

export function FloorBoard({ role }: Props) {
  const [date, setDate] = useState(() => formatIstDate(new Date()));
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [stats, setStats] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Offline booking / block modal
  const [offlineOpen, setOfflineOpen] = useState(false);
  const [offSource, setOffSource] = useState<"OFFLINE" | "BLOCK">("OFFLINE");
  const [offTurfId, setOffTurfId] = useState("");
  const [offScope, setOffScope] = useState<"GROUND" | "FULL_TURF">("GROUND");
  const [offGroundId, setOffGroundId] = useState("");
  const [offStartOffset, setOffStartOffset] = useState(60); // 06:30
  const [offEndOffset, setOffEndOffset] = useState(120); // 07:30
  const [offName, setOffName] = useState("");
  const [offPhone, setOffPhone] = useState("");
  const [offPayMethod, setOffPayMethod] = useState<"CASH" | "UPI" | "CARD">("CASH");
  const [offPayStatus, setOffPayStatus] = useState<"PAID" | "UNPAID">("PAID");
  const [offCustomRupees, setOffCustomRupees] = useState("");
  const [offNotes, setOffNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Detail modal
  const [selectedAlloc, setSelectedAlloc] = useState<
    ScheduleData["allocations"][number] | null
  >(null);

  const loadAll = useCallback(async (targetDate: string) => {
    setLoading(true);
    try {
      const [sRes, kRes] = await Promise.all([
        fetch(`/api/admin/schedule?date=${targetDate}`, { cache: "no-store" }),
        fetch(`/api/admin/stats?date=${targetDate}`, { cache: "no-store" }),
      ]);
      if (sRes.ok) {
        const sData = (await sRes.json()) as ScheduleData;
        setSchedule(sData);
        if (!offTurfId && sData.turfs[0]) {
          setOffTurfId(sData.turfs[0].id);
          setOffGroundId(sData.turfs[0].grounds[0]?.id || "");
        }
      }
      if (kRes.ok) setStats(await kRes.json());
    } finally {
      setLoading(false);
    }
  }, [offTurfId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadAll(date);
    }, 0);
    return () => clearTimeout(t);
  }, [date, loadAll]);

  function openOfflineDrawer(prefill?: {
    turfId: string;
    groundId: string;
    startOffset: number;
  }) {
    setBanner(null);
    if (prefill) {
      setOffTurfId(prefill.turfId);
      setOffScope("GROUND");
      setOffGroundId(prefill.groundId);
      setOffStartOffset(prefill.startOffset);
      setOffEndOffset(Math.min(1200, prefill.startOffset + 60));
    }
    setOffName("");
    setOffPhone("");
    setOffNotes("");
    setOffCustomRupees("");
    setOfflineOpen(true);
  }

  async function submitOffline(e: React.FormEvent) {
    e.preventDefault();
    if (!schedule) return;
    if (offEndOffset - offStartOffset < 60) {
      setBanner({ type: "err", text: "Minimum duration is 1 hour (2 slots)." });
      return;
    }

    const startSlot = schedule.slots.find((s) => s.offsetMinutes === offStartOffset);
    const endSlot = schedule.slots.find((s) => s.offsetMinutes === offEndOffset - 30);
    if (!startSlot || !endSlot) return;

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/bookings/offline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: offSource,
          turfId: offTurfId,
          scope: offScope,
          groundId: offScope === "GROUND" ? offGroundId : null,
          businessDate: date,
          startAt: startSlot.startAtIso,
          endAt: endSlot.endAtIso,
          customerName: offSource === "BLOCK" ? offName || "Maintenance Block" : offName,
          customerPhone: offPhone,
          paymentMethod: offSource === "BLOCK" ? "NONE" : offPayMethod,
          paymentStatus: offSource === "BLOCK" ? "UNPAID" : offPayStatus,
          customTotalPaise:
            offSource === "OFFLINE" && offCustomRupees.trim() !== ""
              ? Math.round(Number(offCustomRupees) * 100)
              : undefined,
          notes: offNotes || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save booking");
      setOfflineOpen(false);
      setBanner({
        type: "ok",
        text: `${offSource === "BLOCK" ? "Maintenance block" : "Offline booking"} ${data.booking.bookingCode} saved!`,
      });
      loadAll(date);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function runBookingAction(
    bookingId: string,
    action: "MARK_PAID" | "CHECK_IN" | "COMPLETE" | "NO_SHOW" | "CANCEL",
    paymentMethod?: "CASH" | "UPI" | "CARD"
  ) {
    setSubmitting(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, paymentMethod }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed");
      setSelectedAlloc(null);
      setBanner({ type: "ok", text: `Updated booking (${action.replace("_", " ")}).` });
      loadAll(date);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Update failed",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function issueRefund(bookingId: string) {
    const reason = prompt("Reason for full refund:");
    if (!reason) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refund failed");
      setSelectedAlloc(null);
      setBanner({
        type: "ok",
        text: `Refund of ${formatINR(data.refundAmountPaise)} processed.`,
      });
      loadAll(date);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Refund failed",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const allGrounds = schedule
    ? schedule.turfs.flatMap((t) =>
        t.grounds.map((g) => ({ ...g, turfId: t.id, turfCode: t.code }))
      )
    : [];

  const activeTurfForForm = schedule?.turfs.find((t) => t.id === offTurfId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            Live Turf Control Board
          </h1>
          <p className="text-sm text-slate-500">
            Click any empty cell to add an offline booking or block for maintenance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
            <Calendar className="h-4 w-4 text-emerald-700" />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="text-sm font-medium text-slate-900 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => loadAll(date)}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => openOfflineDrawer()}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-emerald-800"
          >
            <Plus className="h-4 w-4" />
            Mark Offline / Block
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {banner.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertCircle className="h-4 w-4" />
          )}
          {banner.text}
        </div>
      )}

      {/* KPIs */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Paid Revenue</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">
              {formatINR(stats.revenuePaidPaise)}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-700">Collected today</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Pending Collection</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-700 tabular-nums">
              {formatINR(stats.pendingCollectPaise)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Pay-at-Turf / Unpaid</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Bookings</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">
              {stats.totalBookings}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.onlineCount} online • {stats.offlineCount} offline
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">Occupancy</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900 tabular-nums">
              {stats.occupancyPercent}%
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {stats.activeHolds} active checkout hold(s)
            </p>
          </div>
        </div>
      )}

      {/* 6-Ground Side-by-Side Matrix */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[11px] font-medium text-slate-500 sm:hidden">
          Swipe horizontally to view all 6 grounds (A1–C2) →
        </div>
        <div className="mobile-scroll-x">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20 bg-slate-50">
              <tr>
                <th className="sticky left-0 z-30 w-24 border-b border-r border-slate-200 bg-slate-50 px-3 py-3 font-bold text-slate-600">
                  Time (IST)
                </th>
                {allGrounds.map((g) => (
                  <th
                    key={g.id}
                    className="border-b border-r border-slate-200 px-3 py-3 text-center font-bold text-slate-800 last:border-r-0"
                  >
                    <span className="inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                      {g.code}
                    </span>
                    <span className="mt-0.5 block text-[10px] font-medium text-slate-500">
                      Turf {g.turfCode}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {schedule?.slots.map((slot) => {
                const slotStartMs = new Date(slot.startAtIso).getTime();
                const slotEndMs = new Date(slot.endAtIso).getTime();

                return (
                  <tr key={slot.offsetMinutes} className="hover:bg-slate-50/60">
                    <td className="sticky left-0 z-10 border-b border-r border-slate-100 bg-slate-50 px-3 py-2 font-semibold text-slate-600 tabular-nums">
                      {slot.startLabel}
                    </td>
                    {allGrounds.map((g) => {
                      const hit = schedule.allocations.find(
                        (a) =>
                          a.groundId === g.id &&
                          new Date(a.startAt).getTime() < slotEndMs &&
                          new Date(a.endAt).getTime() > slotStartMs
                      );

                      if (!hit) {
                        return (
                          <td
                            key={g.id}
                            className="border-b border-r border-slate-100 p-1 last:border-r-0"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openOfflineDrawer({
                                  turfId: g.turfId,
                                  groundId: g.id,
                                  startOffset: slot.offsetMinutes,
                                })
                              }
                              className="h-8 w-full rounded-lg border border-dashed border-transparent text-[10px] text-transparent transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                            >
                              + Book
                            </button>
                          </td>
                        );
                      }

                      const isStart =
                        new Date(hit.startAt).getTime() === slotStartMs;

                      let cellStyle =
                        "bg-emerald-100 border-emerald-300 text-emerald-900";
                      if (hit.source === "OFFLINE") {
                        cellStyle = "bg-sky-100 border-sky-300 text-sky-900";
                      } else if (hit.source === "BLOCK") {
                        cellStyle = "bg-rose-100 border-rose-300 text-rose-900";
                      } else if (hit.status === "HOLD") {
                        cellStyle = "bg-amber-100 border-amber-300 text-amber-900";
                      } else if (hit.paymentStatus === "UNPAID") {
                        cellStyle = "bg-orange-50 border-orange-300 text-orange-900";
                      }

                      return (
                        <td
                          key={g.id}
                          className="border-b border-r border-slate-100 p-1 last:border-r-0"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedAlloc(hit)}
                            className={`flex h-8 w-full items-center justify-between gap-1 rounded-lg border px-2 text-left text-[11px] font-semibold transition hover:brightness-95 ${cellStyle}`}
                          >
                            <span className="truncate">
                              {isStart
                                ? hit.source === "BLOCK"
                                  ? `BLOCK: ${hit.customerName}`
                                  : hit.customerName
                                : "↳"}
                            </span>
                            {isStart && hit.paymentStatus === "UNPAID" && hit.source !== "BLOCK" && (
                              <span className="shrink-0 rounded bg-white/70 px-1 text-[9px] font-bold">
                                DUE
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Offline Booking / Block Drawer */}
      {offlineOpen && schedule && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]">
          <div className="mobile-drawer-panel flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 className="text-lg font-bold text-slate-900">
                Mark Offline Booking / Block
              </h2>
              <button
                type="button"
                onClick={() => setOfflineOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={submitOffline}
              className="flex flex-1 flex-col overflow-y-auto px-6 py-5"
            >
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setOffSource("OFFLINE")}
                    className={`rounded-lg py-2 text-xs font-bold transition ${
                      offSource === "OFFLINE"
                        ? "bg-white text-emerald-800 shadow-xs"
                        : "text-slate-600"
                    }`}
                  >
                    Offline Booking
                  </button>
                  <button
                    type="button"
                    onClick={() => setOffSource("BLOCK")}
                    className={`flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-bold transition ${
                      offSource === "BLOCK"
                        ? "bg-rose-600 text-white shadow-xs"
                        : "text-slate-600"
                    }`}
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Maintenance Block
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Turf
                    </label>
                    <select
                      value={offTurfId}
                      onChange={(e) => {
                        setOffTurfId(e.target.value);
                        const t = schedule.turfs.find((x) => x.id === e.target.value);
                        setOffGroundId(t?.grounds[0]?.id || "");
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    >
                      {schedule.turfs.map((t) => (
                        <option key={t.id} value={t.id}>
                          Turf {t.code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Scope
                    </label>
                    <select
                      value={offScope === "FULL_TURF" ? "FULL" : offGroundId}
                      onChange={(e) => {
                        if (e.target.value === "FULL") {
                          setOffScope("FULL_TURF");
                        } else {
                          setOffScope("GROUND");
                          setOffGroundId(e.target.value);
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    >
                      {activeTurfForForm?.grounds.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                      <option value="FULL">Full Turf (Both)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Start Time
                    </label>
                    <select
                      value={offStartOffset}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setOffStartOffset(v);
                        if (offEndOffset <= v + 30) {
                          setOffEndOffset(Math.min(1200, v + 60));
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                    >
                      {schedule.slots.slice(0, -1).map((s) => (
                        <option key={s.offsetMinutes} value={s.offsetMinutes}>
                          {s.startLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      End Time
                    </label>
                    <select
                      value={offEndOffset}
                      onChange={(e) => setOffEndOffset(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                    >
                      {schedule.slots
                        .filter((s) => s.offsetMinutes + 30 >= offStartOffset + 60)
                        .map((s) => (
                          <option
                            key={s.offsetMinutes + 30}
                            value={s.offsetMinutes + 30}
                          >
                            {s.endLabel}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    {offSource === "BLOCK" ? "Reason / Label" : "Customer Name"}
                  </label>
                  <input
                    required
                    value={offName}
                    onChange={(e) => setOffName(e.target.value)}
                    placeholder={
                      offSource === "BLOCK"
                        ? "e.g. Pitch Repair / Tournament"
                        : "e.g. Rahul Verma"
                    }
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>

                {offSource === "OFFLINE" && (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Customer Phone
                      </label>
                      <input
                        value={offPhone}
                        onChange={(e) => setOffPhone(e.target.value)}
                        placeholder="+91 9876543210"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Payment Method
                        </label>
                        <select
                          value={offPayMethod}
                          onChange={(e) =>
                            setOffPayMethod(e.target.value as "CASH" | "UPI" | "CARD")
                          }
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        >
                          <option value="CASH">Cash</option>
                          <option value="UPI">UPI</option>
                          <option value="CARD">Card</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Payment Status
                        </label>
                        <select
                          value={offPayStatus}
                          onChange={(e) =>
                            setOffPayStatus(e.target.value as "PAID" | "UNPAID")
                          }
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        >
                          <option value="PAID">Paid Now</option>
                          <option value="UNPAID">Unpaid / Pending</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Custom Amount in ₹ (leave blank for standard rate)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={offCustomRupees}
                        onChange={(e) => setOffCustomRupees(e.target.value)}
                        placeholder="Auto-calculate from pricing rules"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm tabular-nums"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    value={offNotes}
                    onChange={(e) => setOffNotes(e.target.value)}
                    placeholder="Optional internal desk note..."
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="mt-6 pt-4">
                <button
                  type="submit"
                  disabled={submitting}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition disabled:opacity-50 ${
                    offSource === "BLOCK"
                      ? "bg-rose-600 hover:bg-rose-700"
                      : "bg-emerald-700 hover:bg-emerald-800"
                  }`}
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {offSource === "BLOCK"
                    ? "Block Selected Slot"
                    : "Save Offline Booking"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Selected Booking Detail Modal */}
      {selectedAlloc && (
        <div className="mobile-modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
          <div className="mobile-modal-sheet w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900">
                    {selectedAlloc.bookingCode}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    {selectedAlloc.source}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    {selectedAlloc.status}
                  </span>
                </div>
                <h3 className="mt-2 text-lg font-bold text-slate-900">
                  {selectedAlloc.customerName}
                </h3>
                <p className="text-sm text-slate-500">{selectedAlloc.customerPhone}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAlloc(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="flex justify-between">
                <span className="flex items-center gap-1.5 text-slate-500">
                  <Clock className="h-4 w-4" /> Slot
                </span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatIstTimeLabel(new Date(selectedAlloc.startAt))} –{" "}
                  {formatIstTimeLabel(new Date(selectedAlloc.endAt))}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="flex items-center gap-1.5 text-slate-500">
                  <Users className="h-4 w-4" /> Scope
                </span>
                <span className="font-semibold text-slate-900">
                  {selectedAlloc.scope === "FULL_TURF" ? "Full Turf" : "Single Ground"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="flex items-center gap-1.5 text-slate-500">
                  <IndianRupee className="h-4 w-4" /> Payment
                </span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {formatINR(selectedAlloc.totalPaise)} ({selectedAlloc.paymentStatus})
                </span>
              </div>
              {selectedAlloc.notes && (
                <p className="border-t border-slate-200 pt-2 text-xs text-slate-600">
                  Note: {selectedAlloc.notes}
                </p>
              )}
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2">
              {selectedAlloc.source !== "BLOCK" &&
                selectedAlloc.paymentStatus !== "PAID" && (
                  <>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runBookingAction(selectedAlloc.bookingId, "MARK_PAID", "CASH")
                      }
                      className="rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Mark Paid (Cash)
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runBookingAction(selectedAlloc.bookingId, "MARK_PAID", "UPI")
                      }
                      className="rounded-xl bg-sky-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-sky-800"
                    >
                      Mark Paid (UPI)
                    </button>
                  </>
                )}
              {selectedAlloc.status === "CONFIRMED" && selectedAlloc.source !== "BLOCK" && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    runBookingAction(selectedAlloc.bookingId, "CHECK_IN")
                  }
                  className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Check In Team
                </button>
              )}
              {selectedAlloc.status === "CHECKED_IN" && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    runBookingAction(selectedAlloc.bookingId, "COMPLETE")
                  }
                  className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  Mark Completed
                </button>
              )}
              {selectedAlloc.source !== "BLOCK" && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    runBookingAction(selectedAlloc.bookingId, "NO_SHOW")
                  }
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  Mark No-Show
                </button>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => runBookingAction(selectedAlloc.bookingId, "CANCEL")}
                className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              >
                {selectedAlloc.source === "BLOCK" ? "Remove Block" : "Cancel & Free Slot"}
              </button>
              {role === "SUPER_ADMIN" &&
                selectedAlloc.paymentStatus === "PAID" &&
                selectedAlloc.source === "ONLINE" && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => issueRefund(selectedAlloc.bookingId)}
                    className="col-span-2 rounded-xl border border-rose-400 bg-white px-3 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    Issue Full Razorpay Refund (Super Admin)
                  </button>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
