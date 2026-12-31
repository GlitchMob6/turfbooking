import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type AdminRole = "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
export type BookingSource = "ONLINE" | "OFFLINE" | "BLOCK";
export type BookingScope = "GROUND" | "FULL_TURF";
export type BookingStatus =
  | "HOLD"
  | "CONFIRMED"
  | "CHECKED_IN"
  | "COMPLETED"
  | "CANCELLED"
  | "EXPIRED"
  | "NO_SHOW";
export type PaymentMethod =
  | "RAZORPAY"
  | "PAY_AT_TURF"
  | "CASH"
  | "UPI"
  | "CARD"
  | "NONE";
export type PaymentStatus =
  | "UNPAID"
  | "PENDING"
  | "PAID"
  | "PARTIAL_REFUND"
  | "REFUNDED";
export type DayType = "WEEKDAY" | "WEEKEND";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    phoneE164: text("phone_e164"),
    email: text("email"),
    googleSub: text("google_sub"),
    avatarUrl: text("avatar_url"),
    authProvider: text("auth_provider")
      .$type<"PHONE_OTP" | "GOOGLE" | "BOTH">()
      .notNull()
      .default("PHONE_OTP"),
    username: text("username"),
    isBlocked: boolean("is_blocked").notNull().default(false),
    noShowCount: integer("no_show_count").notNull().default(0),
    warningCount: integer("warning_count").notNull().default(0),
    freeBookingRestrictedUntil: timestamp("free_booking_restricted_until", {
      withTimezone: true,
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("users_phone_e164_uidx").on(table.phoneE164),
    uniqueIndex("users_email_uidx").on(table.email),
    uniqueIndex("users_google_sub_uidx").on(table.googleSub),
  ]
);

export const adminUsers = pgTable(
  "admin_users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    phoneE164: text("phone_e164"),
    name: text("name").notNull(),
    role: text("role").$type<AdminRole>().notNull().default("STAFF"),
    passwordHash: text("password_hash").notNull(),
    totpSecret: text("totp_secret"),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("admin_users_email_uidx").on(table.email)]
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    purpose: text("purpose").$type<"INVITE" | "RESET">().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdByAdminId: uuid("created_by_admin_id").references(() => adminUsers.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_hash_uidx").on(table.tokenHash),
    index("password_reset_tokens_admin_idx").on(table.adminUserId, table.expiresAt),
  ]
);

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dedupeKey: text("dedupe_key").notNull(),
    provider: text("provider").notNull(), // CASHFREE | RAZORPAY
    eventType: text("event_type").notNull(),
    orderId: text("order_id"),
    cfPaymentId: text("cf_payment_id"),
    paymentStatus: text("payment_status"),
    eventTime: timestamp("event_time", { withTimezone: true }),
    payloadHash: text("payload_hash").notNull(),
    attemptCount: integer("attempt_count").notNull().default(1),
    status: text("status")
      .$type<"RECEIVED" | "PROCESSED" | "IGNORED" | "MISMATCH" | "FAILED">()
      .notNull()
      .default("RECEIVED"),
    errorCode: text("error_code"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("webhook_events_dedupe_uidx").on(table.dedupeKey),
    index("webhook_events_order_idx").on(table.provider, table.orderId, table.receivedAt),
    index("webhook_events_status_idx").on(table.status, table.receivedAt),
  ]
);

export const refundAttempts = pgTable(
  "refund_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    refundId: text("refund_id").notNull(),
    bookingId: uuid("booking_id").notNull(),
    ledgerEntryId: uuid("ledger_entry_id"),
    orderId: text("order_id"),
    cfRefundId: text("cf_refund_id"),
    amountPaise: integer("amount_paise").notNull(),
    currency: text("currency").notNull().default("INR"),
    reason: text("reason").notNull().default(""),
    status: text("status")
      .$type<"PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED">()
      .notNull()
      .default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("refund_attempts_refund_id_uidx").on(table.refundId),
    index("refund_attempts_booking_idx").on(table.bookingId, table.createdAt),
    index("refund_attempts_status_idx").on(table.status, table.nextRetryAt),
  ]
);

