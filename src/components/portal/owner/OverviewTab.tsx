"use client";

import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarCheck2,
  Clock,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { formatPaiseInr } from "./ownerUtils";
import type { OwnerDashboardDto, OwnerPortalTab } from "./types";

interface OverviewTabProps {
  dashboard: OwnerDashboardDto | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigateTab: (tab: OwnerPortalTab) => void;
  canViewFinance: boolean;
}

export function OverviewTab({
  dashboard,
  loading,
  error,
  onRefresh,
  onNavigateTab,
  canViewFinance,
}: OverviewTabProps) {
  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        <p className="font-bold">Could not load dashboard metrics</p>
        <p className="mt-1">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-800"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  if (loading && !dashboard) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
          />
        ))}
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Select a venue to view live KPIs.
      </div>
    );
  }

  const { bookings, revenue, disputes, commissionBalance } = dashboard;
  const needsAttention =
    bookings.pendingApprovalCount > 0 ||
    bookings.expiredApprovalPendingCount > 0 ||
    disputes.openCount > 0;

  return (
    <div className="space-y-6">
      {needsAttention && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-950">
          <div className="flex flex-wrap items-center gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium">
              {bookings.pendingApprovalCount > 0 && (
                <span>
                  <strong>{bookings.pendingApprovalCount}</strong> awaiting manual approval
                </span>
              )}
              {bookings.expiredApprovalPendingCount > 0 && (
                <span className="text-rose-800">
                  <strong>{bookings.expiredApprovalPendingCount}</strong> expired approval window
                </span>
              )}
              {disputes.openCount > 0 && (
                <span className="text-rose-800">
                  <strong>{disputes.openCount}</strong> open dispute{disputes.openCount === 1 ? "" : "s"}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("bookings")}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
          >
            Open Bookings <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Operational Bookings KPIs */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-extrabold text-[#0F172A]">
            Booking Operations
          </h2>
          <span className="text-xs text-slate-500">
            Updated {new Date(dashboard.generatedAt).toLocaleTimeString("en-IN")}
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Today's Bookings"
            value={String(bookings.todayCount)}
            sub={`${bookings.totalCount} total recorded`}
            icon={<CalendarCheck2 className="h-4 w-4 text-[#4D7C0F]" />}
          />
          <KpiCard
            label="Pending Approval"
            value={String(bookings.pendingApprovalCount)}
            sub={
              bookings.expiredApprovalPendingCount > 0
                ? `${bookings.expiredApprovalPendingCount} expired (cannot approve)`
                : "Manual review required"
            }
            icon={<Clock className="h-4 w-4 text-sky-700" />}
            highlight={bookings.pendingApprovalCount > 0}
          />
          <KpiCard
            label="Active / Upcoming"
            value={String(
              bookings.approvedCount +
                bookings.attendanceConfirmedCount +
                bookings.checkedInCount
            )}
            sub={`${bookings.approvedCount} approved · ${bookings.attendanceConfirmedCount} confirmed · ${bookings.checkedInCount} checked in`}
            icon={<TrendingUp className="h-4 w-4 text-emerald-700" />}
          />
          <KpiCard
            label="Completed / Disputes"
            value={String(bookings.completedCount)}
            sub={`${bookings.cancelledCount} cancelled/no-show · ${disputes.openCount} open disputes`}
            icon={<ShieldAlert className="h-4 w-4 text-slate-700" />}
          />
        </div>
      </section>

      {/* Financial KPIs (Gross strictly separated from Collected) */}
      {revenue && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Revenue Breakdown (Gross vs Collected)
            </h2>
            {canViewFinance && (
              <button
                type="button"
                onClick={() => onNavigateTab("finance")}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#4D7C0F] hover:text-[#3F6212]"
              >
                View Ledger &amp; Exports <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Gross Booking Value"
              value={formatPaiseInr(revenue.grossBookingValuePaise)}
              sub="Quoted value of active & completed bookings"
              icon={<TrendingUp className="h-4 w-4 text-slate-700" />}
            />
            <KpiCard
              label="Total Collected"
              value={formatPaiseInr(revenue.totalCollectedPaise)}
              sub={`${formatPaiseInr(revenue.collectedOnlineFeesPaise)} online + ${formatPaiseInr(revenue.collectedAtVenuePaise)} at venue`}
              icon={<Banknote className="h-4 w-4 text-[#4D7C0F]" />}
            />
            <KpiCard
              label="Pending Collection"
              value={formatPaiseInr(revenue.pendingCollectionPaise)}
              sub="Remaining balance on approved/active play"
              icon={<Clock className="h-4 w-4 text-amber-700" />}
            />
            <KpiCard
              label="Pending Refunds"
              value={formatPaiseInr(revenue.pendingRefundsPaise)}
              sub={`${revenue.pendingRefundCount} queued · ${formatPaiseInr(revenue.forfeitedFeesPaise)} forfeited fees`}
              icon={<AlertTriangle className="h-4 w-4 text-rose-700" />}
            />
          </div>
        </section>
      )}

      {/* Commission Balance (Direct Owner / Super Admin only) */}
      {commissionBalance && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                Platform Commission Balance (2%)
              </h2>
              <p className="text-xs text-slate-500">
                Computed from append-only commission ledger entries.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab("finance")}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Open Finance
            </button>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-4">
            {[
              ["Accrued (2%)", commissionBalance.accruedPaise],
              ["Adjustments", commissionBalance.adjustmentsPaise],
              ["Settled", commissionBalance.settledPaise],
              ["Balance Due", commissionBalance.balanceDuePaise],
            ].map(([label, amount]) => (
              <div
                key={label as string}
                className="rounded-xl border border-slate-100 bg-slate-50 p-3.5"
              >
                <p className="text-xs font-medium text-slate-500">{label as string}</p>
                <p className="mt-1 text-lg font-extrabold tabular-nums text-[#0F172A]">
                  {formatPaiseInr(amount as number)}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  highlight = false,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-5 ${
        highlight
          ? "border-[#84CC16] bg-[#F7FEE7]"
          : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-600">{label}</p>
        {icon}
      </div>
      <p className="mt-2 font-display text-2xl font-extrabold tabular-nums text-[#0F172A]">
        {value}
      </p>
      <p className="mt-1 text-xs text-slate-500">{sub}</p>
    </div>
  );
}
