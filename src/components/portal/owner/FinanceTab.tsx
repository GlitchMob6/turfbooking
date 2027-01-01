"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, RefreshCw } from "lucide-react";
import { downloadCsvFile, formatPaiseInr } from "./ownerUtils";
import type { OwnerFinanceDto } from "./types";

interface FinanceTabProps {
  ownerId: string;
  venueId: string;
  venueSlug: string;
}

const PAGE_SIZE = 25;

export function FinanceTab({ ownerId, venueId, venueSlug }: FinanceTabProps) {
  const [data, setData] = useState<OwnerFinanceDto | null>(null);
  const [view, setView] = useState<
    "ledger" | "commission" | "settlements" | "refunds"
  >("ledger");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFinance = useCallback(async () => {
    if (!ownerId || !venueId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ownerId,
        venueId,
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      const res = await fetch(`/api/owner/finance?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Could not load financial records.");
      }
      setData(json as OwnerFinanceDto);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading finance.");
    } finally {
      setLoading(false);
    }
  }, [ownerId, venueId, offset]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadFinance();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadFinance]);

  function exportCurrentCsv() {
    if (!data) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (view === "ledger") {
      downloadCsvFile(
        `${venueSlug}-financial-ledger-${dateStamp}.csv`,
        ["Date", "Type", "Direction", "Amount (INR)", "Reference", "Actor", "Reason"],
        data.ledger.map((l) => [
          l.createdAt,
          l.entryType,
          l.direction,
          (l.amountPaise / 100).toFixed(2),
          l.referenceId ?? "",
          l.actorType,
          l.reason,
        ])
      );
      return;
    }
    if (view === "commission") {
      downloadCsvFile(
        `${venueSlug}-commission-ledger-${dateStamp}.csv`,
        ["Date", "Type", "Rate (bps)", "Base (INR)", "Amount (INR)", "Reason"],
        data.commissionLedger.map((c) => [
          c.createdAt,
          c.entryType,
          c.rateBps,
          (c.baseAmountPaise / 100).toFixed(2),
          (c.amountPaise / 100).toFixed(2),
          c.reason,
        ])
      );
      return;
    }
    if (view === "settlements") {
      downloadCsvFile(
        `${venueSlug}-settlements-${dateStamp}.csv`,
        ["Date", "Amount (INR)", "Note", "Recorded By"],
        data.settlements.map((s) => [
          s.createdAt,
          (Math.abs(s.amountPaise) / 100).toFixed(2),
          s.reason,
          s.actorType,
        ])
      );
      return;
    }
    downloadCsvFile(
      `${venueSlug}-refund-attempts-${dateStamp}.csv`,
      ["Date", "Booking Code", "Refund ID", "Amount (INR)", "Status", "Attempts", "Reason", "Last Error"],
      data.refundAttempts.map((r) => [
        r.createdAt,
        r.bookingCode,
        r.refundId,
        (r.amountPaise / 100).toFixed(2),
        r.status,
        r.attempts,
        r.reason,
        r.lastError ?? "",
      ])
    );
  }

  const activeTotal = data
    ? view === "ledger"
      ? data.pagination.ledgerTotal
      : view === "commission"
        ? data.pagination.commissionLedgerTotal
        : view === "refunds"
          ? data.pagination.refundAttemptsTotal
          : data.settlements.length
    : 0;
  const activeLength = data
    ? view === "ledger"
      ? data.ledger.length
      : view === "commission"
        ? data.commissionLedger.length
        : view === "refunds"
          ? data.refundAttempts.length
          : data.settlements.length
    : 0;
  const hasMore = view !== "settlements" && offset + activeLength < activeTotal;

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {data && (
        <section className="grid gap-4 sm:grid-cols-4">
          {[
            ["Accrued Commission (2%)", data.commissionBalance.accruedPaise],
            ["Adjustments", data.commissionBalance.adjustmentsPaise],
            ["Settled", data.commissionBalance.settledPaise],
            ["Balance Due", data.commissionBalance.balanceDuePaise],
          ].map(([label, amount]) => (
            <div
              key={label as string}
              className="rounded-2xl border border-slate-200 bg-white p-4"
            >
              <p className="text-xs font-medium text-slate-500">{label as string}</p>
              <p className="mt-1 font-display text-xl font-extrabold tabular-nums text-[#0F172A]">
                {formatPaiseInr(amount as number)}
              </p>
            </div>
          ))}
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ledger", "Financial Ledger"],
                ["commission", "Commission Ledger"],
                ["settlements", "Settlements"],
                ["refunds", "Refund Attempts"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setOffset(0);
                  setView(id);
                }}
                className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  view === id
                    ? "bg-[#0F172A] text-[#A3E635]"
                    : "border border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void loadFinance()}
              aria-label="Refresh finance records"
              className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              disabled={!data || activeLength === 0}
              onClick={exportCurrentCsv}
              title="Exports only the currently loaded page of records"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-3.5 py-1.5 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" /> Export Page CSV
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          {view === "ledger" && (
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Entry Type</th>
                  <th className="py-2 pr-3">Dir</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Ref</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.ledger ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">
                      {new Date(row.createdAt).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F172A]">
                      {row.entryType}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.direction === "CREDIT"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {row.direction}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums">
                      {formatPaiseInr(row.amountPaise)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-500">
                      {row.referenceId || "—"}
                    </td>
                    <td className="py-2.5 text-slate-700">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {view === "commission" && (
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3 text-right">Base</th>
                  <th className="py-2 pr-3 text-right">Commission</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.commissionLedger ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">
                      {new Date(row.createdAt).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#0F172A]">
                      {row.entryType}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatPaiseInr(row.baseAmountPaise)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums">
                      {formatPaiseInr(row.amountPaise)}
                    </td>
                    <td className="py-2.5 text-slate-700">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {view === "settlements" && (
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2">Reference Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.settlements ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">
                      {new Date(row.createdAt).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums text-emerald-700">
                      {formatPaiseInr(Math.abs(row.amountPaise))}
                    </td>
                    <td className="py-2.5 text-slate-700">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {view === "refunds" && (
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Booking</th>
                  <th className="py-2 pr-3">Refund ID</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Attempts</th>
                  <th className="py-2">Reason / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.refundAttempts ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold text-[#0F172A]">
                      {row.bookingCode}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                      {row.refundId}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-bold tabular-nums">
                      {formatPaiseInr(row.amountPaise)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          row.status === "SUCCEEDED"
                            ? "bg-emerald-100 text-emerald-800"
                            : row.status === "FAILED"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {row.attempts}
                    </td>
                    <td className="py-2.5 text-slate-700">
                      <p>{row.reason}</p>
                      {row.lastError && (
                        <p className="mt-0.5 text-[11px] text-rose-700">
                          {row.lastError}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {!loading && activeLength === 0 && (
            <p className="py-8 text-center text-sm text-slate-500">
              No records in this section yet.
            </p>
          )}
        </div>

        {view !== "settlements" && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              Showing {activeTotal === 0 ? 0 : offset + 1}–
              {Math.min(offset + activeLength, activeTotal)} of {activeTotal}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={offset === 0 || loading}
                onClick={() => setOffset((p) => Math.max(0, p - PAGE_SIZE))}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={!hasMore || loading}
                onClick={() => setOffset((p) => p + PAGE_SIZE)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