export const notificationLogs = pgTable(
  "notification_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dedupeKey: text("dedupe_key").notNull(),
    type: text("type").notNull(),
    subjectType: text("subject_type").$type<"USER" | "ADMIN">().notNull(),
    subjectId: uuid("subject_id").notNull(),
    bookingId: uuid("booking_id"),
    status: text("status")
      .$type<"PENDING" | "SENT" | "SKIPPED" | "FAILED">()
      .notNull()
      .default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_logs_dedupe_uidx").on(table.dedupeKey),
    index("notification_logs_booking_idx").on(table.bookingId, table.type),
    index("notification_logs_status_idx").on(table.status, table.createdAt),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subjectType: text("subject_type").$type<"USER" | "ADMIN">().notNull(),
    subjectId: uuid("subject_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    authKind: text("auth_kind").$type<"COOKIE" | "REFRESH">().notNull().default("COOKIE"),
    familyId: uuid("family_id"),
    replacedBySessionId: uuid("replaced_by_session_id"),
    deviceName: text("device_name"),
    role: text("role"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ipPrefix: text("ip_prefix"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_uidx").on(table.tokenHash),
    index("sessions_subject_idx").on(table.subjectType, table.subjectId),
    index("sessions_family_idx").on(table.familyId),
  ]
);

export const otpChallenges = pgTable(
  "otp_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    phoneE164: text("phone_e164").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("otp_challenges_phone_idx").on(table.phoneE164, table.createdAt)]
);

export const turfs = pgTable(
  "turfs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(), // "A" | "B" | "C"
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    surfaceType: text("surface_type").notNull().default("FIFA-grade Synthetic Turf"),
    dimensions: text("dimensions").notNull().default("110 × 60 ft"),
    amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
    fullTurfMultiplier: numeric("full_turf_multiplier", { precision: 4, scale: 2 })
      .notNull()
      .default("1.90"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("turfs_code_uidx").on(table.code)]
);

export const grounds = pgTable(
  "grounds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    turfId: uuid("turf_id")
      .notNull()
      .references(() => turfs.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // "A1" | "A2" | "B1" | "B2" | "C1" | "C2"
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [uniqueIndex("grounds_code_uidx").on(table.code)]
);

export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    turfId: uuid("turf_id")
      .notNull()
      .references(() => turfs.id, { onDelete: "cascade" }),
    dayType: text("day_type").$type<DayType>().notNull(),
    // Offset in minutes from 05:30 AM business day start (0 .. 1200)
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    ratePerHourPaise: integer("rate_per_hour_paise").notNull(),
    label: text("label").notNull(),
    isPeak: boolean("is_peak").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [index("pricing_rules_turf_day_idx").on(table.turfId, table.dayType)]
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingCode: text("booking_code").notNull(),
    source: text("source").$type<BookingSource>().notNull().default("ONLINE"),
    scope: text("scope").$type<BookingScope>().notNull().default("GROUND"),
    turfId: uuid("turf_id")
      .notNull()
      .references(() => turfs.id),
    userId: uuid("user_id").references(() => users.id),
    createdByAdminId: uuid("created_by_admin_id").references(() => adminUsers.id),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    businessDate: date("business_date").notNull(), // YYYY-MM-DD (IST turf day)
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    status: text("status").$type<BookingStatus>().notNull().default("HOLD"),
    paymentMethod: text("payment_method").$type<PaymentMethod>().notNull().default("PAY_AT_TURF"),
    paymentStatus: text("payment_status").$type<PaymentStatus>().notNull().default("UNPAID"),
    subtotalPaise: integer("subtotal_paise").notNull().default(0),
    discountPaise: integer("discount_paise").notNull().default(0),
    totalPaise: integer("total_paise").notNull().default(0),
    priceBreakdown: jsonb("price_breakdown").$type<
      Array<{
        label: string;
        slotStart: string;
        slotEnd: string;
        ratePerHourPaise: number;
        amountPaise: number;
        isPeak: boolean;
      }>
    >(),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key"),
    notes: text("notes"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledReason: text("cancelled_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("bookings_code_uidx").on(table.bookingCode),
    uniqueIndex("bookings_idempotency_key_uidx").on(table.idempotencyKey),
    index("bookings_business_date_status_idx").on(table.businessDate, table.status),
    index("bookings_user_idx").on(table.userId, table.createdAt),
    index("bookings_hold_expiry_idx").on(table.holdExpiresAt),
  ]
);

export const groundAllocations = pgTable(
  "ground_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    groundId: uuid("ground_id")
      .notNull()
      .references(() => grounds.id),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    index("ground_allocations_range_idx").on(table.groundId, table.startAt, table.endAt),
    index("ground_allocations_booking_idx").on(table.bookingId),
  ]
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    marketplaceBookingId: uuid("marketplace_booking_id"),
    provider: text("provider").$type<"CASHFREE" | "RAZORPAY" | "OFFLINE">().notNull(),
    razorpayOrderId: text("razorpay_order_id"),
    razorpayPaymentId: text("razorpay_payment_id"),
    razorpayRefundId: text("razorpay_refund_id"),
    cfOrderId: text("cf_order_id"),
    cfPaymentId: text("cf_payment_id"),
    cfPaymentSessionId: text("cf_payment_session_id"),
    cfRefundId: text("cf_refund_id"),
    lateCaptureOutcome: text("late_capture_outcome"),
    amountPaise: integer("amount_paise").notNull(),
    refundAmountPaise: integer("refund_amount_paise").notNull().default(0),
    status: text("status").notNull().default("CREATED"), // CREATED | CAPTURED | FAILED | REFUND_PENDING | REFUNDED | PARTIAL_REFUND
    rawWebhookEventId: text("raw_webhook_event_id"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("payments_rzp_order_uidx").on(table.razorpayOrderId),
    uniqueIndex("payments_rzp_payment_uidx").on(table.razorpayPaymentId),
    uniqueIndex("payments_cf_order_uidx").on(table.cfOrderId),
    uniqueIndex("payments_cf_payment_uidx").on(table.cfPaymentId),
    uniqueIndex("payments_webhook_event_uidx").on(table.rawWebhookEventId),
    index("payments_booking_idx").on(table.bookingId),
    index("payments_mkt_booking_idx").on(table.marketplaceBookingId),
  ]
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedByAdminId: uuid("updated_by_admin_id").references(() => adminUsers.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorType: text("actor_type").$type<"USER" | "ADMIN" | "SYSTEM">().notNull(),
    actorId: uuid("actor_id"),
    actorLabel: text("actor_label").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    beforeJson: jsonb("before_json"),
    afterJson: jsonb("after_json"),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("audit_logs_created_idx").on(table.createdAt)]
);

export * from "./marketplace-schema";
