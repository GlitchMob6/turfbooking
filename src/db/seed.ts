import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDb } from "./index";
import {
  adminUsers,
  grounds,
  pricingRules,
  systemSettings,
  turfs,
} from "./schema";
import { APP_CONFIG } from "@/lib/config";

function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export async function seedDatabase(
  db: AppDb,
  options?: { quiet?: boolean }
): Promise<void> {
  const log = options?.quiet ? () => {} : console.log;

  const turfSpecs = [
    {
      code: "A",
      name: "Turf A — Striker's Pitch",
      description:
        "High-bounce championship surface with twin glare-free LED floodlights and dual dugout seating.",
      surfaceType: "50mm Monofilament Cricket Turf",
      dimensions: "110 × 60 ft per ground (110 × 120 ft full)",
      amenities: ["LED Floodlights", "Drinking Water", "Washrooms", "Free Parking", "Stumps & Mats"],
      fullTurfMultiplier: "1.90",
      sortOrder: 1,
      rates: {
        weekdayDay: 80000, // ₹800/hr
        weekdayPeak: 110000, // ₹1,100/hr
        weekendDay: 100000, // ₹1,000/hr
        weekendPeak: 130000, // ₹1,300/hr
      },
    },
    {
      code: "B",
      name: "Turf B — Pavilion Arena",
      description:
        "Covered-side tournament box cricket pitch ideal for corporate leagues and late-night matches.",
      surfaceType: "Dual-Tone Shock-Pad Synthetic Turf",
      dimensions: "115 × 62 ft per ground (115 × 124 ft full)",
      amenities: ["Pro Floodlights", "Scoreboard", "Cafeteria", "Locker Area", "First Aid"],
      fullTurfMultiplier: "1.90",
      sortOrder: 2,
      rates: {
        weekdayDay: 90000, // ₹900/hr
        weekdayPeak: 120000, // ₹1,200/hr
        weekendDay: 110000, // ₹1,100/hr
        weekendPeak: 140000, // ₹1,400/hr
      },
    },
    {
      code: "C",
      name: "Turf C — Grand Box Stadium",
      description:
        "Flagship extra-wide stadium enclosure with spectator stand, replay camera mount, and premium turf.",
      surfaceType: "International Pro-Weave Cricket Turf",
      dimensions: "125 × 68 ft per ground (125 × 136 ft full)",
      amenities: ["Stadium Floodlights", "Spectator Stand", "Live Score Mount", "Changing Rooms", "VIP Parking"],
      fullTurfMultiplier: "1.90",
      sortOrder: 3,
      rates: {
        weekdayDay: 100000, // ₹1,000/hr
        weekdayPeak: 140000, // ₹1,400/hr
        weekendDay: 125000, // ₹1,250/hr
        weekendPeak: 165000, // ₹1,650/hr
      },
    },
  ];

  // Operating day runs 05:30 (offset 0) to 01:30 next day (offset 1200).
  // Peak / Floodlight hours: 18:00 (offset 750) to 01:30 (offset 1200).
  const PEAK_START_OFFSET = (18 * 60) - APP_CONFIG.openMinuteOfDay; // 750

  for (const spec of turfSpecs) {
    let [existingTurf] = await db
      .select()
      .from(turfs)
      .where(eq(turfs.code, spec.code));

    if (!existingTurf) {
      [existingTurf] = await db
        .insert(turfs)
        .values({
          code: spec.code,
          name: spec.name,
          description: spec.description,
          surfaceType: spec.surfaceType,
          dimensions: spec.dimensions,
          amenities: spec.amenities,
          fullTurfMultiplier: spec.fullTurfMultiplier,
          sortOrder: spec.sortOrder,
        })
        .returning();
      log(`Seeded turf ${spec.code}`);
    }

    if (!existingTurf) continue;

    // 2 independent grounds per turf (A1/A2, B1/B2, C1/C2)
    for (const num of [1, 2] as const) {
      const groundCode = `${spec.code}${num}`;
      const [existingGround] = await db
        .select()
        .from(grounds)
        .where(eq(grounds.code, groundCode));
      if (!existingGround) {
        await db.insert(grounds).values({
          turfId: existingTurf.id,
          code: groundCode,
          name: `Ground ${spec.code}${num}`,
          sortOrder: num,
        });
        log(`Seeded ground ${groundCode}`);
      }
    }

    const existingRules = await db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.turfId, existingTurf.id));

    if (existingRules.length === 0) {
      await db.insert(pricingRules).values([
        {
          turfId: existingTurf.id,
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: PEAK_START_OFFSET,
          ratePerHourPaise: spec.rates.weekdayDay,
          label: "Daylight (Weekday)",
          isPeak: false,
        },
        {
          turfId: existingTurf.id,
          dayType: "WEEKDAY",
          startMinute: PEAK_START_OFFSET,
          endMinute: APP_CONFIG.totalOperatingMinutes,
          ratePerHourPaise: spec.rates.weekdayPeak,
          label: "Floodlight Peak (Weekday)",
          isPeak: true,
        },
        {
          turfId: existingTurf.id,
          dayType: "WEEKEND",
          startMinute: 0,
          endMinute: PEAK_START_OFFSET,
          ratePerHourPaise: spec.rates.weekendDay,
          label: "Daylight (Weekend)",
          isPeak: false,
        },
        {
          turfId: existingTurf.id,
          dayType: "WEEKEND",
          startMinute: PEAK_START_OFFSET,
          endMinute: APP_CONFIG.totalOperatingMinutes,
          ratePerHourPaise: spec.rates.weekendPeak,
          label: "Floodlight Peak (Weekend)",
          isPeak: true,
        },
      ]);
      log(`Seeded pricing rules for turf ${spec.code}`);
    }
  }

  // System settings
  const defaultSettings: Record<string, unknown> = {
    brand_name: APP_CONFIG.brandName,
    support_phone: APP_CONFIG.supportPhone,
    booking_days_ahead: APP_CONFIG.defaultBookingDaysAhead,
    hold_duration_minutes: APP_CONFIG.defaultHoldDurationMinutes,
    max_unpaid_bookings_per_user: APP_CONFIG.defaultMaxUnpaidBookingsPerUser,
    cancel_cutoff_hours: APP_CONFIG.defaultCancelCutoffHours,
    refund_fee_percent: APP_CONFIG.defaultRefundFeePercent,
    pay_at_turf_enabled: true,
  };

  for (const [key, value] of Object.entries(defaultSettings)) {
    const [existing] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, key));
    if (!existing) {
      await db.insert(systemSettings).values({ key, value });
    }
  }

  // Seed default Super Admin & Staff
  const seedAccounts = [
    {
      email: (process.env.SEED_SUPER_ADMIN_EMAIL || "admin@greenpitch.in").toLowerCase(),
      password: process.env.SEED_SUPER_ADMIN_PASSWORD || "Admin@GreenPitch2026!",
      name: process.env.SEED_SUPER_ADMIN_NAME || "Arena Owner",
      role: "SUPER_ADMIN" as const,
    },
    {
      email: (process.env.SEED_STAFF_EMAIL || "staff@greenpitch.in").toLowerCase(),
      password: process.env.SEED_STAFF_PASSWORD || "Staff@GreenPitch2026!",
      name: process.env.SEED_STAFF_NAME || "Ground Staff",
      role: "STAFF" as const,
    },
  ];

  for (const acc of seedAccounts) {
    const [existing] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, acc.email));
    if (!existing) {
      await db.insert(adminUsers).values({
        email: acc.email,
        name: acc.name,
        role: acc.role,
        passwordHash: hashPasswordSync(acc.password),
      });
      log(`Seeded ${acc.role}: ${acc.email}`);
    }
  }
}

// Run directly via `npm run db:seed`
const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1]?.replace(/\\/g, "/").endsWith("src/db/seed.ts");

if (isDirectRun) {
  (async () => {
    const { getDbRuntime } = await import("./index");
    const runtime = await getDbRuntime();
    await seedDatabase(runtime.db);
    await runtime.close();
    console.log("Database seed complete.");
  })().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
