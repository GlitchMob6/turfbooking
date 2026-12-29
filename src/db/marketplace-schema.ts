import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { adminUsers, bookings, grounds, turfs, users } from "./schema";

export type MarketplaceRole =
  | "CUSTOMER"
  | "OWNER"
  | "MANAGER"
  | "STAFF"
  | "SUPER_ADMIN";

export type MarketplaceBookingStatus =
  | "PENDING_PAYMENT"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "ATTENDANCE_CONFIRMED"
  | "CHECKED_IN"
  | "COMPLETED"
  | "REJECTED"
  | "APPROVAL_EXPIRED"
  | "CANCELLED_BY_CUSTOMER"
  | "AUTO_CANCELLED_NO_CONFIRM"
  | "CANCELLED_BY_VENUE"
  | "NO_SHOW"
  | "PAYMENT_FAILED";

export type ReservationFeeMode = "MANDATORY" | "OPTIONAL" | "NONE";

export type ReservationFeeStatus =
  | "NOT_REQUIRED"
  | "OPTIONAL_UNPAID"
  | "PENDING"
  | "PAID"
  | "FORFEITED"
  | "REFUND_PENDING"
  | "PARTIAL_REFUND"
  | "REFUNDED"
  | "FAILED";

export type CollectionStatus =
  | "NOT_DUE"
  | "DUE"
  | "COLLECTED"
  | "COLLECTED_VARIANCE"
  | "DISPUTED"
  | "RESOLVED";

export type CollectionMethod = "CASH" | "UPI" | "CARD" | "OTHER";

export type DisputeStatus =
  | "NONE"
  | "OPEN"
  | "UNDER_REVIEW"
  | "RESOLVED_NO_ADJUSTMENT"
  | "RESOLVED_ADJUSTED";

export interface CancelPolicyTier {
  minHoursBefore: number;
  refundPercent: number;
}

export interface ReservationFeeConfig {
  type: "FLAT" | "PERCENT";
  flatPaise?: number;
  percentBps?: number;
  slotOverrides?: Array<{
    startMinute: number;
    endMinute: number;
    flatPaise: number;
  }>;
}

export const sports = pgTable(
  "sports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sports_slug_uidx").on(t.slug)]
);

export const owners = pgTable(
  "owners",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id),
    businessName: text("business_name").notNull(),
    legalName: text("legal_name"),
    status: text("status")
      .$type<"ACTIVE" | "SUSPENDED" | "INACTIVE">()
      .notNull()
      .default("ACTIVE"),
    commissionRateBps: integer("commission_rate_bps").notNull().default(200), // 2.00%
    cancelledCommissionBps: integer("cancelled_commission_bps").notNull().default(0), // 0%
    subscriptionPlanId: text("subscription_plan_id"),
    createdBySuperAdminId: uuid("created_by_super_admin_id").references(
      () => adminUsers.id
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("owners_admin_user_idx").on(t.adminUserId),
    index("owners_status_idx").on(t.status),
  ]
);

export const venues = pgTable(
  "venues",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    locality: text("locality").notNull().default(""),
    googleMapsUrl: text("google_maps_url"),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lng: numeric("lng", { precision: 9, scale: 6 }),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    supportPhone: text("support_phone").notNull().default(""),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
    ratingAvg: numeric("rating_avg", { precision: 3, scale: 2 }).notNull().default("0.00"),
    ratingCount: integer("rating_count").notNull().default(0),
    status: text("status")
      .$type<"ACTIVE" | "PAUSED" | "INACTIVE">()
      .notNull()
      .default("ACTIVE"),
    advanceBookingDays: integer("advance_booking_days").notNull().default(7),
    slotStepMinutes: integer("slot_step_minutes").notNull().default(30),
    minBookingMinutes: integer("min_booking_minutes").notNull().default(60),
    maxBookingMinutes: integer("max_booking_minutes").notNull().default(360),
    lateArrivalGraceMinutes: integer("late_arrival_grace_minutes").notNull().default(15),
    approvalDeadlineMinutes: integer("approval_deadline_minutes").notNull().default(15),
    reservationFeeMode: text("reservation_fee_mode")
      .$type<ReservationFeeMode>()
      .notNull()
      .default("OPTIONAL"),
    reservationFeeConfig: jsonb("reservation_fee_config")
      .$type<ReservationFeeConfig>()
      .notNull()
      .default({ type: "FLAT", flatPaise: 0 }),
    cancelPolicyJson: jsonb("cancel_policy_json")
      .$type<CancelPolicyTier[]>()
      .notNull()
      .default([
        { minHoursBefore: 24, refundPercent: 100 },
        { minHoursBefore: 4, refundPercent: 50 },
        { minHoursBefore: 0, refundPercent: 0 },
      ]),
    legacyTurfId: uuid("legacy_turf_id").references(() => turfs.id),
    createdBySuperAdminId: uuid("created_by_super_admin_id").references(
      () => adminUsers.id
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("venues_slug_uidx").on(t.slug),
    uniqueIndex("venues_legacy_turf_uidx").on(t.legacyTurfId),
    index("venues_owner_idx").on(t.ownerId),
    index("venues_city_status_idx").on(t.city, t.status),
  ]
);

