import { eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  commissionLedger,
  financialLedger,
  marketplaceBookings,
  owners,
  refundAttempts,
} from "@/db/schema";
import { computeCommissionPaise } from "@/lib/marketplace/pricing";

export interface ReconciliationIssue {
  code:
    | "COMMISSION_MISMATCH"
    | "CANCELLED_BOOKING_HAS_COMMISSION"
    | "MISSING_COLLECTION_LEDGER"
    | "REFUND_ATTEMPT_FAILED"
    | "ORPHANED_REFUND_PENDING";
  bookingId: string;
  bookingCode?: string;
  expectedPaise?: number;
  actualPaise?: number;
  detail: string;
}

export interface ReconciliationReport {
  checkedBookings: number;
  checkedRefundAttempts: number;
  issueCount: number;
  ok: boolean;
  issues: ReconciliationIssue[];
  generatedAt: string;
}

const CANCELLED_STATUSES = new Set([
  "REJECTED",
  "APPROVAL_EXPIRED",
  "CANCELLED_BY_CUSTOMER",
  "AUTO_CANCELLED_NO_CONFIRM",
  "CANCELLED_BY_VENUE",
  "NO_SHOW",
  "PAYMENT_FAILED",
]);

/**
 * Safe, read-only, idempotent ledger reconciliation verifier.
 * - Never mutates balances or booking states.
 * - Verifies BR-01 (2% default / owner.commissionRateBps on total collected =
 *   paid online reservation fee + actualCollectedPaise at venue, Math.round).
 * - Verifies 0% commission accrued on cancelled bookings (unless manually adjusted).
 * - Flags missing collection ledger entries, failed refunds, and stalled REFUND_PENDING.
 */
export async function reconcileLedgers(
  db: AppDb
): Promise<ReconciliationReport> {
  const bookings = await db.select().from(marketplaceBookings);
  const allOwners = await db.select().from(owners);
  const allFinancial = await db.select().from(financialLedger);
  const allCommission = await db.select().from(commissionLedger);
  const allRefunds = await db.select().from(refundAttempts);

  const ownerRateById = new Map(allOwners.map((o) => [o.id, o.commissionRateBps]));
  const financialByBooking = new Map<string, typeof allFinancial>();
  for (const row of allFinancial) {
    const arr = financialByBooking.get(row.bookingId) ?? [];
    arr.push(row);
    financialByBooking.set(row.bookingId, arr);
  }
  const commissionByBooking = new Map<string, typeof allCommission>();
  for (const row of allCommission) {
    if (!row.bookingId) continue;
    const arr = commissionByBooking.get(row.bookingId) ?? [];
    arr.push(row);
    commissionByBooking.set(row.bookingId, arr);
  }
  const refundsByBooking = new Map<string, typeof allRefunds>();
  for (const row of allRefunds) {
    const arr = refundsByBooking.get(row.bookingId) ?? [];
    arr.push(row);
    refundsByBooking.set(row.bookingId, arr);
  }

  const issues: ReconciliationIssue[] = [];

  for (const b of bookings) {
    const fin = financialByBooking.get(b.id) ?? [];
    const comm = commissionByBooking.get(b.id) ?? [];
    const accruals = comm.filter((c) => c.entryType === "ACCRUAL");
    const rateBps =
      (fin[0]?.ownerId ? ownerRateById.get(fin[0].ownerId) : undefined) ?? 200;

    if (b.status === "COMPLETED") {
      const hasCollection = fin.some((f) => f.entryType === "COLLECTION_RECORDED");
      if (!hasCollection) {
        issues.push({
          code: "MISSING_COLLECTION_LEDGER",
          bookingId: b.id,
          bookingCode: b.bookingCode,
          detail: "Completed booking has no COLLECTION_RECORDED ledger entry.",
        });
      }

      const feeDeducted =
        b.reservationFeeStatus === "PAID" ? b.reservationFeePaise : 0;
      const totalCollectedPaise =
        feeDeducted + (b.actualCollectedPaise ?? 0);
      const expectedComm = computeCommissionPaise(totalCollectedPaise, rateBps);
      const actualComm = accruals.reduce((sum, c) => sum + c.amountPaise, 0);

      if (actualComm !== expectedComm) {
        issues.push({
          code: "COMMISSION_MISMATCH",
          bookingId: b.id,
          bookingCode: b.bookingCode,
          expectedPaise: expectedComm,
          actualPaise: actualComm,
          detail: `Expected ${expectedComm} paise (${rateBps} bps on ${totalCollectedPaise}), found ${actualComm} paise.`,
        });
      }
    }

    if (CANCELLED_STATUSES.has(b.status) && accruals.length > 0) {
      const netAccrued = comm.reduce(
        (sum, c) =>
          c.entryType === "SETTLEMENT_RECEIVED" ? sum : sum + c.amountPaise,
        0
      );
      if (netAccrued > 0) {
        issues.push({
          code: "CANCELLED_BOOKING_HAS_COMMISSION",
          bookingId: b.id,
          bookingCode: b.bookingCode,
          actualPaise: netAccrued,
          detail: `Cancelled booking (${b.status}) has positive net commission accrual.`,
        });
      }
    }

    if (b.reservationFeeStatus === "REFUND_PENDING") {
      const refs = refundsByBooking.get(b.id) ?? [];
      const hasRefundIntent = fin.some((f) =>
        String(f.entryType).includes("REFUND")
      );
      if (refs.length === 0 && !hasRefundIntent) {
        issues.push({
          code: "ORPHANED_REFUND_PENDING",
          bookingId: b.id,
          bookingCode: b.bookingCode,
          detail: "Booking is REFUND_PENDING with neither refund_attempts nor refund ledger entry.",
        });
      }
    }
  }

  for (const r of allRefunds) {
    if (r.status === "FAILED" && r.attempts >= 5) {
      issues.push({
        code: "REFUND_ATTEMPT_FAILED",
        bookingId: r.bookingId,
        expectedPaise: r.amountPaise,
        detail: `Refund ${r.refundId} exhausted ${r.attempts} attempts: ${r.lastError ?? "unknown error"}`,
      });
    }
  }

  return {
    checkedBookings: bookings.length,
    checkedRefundAttempts: allRefunds.length,
    issueCount: issues.length,
    ok: issues.length === 0,
    issues,
    generatedAt: new Date().toISOString(),
  };
}

// Keep unused eq import clean? Removed via CLI entrypoint below using direct lookup only when invoked.
export { eq };

async function main() {
  const { getDbRuntime } = await import("@/db");
  const runtime = await getDbRuntime();
  try {
    const report = await reconcileLedgers(runtime.db);
    if (process.argv.includes("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `[RECONCILE] bookings=${report.checkedBookings} refunds=${report.checkedRefundAttempts} issues=${report.issueCount} ok=${report.ok}`
      );
      for (const issue of report.issues) {
        console.log(
          `  - [${issue.code}] booking=${issue.bookingCode ?? issue.bookingId}: ${issue.detail}`
        );
      }
    }
    if (!report.ok) process.exitCode = 1;
  } finally {
    await runtime.close();
  }
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("reconcile-ledger.ts")
) {
  main().catch((err) => {
    console.error("[RECONCILE] failed:", err);
    process.exit(1);
  });
}
