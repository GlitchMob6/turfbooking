export type OwnerPortalTab =
  | "overview"
  | "bookings"
  | "venue"
  | "schedules"
  | "pricing"
  | "team"
  | "finance";

export interface OwnerVenueListItem {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  city: string;
  locality: string;
  status: "ACTIVE" | "PAUSED" | "INACTIVE";
  timezone: string;
  approvalDeadlineMinutes: number;
  slotStepMinutes: number;
  minBookingMinutes: number;
  maxBookingMinutes: number;
  reservationFeeMode: "MANDATORY" | "OPTIONAL" | "NONE";
  canViewOwnerFinance?: boolean;
}

export interface CancelPolicyTier {
  minHoursBefore: number;
  refundPercent: number;
}

export interface VenueDetailDto {
  id: string;
  ownerId: string;
  slug: string;
  name: string;
  description: string;
  address: string;
  city: string;
  locality: string;
  googleMapsUrl: string | null;
  lat: string | null;
  lng: string | null;
  timezone: string;
  supportPhone: string;
  photos: string[];
  amenities: string[];
  status: "ACTIVE" | "PAUSED" | "INACTIVE";
  advanceBookingDays: number;
  slotStepMinutes: number;
  minBookingMinutes: number;
  maxBookingMinutes: number;
  lateArrivalGraceMinutes: number;
  approvalDeadlineMinutes: number;
  reservationFeeMode: "MANDATORY" | "OPTIONAL" | "NONE";
  cancelPolicyJson: CancelPolicyTier[];
}

export interface VenueReadinessDto {
  resourceCount: number;
  packageCount: number;
  scheduleCount: number;
  pricingRuleCount: number;
  readyToPublish: boolean;
  missing: string[];
}

export interface ResourceDto {
  id: string;
  venueId: string;
  code: string;
  name: string;
  resourceType: string;
  surfaceType: string;
  dimensions: string;
  amenities: string[];
  isActive: boolean;
  sortOrder: number;
}

export interface PackageDto {
  id: string;
  venueId: string;
  code: string;
  name: string;
  description: string;
  isWholeVenue: boolean;
  bundleMultiplier: string;
  isActive: boolean;
  sortOrder: number;
  resourceIds: string[];
}

export interface ScheduleDto {
  id: string;
  venueId: string;
  dayOfWeek: number | null;
  openMinuteOfDay: number;
  totalOperatingMinutes: number;
  isClosed: boolean;
}

export interface HolidayDto {
  id: string;
  venueId: string;
  holidayDate: string;
  reason: string;
  isFullDay: boolean;
  startAt: string | null;
  endAt: string | null;
}

export interface PricingRuleDto {
  id: string;
  venueId: string;
  resourceId: string | null;
  packageId: string | null;
  dayType: "WEEKDAY" | "WEEKEND";
  startMinute: number;
  endMinute: number;
  ratePerHourPaise: number;
  label: string;
  isPeak: boolean;
  isActive: boolean;
}

export interface PricingHistoryDto {
  id: string;
  venueId: string;
  pricingRuleId: string | null;
  actorRole: string;
  previousJson: Record<string, unknown> | null;
  newJson: Record<string, unknown>;
  reason: string;
  createdAt: string;
}

export interface TeamMemberDto {
  assignmentId: string;
  adminUserId: string;
  role: "OWNER" | "MANAGER" | "STAFF";
  permissions: string[];
  isActive: boolean;
  name: string;
  email: string;
}

export interface OwnerDashboardDto {
  generatedAt: string;
  scopeVenueIds: string[];
  venues: Array<{
    id: string;
    name: string;
    slug: string;
    city: string;
    status: string;
    timezone: string;
    pendingApprovalCount: number;
  }>;
  bookings: {
    totalCount: number;
    todayCount: number;
    pendingApprovalCount: number;
    expiredApprovalPendingCount: number;
    approvedCount: number;
    attendanceConfirmedCount: number;
    checkedInCount: number;
    completedCount: number;
    cancelledCount: number;
  };
  revenue: {
    grossBookingValuePaise: number;
    collectedOnlineFeesPaise: number;
    forfeitedFeesPaise: number;
    collectedAtVenuePaise: number;
    totalCollectedPaise: number;
    pendingCollectionPaise: number;
    pendingRefundsPaise: number;
    pendingRefundCount: number;
  } | null;
  disputes: {
    openCount: number;
  };
  commissionBalance: CommissionBalanceDto | null;
}

export interface OwnerBookingRow {
  id: string;
  bookingCode: string;
  venueId: string;
  packageId: string;
  packageName: string | null;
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
  hasReceipt: boolean;
  receiptAckStatus: "PENDING" | "ACKNOWLEDGED" | "DISPUTED" | null;
  hasOpenDispute: boolean;
  isApprovalExpired: boolean;
  cancelledReason: string | null;
  rejectedReason: string | null;
}

export interface CommissionBalanceDto {
  ownerId: string;
  accruedPaise: number;
  adjustmentsPaise: number;
  settledPaise: number;
  balanceDuePaise: number;
}

export interface FinancialLedgerDto {
  id: string;
  bookingId: string;
  venueId: string;
  entryType: string;
  direction: "CREDIT" | "DEBIT";
  amountPaise: number;
  referenceId: string | null;
  reason: string;
  actorType: string;
  createdAt: string;
}

export interface CommissionLedgerDto {
  id: string;
  venueId: string | null;
  bookingId: string | null;
  entryType: string;
  rateBps: number;
  baseAmountPaise: number;
  amountPaise: number;
  reason: string;
  actorType: string;
  createdAt: string;
}

export interface RefundAttemptDto {
  id: string;
  refundId: string;
  bookingId: string;
  bookingCode: string;
  venueId: string;
  orderId: string | null;
  cfRefundId: string | null;
  amountPaise: number;
  currency: string;
  reason: string;
  status: "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED";
  attempts: number;
  lastError: string | null;
  nextRetryAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface OwnerFinanceDto {
  commissionBalance: CommissionBalanceDto;
  ledger: FinancialLedgerDto[];
  commissionLedger: CommissionLedgerDto[];
  settlements: CommissionLedgerDto[];
  refundAttempts: RefundAttemptDto[];
  pagination: {
    limit: number;
    offset: number;
    ledgerTotal: number;
    commissionLedgerTotal: number;
    refundAttemptsTotal: number;
  };
}

export interface AssignedVenuePermission {
  venueId: string | null;
  permissions?: unknown;
}

export interface OwnerPortalPermissions {
  canApprove: boolean;
  canManageBookings: boolean;
  canCheckIn: boolean;
  canCollect: boolean;
  canMarkNoShow: boolean;
  canManageVenue: boolean;
  canManageSchedules: boolean;
  canManagePricing: boolean;
  canViewTeam: boolean;
  canViewFinance: boolean;
  isSuperAdmin: boolean;
  isOwner: boolean;
}
