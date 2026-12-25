import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { asc, eq } from "drizzle-orm";

// Force isolated in-memory PGlite for deterministic integration testing
process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";
process.env.RAZORPAY_MOCK_MODE = "true";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { bookings, grounds, turfs, users } from "@/db/schema";
import {
  createOfflineOrBlockBooking,
  createOnlineBooking,
  expireOverdueHolds,
} from "@/lib/bookings";
import { addCalendarDays, businessOffsetToDate, formatIstDate } from "@/lib/time";

describe("Database booking atomicity & quota rules", () => {
  const futureDate = addCalendarDays(formatIstDate(new Date()), 2);
  let turfAId = "";
  let groundA1Id = "";
  let groundA2Id = "";
  let user1Id = "";
  let user2Id = "";
  let adminId = "";

  beforeAll(async () => {
    const runtime = await getDbRuntime();
    const [turfA] = await runtime.db
      .select()
      .from(turfs)
      .where(eq(turfs.code, "A"));
    turfAId = turfA!.id;

    const aGrounds = await runtime.db
      .select()
      .from(grounds)
      .where(eq(grounds.turfId, turfAId))
      .orderBy(asc(grounds.code));
    groundA1Id = aGrounds[0]!.id;
    groundA2Id = aGrounds[1]!.id;

    const [u1] = await runtime.db
      .insert(users)
      .values({ phoneE164: "+919800000001", username: "PlayerOne" })
      .returning();
    const [u2] = await runtime.db
      .insert(users)
      .values({ phoneE164: "+919800000002", username: "PlayerTwo" })
      .returning();
    user1Id = u1!.id;
    user2Id = u2!.id;

    const adminRows = await runtime.db.query?.adminUsers?.findMany?.();
    void adminRows;
    const { adminUsers } = await import("@/db/schema");
    const [adm] = await runtime.db.select().from(adminUsers).limit(1);
    adminId = adm!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("prevents double-booking when single ground and full turf compete concurrently", async () => {
    const { db } = await getDbRuntime();
    const startAt = businessOffsetToDate(futureDate, 180); // 08:30
    const endAt = businessOffsetToDate(futureDate, 240); // 09:30

    const attempts = await Promise.allSettled([
      createOnlineBooking(db, {
        userId: user1Id,
        userPhone: "+919800000001",
        userName: "PlayerOne",
        turfId: turfAId,
        scope: "GROUND",
        groundId: groundA1Id,
        businessDate: futureDate,
        startAt,
        endAt,
        paymentMethod: "PAY_AT_TURF",
      }),
      createOnlineBooking(db, {
        userId: user2Id,
        userPhone: "+919800000002",
        userName: "PlayerTwo",
        turfId: turfAId,
        scope: "FULL_TURF",
        businessDate: futureDate,
        startAt,
        endAt,
        paymentMethod: "PAY_AT_TURF",
      }),
      createOnlineBooking(db, {
        userId: user2Id,
        userPhone: "+919800000002",
        userName: "PlayerTwo",
        turfId: turfAId,
        scope: "GROUND",
        groundId: groundA1Id,
        businessDate: futureDate,
        startAt,
        endAt,
        paymentMethod: "PAY_AT_TURF",
      }),
    ]);

    const fulfilled = attempts.filter((r) => r.status === "fulfilled");
    const rejected = attempts.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
  });

  it("enforces max 2 active unpaid Pay-at-Turf bookings per user", async () => {
    const { db } = await getDbRuntime();
    const [u3] = await db
      .insert(users)
      .values({ phoneE164: "+919800000003", username: "QuotaTester" })
      .returning();

    const makeSlot = (offsetStart: number) =>
      createOnlineBooking(db, {
        userId: u3!.id,
        userPhone: "+919800000003",
        userName: "QuotaTester",
        turfId: turfAId,
        scope: "GROUND",
        groundId: groundA2Id,
        businessDate: futureDate,
        startAt: businessOffsetToDate(futureDate, offsetStart),
        endAt: businessOffsetToDate(futureDate, offsetStart + 60),
        paymentMethod: "PAY_AT_TURF",
      });

    await makeSlot(300); // 10:30–11:30 (1)
    await makeSlot(360); // 11:30–12:30 (2)
    await expect(makeSlot(420)).rejects.toThrow(/Maximum allowed is 2/i);
  });

  it("blocks player slots when admin marks an offline booking or maintenance block", async () => {
    const { db } = await getDbRuntime();
    const startAt = businessOffsetToDate(futureDate, 600); // 15:30
    const endAt = businessOffsetToDate(futureDate, 690); // 17:00

    await createOfflineOrBlockBooking(db, {
      adminId,
      adminLabel: "Test Staff",
      source: "OFFLINE",
      turfId: turfAId,
      scope: "GROUND",
      groundId: groundA1Id,
      businessDate: futureDate,
      startAt,
      endAt,
      customerName: "Walk-in Team",
      customerPhone: "+919811111111",
      paymentMethod: "CASH",
      paymentStatus: "PAID",
    });

    await expect(
      createOnlineBooking(db, {
        userId: user2Id,
        userPhone: "+919800000002",
        userName: "PlayerTwo",
        turfId: turfAId,
        scope: "GROUND",
        groundId: groundA1Id,
        businessDate: futureDate,
        startAt: businessOffsetToDate(futureDate, 630), // overlaps 16:00–17:00
        endAt: businessOffsetToDate(futureDate, 690),
        paymentMethod: "RAZORPAY",
      })
    ).rejects.toThrow(/just booked/i);
  });

  it("expires overdue Razorpay holds and releases allocations", async () => {
    const { db } = await getDbRuntime();
    const startAt = businessOffsetToDate(futureDate, 900); // 20:30
    const endAt = businessOffsetToDate(futureDate, 960); // 21:30

    const created = await createOnlineBooking(db, {
      userId: user1Id,
      userPhone: "+919800000001",
      userName: "PlayerOne",
      turfId: turfAId,
      scope: "GROUND",
      groundId: groundA1Id,
      businessDate: futureDate,
      startAt,
      endAt,
      paymentMethod: "RAZORPAY",
    });

    expect(created.booking.status).toBe("HOLD");
    expect(created.razorpayOrder?.mock).toBe(true);

    // Backdate hold expiry
    await db
      .update(bookings)
      .set({ holdExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(bookings.id, created.booking.id));

    const swept = await expireOverdueHolds(db);
    expect(swept.expiredCount).toBeGreaterThanOrEqual(1);

    // Slot can now be booked cleanly again
    const rebook = await createOnlineBooking(db, {
      userId: user2Id,
      userPhone: "+919800000002",
      userName: "PlayerTwo",
      turfId: turfAId,
      scope: "GROUND",
      groundId: groundA1Id,
      businessDate: futureDate,
      startAt,
      endAt,
      paymentMethod: "RAZORPAY",
    });
    expect(rebook.booking.status).toBe("HOLD");
  });
});