export const resources = pgTable(
  "resources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    sportId: uuid("sport_id")
      .notNull()
      .references(() => sports.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    resourceType: text("resource_type").notNull().default("GROUND"),
    surfaceType: text("surface_type").notNull().default(""),
    dimensions: text("dimensions").notNull().default(""),
    amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    legacyGroundId: uuid("legacy_ground_id").references(() => grounds.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("resources_venue_code_uidx").on(t.venueId, t.code),
    uniqueIndex("resources_legacy_ground_uidx").on(t.legacyGroundId),
    index("resources_venue_active_idx").on(t.venueId, t.isActive),
  ]
);

export const packages = pgTable(
  "packages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    isWholeVenue: boolean("is_whole_venue").notNull().default(false),
    bundleMultiplier: numeric("bundle_multiplier", { precision: 4, scale: 2 })
      .notNull()
      .default("1.00"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("packages_venue_code_uidx").on(t.venueId, t.code),
    index("packages_venue_active_idx").on(t.venueId, t.isActive),
  ]
);

export const packageResources = pgTable(
  "package_resources",
  {
    packageId: uuid("package_id")
      .notNull()
      .references(() => packages.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.packageId, t.resourceId] }),
    index("package_resources_resource_idx").on(t.resourceId),
  ]
);

export const venueSchedules = pgTable(
  "venue_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    dayOfWeek: integer("day_of_week"), // 0=Sun..6=Sat, null=default all days
    openMinuteOfDay: integer("open_minute_of_day").notNull().default(330),
    totalOperatingMinutes: integer("total_operating_minutes").notNull().default(1200),
    isClosed: boolean("is_closed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("venue_schedules_venue_idx").on(t.venueId, t.dayOfWeek)]
);

export const venueHolidays = pgTable(
  "venue_holidays",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    holidayDate: date("holiday_date").notNull(),
    reason: text("reason").notNull().default("Holiday / Closed"),
    isFullDay: boolean("is_full_day").notNull().default(true),
    startAt: timestamp("start_at", { withTimezone: true }),
    endAt: timestamp("end_at", { withTimezone: true }),
    createdByAdminId: uuid("created_by_admin_id").references(() => adminUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("venue_holidays_venue_date_idx").on(t.venueId, t.holidayDate)]
);

export const venuePricingRules = pgTable(
  "venue_pricing_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").references(() => resources.id, {
      onDelete: "cascade",
    }),
    packageId: uuid("package_id").references(() => packages.id, {
      onDelete: "cascade",
    }),
    dayType: text("day_type").$type<"WEEKDAY" | "WEEKEND">().notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    ratePerHourPaise: integer("rate_per_hour_paise").notNull(),
    label: text("label").notNull(),
    isPeak: boolean("is_peak").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("venue_pricing_rules_venue_idx").on(t.venueId, t.dayType)]
);

export const pricingHistory = pgTable(
  "pricing_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    pricingRuleId: uuid("pricing_rule_id"),
    actorAdminId: uuid("actor_admin_id").references(() => adminUsers.id),
    actorRole: text("actor_role").notNull(),
    previousJson: jsonb("previous_json"),
    newJson: jsonb("new_json").notNull(),
    reason: text("reason").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("pricing_history_venue_idx").on(t.venueId, t.createdAt)]
);

export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "cascade" }),
    venueId: uuid("venue_id").references(() => venues.id, { onDelete: "cascade" }),
    role: text("role").$type<"OWNER" | "MANAGER" | "STAFF">().notNull(),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    assignedByAdminId: uuid("assigned_by_admin_id").references(() => adminUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("role_assignments_admin_idx").on(t.adminUserId, t.isActive),
    index("role_assignments_venue_idx").on(t.venueId, t.role, t.isActive),
    index("role_assignments_owner_idx").on(t.ownerId, t.isActive),
  ]
);

