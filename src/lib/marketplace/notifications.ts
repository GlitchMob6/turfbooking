import { and, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import { deviceTokens, owners, roleAssignments, venues } from "@/db/schema";

export type NotificationType =
  | "BOOKING_REQUEST_RECEIVED"
  | "APPROVAL_REMINDER"
  | "BOOKING_APPROVED"
  | "BOOKING_REJECTED"
  | "APPROVAL_EXPIRED"
  | "ATTENDANCE_REMINDER_30M"
  | "ATTENDANCE_REMINDER_10M"
  | "AUTO_CANCELLED_NO_CONFIRM"
  | "REFUND_PENDING"
  | "REFUND_COMPLETED"
  | "RECEIPT_ISSUED"
  | "DISPUTE_OPENED"
  | "DISPUTE_RESOLVED";

const ALLOWED_ROUTE_REGEX =
  /^\/(bookings(\/[0-9a-f-]{36}(\/(receipt|review|payment))?)?|staff(\/bookings\/[0-9a-f-]{36})?)$/i;

/**
 * Ensures push notification deep links match a strict allowlist (prevents open redirects).
 */
export function sanitizeDeepLinkRoute(route: string): string {
  const trimmed = route.trim();
  return ALLOWED_ROUTE_REGEX.test(trimmed) ? trimmed : "/bookings";
}

export interface NotificationPayload {
  type: NotificationType;
  title: string;
  body: string;
  bookingId?: string;
  route: string;
}

/**
 * Provider-agnostic notification dispatcher (Cloudflare Workers compatible).
 * When FCM credentials are not configured (local dev), operates safely in no-op mode
 * without leaking device tokens or PII.
 */
export async function dispatchNotificationToSubject(
  db: AppDb,
  params: {
    subjectType: "USER" | "ADMIN";
    subjectId: string;
    payload: NotificationPayload;
  }
): Promise<{ delivered: number; mode: "mock" | "fcm" }> {
  const tokens = await db
    .select({ fcmToken: deviceTokens.fcmToken })
    .from(deviceTokens)
    .where(
      and(
        eq(deviceTokens.subjectType, params.subjectType),
        eq(deviceTokens.subjectId, params.subjectId)
      )
    );

  if (tokens.length === 0) {
    return { delivered: 0, mode: "mock" };
  }

  const fcmProjectId = process.env.FCM_PROJECT_ID?.trim();
  const fcmAccessToken = process.env.FCM_SERVER_ACCESS_TOKEN?.trim();
  const safeRoute = sanitizeDeepLinkRoute(params.payload.route);

  if (!fcmProjectId || !fcmAccessToken) {
    if (process.env.NODE_ENV !== "production") {
      console.info(
        `[NOTIFY:DEV] type=${params.payload.type} target=${params.subjectType} count=${tokens.length} route=${safeRoute}`
      );
    }
    return { delivered: tokens.length, mode: "mock" };
  }

  let delivered = 0;
  for (const t of tokens) {
    try {
      const res = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(fcmProjectId)}/messages:send`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${fcmAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: t.fcmToken,
              notification: {
                title: params.payload.title,
                body: params.payload.body,
              },
              data: {
                type: params.payload.type,
                bookingId: params.payload.bookingId ?? "",
                route: safeRoute,
              },
            },
          }),
        }
      );
      if (res.ok) delivered += 1;
    } catch {
      // Non-fatal push failure; do not log raw FCM token
    }
  }

  return { delivered, mode: "fcm" };
}

/**
 * Notifies a venue's Owner plus all active assigned Managers and Staff when a
 * booking request enters PENDING_APPROVAL. Never throws so booking creation
 * stays atomic even when push delivery fails or FCM is unconfigured.
 */
export async function notifyVenueTeamOfRequest(
  db: AppDb,
  params: {
    bookingId: string;
    bookingCode: string;
    venueId: string;
    customerName: string;
    businessDate: string;
    totalPaise: number;
  }
): Promise<{ notifiedAdminCount: number; delivered: number }> {
  try {
    const [venueRow] = await db
      .select({
        venueName: venues.name,
        ownerAdminUserId: owners.adminUserId,
      })
      .from(venues)
      .innerJoin(owners, eq(venues.ownerId, owners.id))
      .where(eq(venues.id, params.venueId));

    const assigned = await db
      .select({ adminUserId: roleAssignments.adminUserId })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.venueId, params.venueId),
          eq(roleAssignments.isActive, true)
        )
      );

    const adminIds = new Set<string>();
    if (venueRow?.ownerAdminUserId) adminIds.add(venueRow.ownerAdminUserId);
    for (const a of assigned) adminIds.add(a.adminUserId);

    const amount = `₹${Math.round(params.totalPaise / 100).toLocaleString("en-IN")}`;
    let delivered = 0;
    for (const adminId of adminIds) {
      const res = await dispatchNotificationToSubject(db, {
        subjectType: "ADMIN",
        subjectId: adminId,
        payload: {
          type: "BOOKING_REQUEST_RECEIVED",
          title: `New Request · ${venueRow?.venueName ?? "Venue"}`,
          body: `${params.customerName} requested ${params.businessDate} (${amount}) · ${params.bookingCode}. Tap to approve or decline.`,
          bookingId: params.bookingId,
          route: `/staff/bookings/${params.bookingId}`,
        },
      });
      delivered += res.delivered;
    }

    return { notifiedAdminCount: adminIds.size, delivered };
  } catch {
    return { notifiedAdminCount: 0, delivered: 0 };
  }
}
