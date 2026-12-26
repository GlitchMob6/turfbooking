import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { deviceTokens, users } from "@/db/schema";
import {
  dispatchNotificationToSubject,
  sanitizeDeepLinkRoute,
} from "@/lib/marketplace/notifications";

describe("Bookyourplace (BYT) Phase 8 — Notifications & Deep-Link Hardening", () => {
  let userId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const [u] = await db
      .insert(users)
      .values({ phoneE164: "+919200000001", username: "NotifyUser" })
      .returning();
    userId = u!.id;
    await db.insert(deviceTokens).values({
      subjectType: "USER",
      subjectId: userId,
      fcmToken: "test-fcm-token-1234567890",
      platform: "android",
    });
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("allowlists safe internal deep links and blocks external/open-redirect URLs", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(sanitizeDeepLinkRoute(`/bookings/${uuid}`)).toBe(`/bookings/${uuid}`);
    expect(sanitizeDeepLinkRoute(`/bookings/${uuid}/receipt`)).toBe(
      `/bookings/${uuid}/receipt`
    );
    expect(sanitizeDeepLinkRoute(`/staff/bookings/${uuid}`)).toBe(
      `/staff/bookings/${uuid}`
    );
    expect(sanitizeDeepLinkRoute("https://evil.example/phish")).toBe("/bookings");
    expect(sanitizeDeepLinkRoute("/admin/settings")).toBe("/bookings");
  });

  it("dispatches safely in mock mode when FCM credentials are unset", async () => {
    const { db } = await getDbRuntime();
    const res = await dispatchNotificationToSubject(db, {
      subjectType: "USER",
      subjectId: userId,
      payload: {
        type: "BOOKING_APPROVED",
        title: "Approved!",
        body: "Your booking was approved by the venue.",
        route: "/bookings",
      },
    });
    expect(res.mode).toBe("mock");
    expect(res.delivered).toBe(1);
  });
});
