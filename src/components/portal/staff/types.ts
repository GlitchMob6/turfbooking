import type {
  CollectionMethod,
  CollectionStatus,
  DisputeStatus,
  MarketplaceBookingStatus,
  ReservationFeeMode,
  ReservationFeeStatus,
} from "@/db/schema";

export type StaffCollectionMethod = CollectionMethod;
export type StaffBookingStatus = MarketplaceBookingStatus;
export type StaffStatusFilter = "ALL" | StaffBookingStatus;

export interface StaffAssignedVenue {
  venueId: string | null;
  venueName: string;
  venueTimezone: string;
  permissions?: unknown;
}

export interface StaffMeResponse {
  user: {
    id: string;
    role: string;
    email: string;
    name: string;
    assignedVenues: StaffAssignedVenue[];
  };
}

export interface StaffVenuePermissions {
  canViewBookings: boolean;
  canApprove: boolean;
  canManageBookings: boolean;
  canCheckIn: boolean;
  canCollect: boolean;
  canMarkNoShow: boolean;
  canCreateOffline: boolean;
}

export interface StaffBookingRow {
  id: string;
  bookingCode: string;
  venueId: string;
  packageId: string;
  packageName: string | null;
  source?: "ONLINE" | "OFFLINE" | "BLOCK";
  customerName: string;
  customerPhone: string;
  venueTimezone: string;
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: MarketplaceBookingStatus;
  totalPaise: number;
  reservationFeeMode?: ReservationFeeMode;
  reservationFeePaise: number;
  reservationFeeStatus: ReservationFeeStatus;
  remainingDuePaise: number;
  actualCollectedPaise: number | null;
  collectionStatus: CollectionStatus;
  collectionMethod: CollectionMethod | null;
  varianceReason: string | null;
  disputeStatus?: DisputeStatus;
  approvalDeadlineAt: string | null;
  approvedAt?: string | null;
  attendanceConfirmedAt?: string | null;
  checkedInAt: string | null;
  completedAt?: string | null;
  noShowAt?: string | null;
  cancelledAt?: string | null;
  cancelledReason?: string | null;
  rejectedReason?: string | null;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface StaffBookingsResponse {
  items: StaffBookingRow[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface StaffCheckInWindow {
  earliestAt: string;
  latestAt: string;
  earlyWindowMinutes: number;
  lateArrivalGraceMinutes: number;
  tooEarly: boolean;
  expired: boolean;
  alreadyCheckedIn: boolean;
  withinWindow: boolean;
  canCheckInNow: boolean;
}

export interface StaffLookupResult {
  booking: StaffBookingRow;
  packageName: string | null;
  venueTimezone: string;
  checkInWindow: StaffCheckInWindow;
  actions: {
    canCheckIn: boolean;
    canComplete: boolean;
    canMarkNoShow: boolean;
  };
}

export interface StaffOperationalCounts {
  total: number;
  pendingApproval: number;
  awaitingCheckIn: number;
  checkedIn: number;
  completed: number;
  noShowOrCancelled: number;
}

export type StaffBookingAction =
  | "approve"
  | "reject"
  | "check-in"
  | "complete"
  | "no-show";