export const platformPolicies = pgTable("platform_policies", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  description: text("description").notNull().default(""),
  updatedByAdminId: uuid("updated_by_admin_id").references(() => adminUsers.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const marketplaceBookings = pgTable(
  "marketplace_bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingCode: text("booking_code").notNull(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    packageId: uuid("package_id")
      .notNull()
      .references(() => packages.id),
    customerId: uuid("customer_id").references(() => users.id),
    createdByAdminId: uuid("created_by_admin_id").references(() => adminUsers.id),
    source: text("source")
      .$type<"ONLINE" | "OFFLINE" | "BLOCK">()
      .notNull()
      .default("ONLINE"),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull().default(""),
    venueTimezone: text("venue_timezone").notNull().default("Asia/Kolkata"),
    businessDate: date("business_date").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    status: text("status")
      .$type<MarketplaceBookingStatus>()
      .notNull()
      .default("PENDING_APPROVAL"),
    checkoutExpiresAt: timestamp("checkout_expires_at", { withTimezone: true }),
    approvalDeadlineAt: timestamp("approval_deadline_at", { withTimezone: true }),
    approvalRemindedAt: timestamp("approval_reminded_at", { withTimezone: true }),
    approvedByAdminId: uuid("approved_by_admin_id").references(() => adminUsers.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedReason: text("rejected_reason"),
    skipAttendanceReminders: boolean("skip_attendance_reminders")
      .notNull()
      .default(false),
    attendanceReminded30mAt: timestamp("attendance_reminded_30m_at", {
      withTimezone: true,
    }),
    attendanceReminded10mAt: timestamp("attendance_reminded_10m_at", {
      withTimezone: true,
    }),
    attendanceConfirmedAt: timestamp("attendance_confirmed_at", {
      withTimezone: true,
    }),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    checkedInByAdminId: uuid("checked_in_by_admin_id").references(() => adminUsers.id),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    noShowAt: timestamp("no_show_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledReason: text("cancelled_reason"),
    subtotalPaise: integer("subtotal_paise").notNull().default(0),
    discountPaise: integer("discount_paise").notNull().default(0),
    totalPaise: integer("total_paise").notNull().default(0),
    reservationFeeMode: text("reservation_fee_mode")
      .$type<ReservationFeeMode>()
      .notNull()
      .default("NONE"),
    reservationFeeStatus: text("reservation_fee_status")
      .$type<ReservationFeeStatus>()
      .notNull()
      .default("NOT_REQUIRED"),
    reservationFeePaise: integer("reservation_fee_paise").notNull().default(0),
    remainingDuePaise: integer("remaining_due_paise").notNull().default(0),
    actualCollectedPaise: integer("actual_collected_paise"),
    collectionStatus: text("collection_status")
      .$type<CollectionStatus>()
      .notNull()
      .default("NOT_DUE"),
    collectionMethod: text("collection_method").$type<CollectionMethod>(),
    varianceReason: text("variance_reason"),
    collectedByAdminId: uuid("collected_by_admin_id").references(() => adminUsers.id),
    disputeStatus: text("dispute_status")
      .$type<DisputeStatus>()
      .notNull()
      .default("NONE"),
    priceBreakdown: jsonb("price_breakdown"),
    idempotencyKey: text("idempotency_key"),
    notes: text("notes"),
    legacyBookingId: uuid("legacy_booking_id").references(() => bookings.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mkt_bookings_code_uidx").on(t.bookingCode),
    uniqueIndex("mkt_bookings_idempotency_uidx").on(t.idempotencyKey),
    index("mkt_bookings_venue_date_idx").on(t.venueId, t.businessDate, t.status),
    index("mkt_bookings_customer_idx").on(t.customerId, t.createdAt),
    index("mkt_bookings_approval_deadline_idx").on(t.status, t.approvalDeadlineAt),
  ]
);

/**
 * Concurrency Guard Table for the multi-vendor marketplace.
 * Every booking expands its package into underlying physical resources here.
 */
export const resourceAllocations = pgTable(
  "resource_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => marketplaceBookings.id, { onDelete: "cascade" }),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("resource_allocations_range_idx").on(t.resourceId, t.startAt, t.endAt),
    index("resource_allocations_booking_idx").on(t.bookingId),
    index("resource_allocations_venue_idx").on(t.venueId, t.isActive),
  ]
);

export const changeRequests = pgTable(
  "change_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    venueId: uuid("venue_id").references(() => venues.id),
    requestedByAdminId: uuid("requested_by_admin_id")
      .notNull()
      .references(() => adminUsers.id),
    type: text("type").notNull(),
    payloadJson: jsonb("payload_json").notNull(),
    status: text("status")
      .$type<"PENDING" | "APPROVED" | "REJECTED">()
      .notNull()
      .default("PENDING"),
    reviewNote: text("review_note"),
    reviewedBySuperAdminId: uuid("reviewed_by_super_admin_id").references(
      () => adminUsers.id
    ),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("change_requests_status_idx").on(t.status, t.createdAt)]
);

export const financialLedger = pgTable(
  "financial_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => marketplaceBookings.id),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    entryType: text("entry_type").notNull(),
    direction: text("direction").$type<"CREDIT" | "DEBIT">().notNull(),
    amountPaise: integer("amount_paise").notNull(),
    referenceId: text("reference_id"),
    reason: text("reason").notNull().default(""),
    actorType: text("actor_type")
      .$type<"CUSTOMER" | "OWNER" | "MANAGER" | "STAFF" | "SUPER_ADMIN" | "SYSTEM">()
      .notNull(),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("financial_ledger_booking_idx").on(t.bookingId, t.createdAt),
    index("financial_ledger_owner_idx").on(t.ownerId, t.createdAt),
  ]
);

export const commissionLedger = pgTable(
  "commission_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    venueId: uuid("venue_id").references(() => venues.id),
    bookingId: uuid("booking_id").references(() => marketplaceBookings.id),
    entryType: text("entry_type")
      .$type<"ACCRUAL" | "CANCELLATION_ADJUSTMENT" | "DISPUTE_ADJUSTMENT" | "SETTLEMENT_RECEIVED">()
      .notNull(),
    rateBps: integer("rate_bps").notNull().default(200),
    baseAmountPaise: integer("base_amount_paise").notNull().default(0),
    amountPaise: integer("amount_paise").notNull(),
    reason: text("reason").notNull().default(""),
    actorType: text("actor_type")
      .$type<"OWNER" | "MANAGER" | "STAFF" | "SUPER_ADMIN" | "SYSTEM">()
      .notNull(),
    actorId: uuid("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("commission_ledger_owner_idx").on(t.ownerId, t.createdAt),
    index("commission_ledger_booking_idx").on(t.bookingId),
  ]
);

export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => marketplaceBookings.id),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    bookingCode: text("booking_code").notNull(),
    totalPaise: integer("total_paise").notNull(),
    reservationFeePaise: integer("reservation_fee_paise").notNull().default(0),
    remainingDuePaise: integer("remaining_due_paise").notNull(),
    actualCollectedPaise: integer("actual_collected_paise").notNull(),
    collectionMethod: text("collection_method").$type<CollectionMethod>().notNull(),
    variancePaise: integer("variance_paise").notNull().default(0),
    varianceReason: text("variance_reason"),
    customerAckStatus: text("customer_ack_status")
      .$type<"PENDING" | "ACKNOWLEDGED" | "DISPUTED">()
      .notNull()
      .default("PENDING"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("receipts_booking_uidx").on(t.bookingId)]
);

export const disputes = pgTable(
  "disputes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => marketplaceBookings.id),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id),
    category: text("category").notNull(),
    description: text("description").notNull(),
    status: text("status").$type<DisputeStatus>().notNull().default("OPEN"),
    resolutionNote: text("resolution_note"),
    resolvedBySuperAdminId: uuid("resolved_by_super_admin_id").references(
      () => adminUsers.id
    ),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("disputes_status_idx").on(t.status, t.createdAt),
    index("disputes_owner_idx").on(t.ownerId, t.status),
  ]
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => marketplaceBookings.id),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id),
    rating: integer("rating").notNull(),
    comment: text("comment").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reviews_booking_uidx").on(t.bookingId),
    index("reviews_venue_idx").on(t.venueId, t.createdAt),
  ]
);

export const deviceTokens = pgTable(
  "device_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subjectType: text("subject_type").$type<"USER" | "ADMIN">().notNull(),
    subjectId: uuid("subject_id").notNull(),
    fcmToken: text("fcm_token").notNull(),
    platform: text("platform").notNull().default("android"),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("device_tokens_fcm_uidx").on(t.fcmToken),
    index("device_tokens_subject_idx").on(t.subjectType, t.subjectId),
  ]
);
