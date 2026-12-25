"use client";

import { useState, useEffect, useCallback } from "react";
import { Search, Download, RefreshCw, Loader2 } from "lucide-react";
import { formatINR } from "@/lib/utils";
import { formatIstDateDisplay, formatIstTimeLabel } from "@/lib/time";

interface AdminBookingRow {
  id: string;
  bookingCode: string;
  source: string;
  scope: string;
  turfCode: string;
  groundCodes: string[];
  customerName: string;
  customerPhone: string;
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalPaise: number;
}

export default function AdminBookingsPage() {
  const [rows, setRows] = useState<AdminBookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [date, setDate] = useState("");
  const [source, setSource] = useState("ALL");
  const [status, setStatus] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (date) params.set("date", date);
    if (source !== "ALL") params.set("source", source);
    if (status !== "ALL") params.set("status", status);
    try {
      const res = await fetch(`/api/admin/bookings?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setRows(data.bookings || []);
      }
    } finally {
      setLoading(false);
    }
  }, [q, date, source, status]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  function exportCsv() {
    const header = [
      "Code",
      "Source",
      "Turf",
      "Grounds",
      "Customer",
      "Phone",
      "Date",
      "Start",
      "End",
      "Status",
      "Payment Method",
      "Payment Status",
      "Amount INR",
    ];
    const escape = (v: string | number) =>
      `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.bookingCode,
          r.source,
          r.turfCode,
          r.groundCodes.join("+"),
          r.customerName,
          r.customerPhone,
          r.businessDate,
          formatIstTimeLabel(new Date(r.startAt)),
          formatIstTimeLabel(new Date(r.endAt)),
          r.status,
          r.paymentMethod,
          r.paymentStatus,
          (r.totalPaise / 100).toFixed(2),
        ]
          .map(escape)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `greenpitch-bookings-${date || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">All Bookings</h1>
          <p className="text-sm text-slate-500">
            Search online bookings, offline walk-ins, and maintenance blocks.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Code, name, phone..."
            className="w-full text-sm outline-none"
          />
        </div>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
        />
        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
        >
          <option value="ALL">All Sources</option>
          <option value="ONLINE">Online</option>
          <option value="OFFLINE">Offline</option>
          <option value="BLOCK">Maintenance Block</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
        >
          <option value="ALL">All Statuses</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="HOLD">Hold</option>
          <option value="CHECKED_IN">Checked In</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="NO_SHOW">No Show</option>
          <option value="EXPIRED">Expired</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-bold">Booking</th>
                <th className="px-4 py-3 font-bold">Customer</th>
                <th className="px-4 py-3 font-bold">Ground</th>
                <th className="px-4 py-3 font-bold">Date & Time</th>
                <th className="px-4 py-3 font-bold">Status</th>
                <th className="px-4 py-3 font-bold">Payment</th>
                <th className="px-4 py-3 text-right font-bold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-emerald-700" />
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    No bookings found matching filters.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <p className="font-mono font-bold text-slate-900">{r.bookingCode}</p>
                      <span className="text-[10px] font-semibold text-slate-500">
                        {r.source}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{r.customerName}</p>
                      <p className="text-slate-500">{r.customerPhone}</p>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      {r.groundCodes.join(" + ")}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <p className="font-medium text-slate-900">
                        {formatIstDateDisplay(r.businessDate)}
                      </p>
                      <p className="text-slate-500">
                        {formatIstTimeLabel(new Date(r.startAt))} –{" "}
                        {formatIstTimeLabel(new Date(r.endAt))}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-700">
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{r.paymentMethod}</p>
                      <p
                        className={`text-[10px] font-bold ${
                          r.paymentStatus === "PAID"
                            ? "text-emerald-700"
                            : "text-amber-700"
                        }`}
                      >
                        {r.paymentStatus}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900 tabular-nums">
                      {formatINR(r.totalPaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
