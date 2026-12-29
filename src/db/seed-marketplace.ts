import { eq } from "drizzle-orm";
import type { AppDb } from "./index";
import {
  adminUsers,
  marketplaceBookings,
  owners,
  packages,
  resources,
  roleAssignments,
  users,
  venuePricingRules,
  venueSchedules,
  venues,
} from "./schema";
import { hashPassword } from "@/lib/crypto";
import {
  approveBookingRequest,
  submitBookingRequest,
} from "@/lib/marketplace/booking-lifecycle";
import {
  addCalendarDays,
  formatDateInTimezone,
  venueLocalMinuteToUtc,
} from "@/lib/marketplace/timezone";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";

/**
 * Idempotent development seed for Bookyourplace (BYT) multi-vendor marketplace.
 * Never deletes or mutates existing user bookings or legacy single-arena records.
 */
export async function seedMarketplaceDemo(
  db: AppDb,
  options?: { quiet?: boolean }
): Promise<{
  ownersReady: number;
  venuesReady: number;
  sampleBookingsCreated: number;
}> {
  const log = options?.quiet ? () => {} : console.log;
  const { cricketSportId } = await seedMarketplaceDefaults(db);

  // Ensure a Super Admin exists to own platform registrations
  let [superAdmin] = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.role, "SUPER_ADMIN"))
    .limit(1);

  if (!superAdmin) {
    [superAdmin] = await db
      .insert(adminUsers)
      .values({
        email: "superadmin@byt.local",
        name: "BYT Super Admin",
        role: "SUPER_ADMIN",
        passwordHash: hashPassword(
          process.env.SEED_SUPER_ADMIN_PASSWORD || "Admin@BYT2026!"
        ),
      })
      .returning();
    log("Created Super Admin: superadmin@byt.local");
  }
  const saActor = { id: superAdmin!.id, role: "SUPER_ADMIN" as const };

  const ensureAdmin = async (
    email: string,
    name: string,
    role: "OWNER" | "MANAGER" | "STAFF",
    password: string
  ) => {
    const [existing] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, email));
    if (existing) return existing;
    const [created] = await db
      .insert(adminUsers)
      .values({ email, name, role, passwordHash: hashPassword(password) })
      .returning();
    log(`Seeded ${role}: ${email}`);
    return created!;
  };

  const ownerNorthUser = await ensureAdmin(
    "owner.north@byt.local",
    "Arjun Mehta",
    "OWNER",
    "OwnerNorth@2026!"
  );
  const ownerSouthUser = await ensureAdmin(
    "owner.south@byt.local",
    "Priya Nair",
    "OWNER",
    "OwnerSouth@2026!"
  );
  const managerUser = await ensureAdmin(
    "manager.skyline@byt.local",
    "Vikram Rao",
    "MANAGER",
    "Manager@2026!"
  );
  const staffUser = await ensureAdmin(
    "staff.byt@byt.local",
    "Rohan Verma",
    "STAFF",
    "Staff@2026!"
  );

  const ensureOwner = async (adminUserId: string, businessName: string) => {
    const [existing] = await db
      .select()
      .from(owners)
      .where(eq(owners.adminUserId, adminUserId));
    if (existing) return existing;
    return createOwnerAccount(db, saActor, {
      adminUserId,
      businessName,
      commissionRateBps: 200,
    });
  };

  const ownerNorth = await ensureOwner(
    ownerNorthUser.id,
    "Skyline Sports Collective"
  );
  const ownerSouth = await ensureOwner(ownerSouthUser.id, "Boundary Hub Arenas");

  const venueSpecs = [
    {
      ownerId: ownerNorth.id,
      slug: "skyline-cricket-park",
      name: "Skyline Cricket Park",
      city: "Nashik",
      locality: "College Road",
      address: "Near Kulkarni Garden, College Road, Nashik",
      lat: "19.9990",
      lng: "73.7556",
      description:
        "Open floodlit turf pitches right off College Road. Dedicated parking inside the gate, cold drinking water, and stepped seating between overs.",
      photos: ["/venues/nashik-college-road.jpg"],
      amenities: ["Floodlights", "Parking", "Washrooms", "Drinking Water", "Cafeteria"],
      supportPhone: "+919800010101",
      ratingAvg: "4.85",
      ratingCount: 84,
      feeMode: "OPTIONAL" as const,
      feeFlatPaise: 20000, // ₹200
      openMin: 300, // 05:00
      totalMin: 1200, // 20 x 1-hr slots -> 01:00 next morning
      slotStepMinutes: 60,
      minBookingMinutes: 60,
      dayRate: 90000,
      peakRate: 120000,
      resourceCodes: [
        { code: "G1", name: "Ground 1" },
        { code: "G2", name: "Ground 2" },
        { code: "G3", name: "Ground 3" },
      ],
    },
    {
      ownerId: ownerNorth.id,
      slug: "metro-box-arena",
      name: "Metro Box Arena",
      city: "Nashik",
      locality: "Gangapur Road",
      address: "Opposite Jehan Circle, Gangapur Road, Nashik",
      lat: "20.0110",
      lng: "73.7495",
      description:
        "High-roof enclosed box cricket courts with even overhead LED lighting for soft and tennis ball games. Popular for 6v6 evening and office knockouts.",
      photos: ["/venues/nashik-gangapur-road.jpg"],
      amenities: ["Floodlights", "Parking", "Scoreboard", "Locker Area"],
      supportPhone: "+919800010202",
      ratingAvg: "4.60",
      ratingCount: 41,
      feeMode: "MANDATORY" as const,
      feeFlatPaise: 15000, // ₹150
      openMin: 300, // 05:00
      totalMin: 1200, // 20 x 1-hr slots -> 01:00 next morning
      slotStepMinutes: 60,
      minBookingMinutes: 60,
      dayRate: 80000,
      peakRate: 110000,
      resourceCodes: [
        { code: "B1", name: "Box Court 1" },
        { code: "B2", name: "Box Court 2" },
      ],
    },
    {
      ownerId: ownerSouth.id,
      slug: "boundary-hub-turf",
      name: "Boundary Hub Turf",
      city: "Nashik",
      locality: "Indira Nagar",
      address: "Near Lekha Nagar Ground, Indira Nagar, Nashik",
      lat: "19.9690",
      lng: "73.7810",
      description:
        "Breezy rooftop turf with thick shock-pad grass and tall perimeter netting. Quick access from Mumbai Naka and open past midnight every day.",
      photos: ["/venues/nashik-indira-nagar.jpg"],
      amenities: ["Floodlights", "Washrooms", "Drinking Water", "First Aid"],
      supportPhone: "+919800010303",
      ratingAvg: "4.92",
      ratingCount: 116,
      feeMode: "NONE" as const,
      feeFlatPaise: 0,
      openMin: 300, // 05:00
      totalMin: 1200, // 20 x 1-hr slots -> 01:00 next morning
      slotStepMinutes: 60,
      minBookingMinutes: 60,
      dayRate: 110000,
      peakRate: 150000,
      resourceCodes: [
        { code: "P1", name: "Pitch Alpha" },
        { code: "P2", name: "Pitch Beta" },
      ],
    },
  ];

  const venueIdBySlug = new Map<string, string>();
  const firstPkgBySlug = new Map<string, string>();

  for (const spec of venueSpecs) {
    let [venue] = await db
      .select()
      .from(venues)
      .where(eq(venues.slug, spec.slug));

    const peakOffset = Math.max(0, 18 * 60 - spec.openMin);
    const seedPricingRows = [
      {
        dayType: "WEEKDAY" as const,
        startMinute: 0,
        endMinute: peakOffset,
        ratePerHourPaise: spec.dayRate,
        label: "Daylight (Weekday)",
        isPeak: false,
      },
      {
        dayType: "WEEKDAY" as const,
        startMinute: peakOffset,
        endMinute: spec.totalMin,
        ratePerHourPaise: spec.peakRate,
        label: "Floodlight Peak (Weekday)",
        isPeak: true,
      },
      {
        dayType: "WEEKEND" as const,
        startMinute: 0,
        endMinute: peakOffset,
        ratePerHourPaise: spec.dayRate + 20000,
        label: "Daylight (Weekend)",
        isPeak: false,
      },
      {
        dayType: "WEEKEND" as const,
        startMinute: peakOffset,
        endMinute: spec.totalMin,
        ratePerHourPaise: spec.peakRate + 25000,
        label: "Floodlight Peak (Weekend)",
        isPeak: true,
      },
    ];

    if (!venue) {
      venue = await registerVenue(db, saActor, {
        ownerId: spec.ownerId,
        slug: spec.slug,
        name: spec.name,
        city: spec.city,
        locality: spec.locality,
        timezone: "Asia/Kolkata",
        supportPhone: spec.supportPhone,
        reservationFeeMode: spec.feeMode,
        approvalDeadlineMinutes: 15,
      });
      await db
        .update(venues)
        .set({
          address: spec.address,
          description: spec.description,
          photos: spec.photos,
          amenities: spec.amenities,
          lat: spec.lat,
          lng: spec.lng,
          ratingAvg: spec.ratingAvg,
          ratingCount: spec.ratingCount,
          slotStepMinutes: spec.slotStepMinutes,
          minBookingMinutes: spec.minBookingMinutes,
          reservationFeeConfig: { type: "FLAT", flatPaise: spec.feeFlatPaise },
        })
        .where(eq(venues.id, venue.id));

      await db.insert(venueSchedules).values({
        venueId: venue.id,
        dayOfWeek: null,
        openMinuteOfDay: spec.openMin,
        totalOperatingMinutes: spec.totalMin,
      });

      await db.insert(venuePricingRules).values(
        seedPricingRows.map((row) => ({ ...row, venueId: venue!.id }))
      );

      const createdResIds: string[] = [];
      for (const r of spec.resourceCodes) {
        const res = await createVenueResource(db, saActor, {
          venueId: venue.id,
          sportId: cricketSportId,
          code: r.code,
          name: r.name,
        });
        createdResIds.push(res.id);
        await createVenuePackage(db, saActor, {
          venueId: venue.id,
          code: `SINGLE-${r.code}`,
          name: r.name,
          description: `Reserve ${r.name} exclusively`,
          resourceIds: [res.id],
        });
      }

      if (createdResIds.length >= 2) {
        await createVenuePackage(db, saActor, {
          venueId: venue.id,
          code: `COMBO-${spec.resourceCodes[0]!.code}-${spec.resourceCodes[1]!.code}`,
          name: `${spec.resourceCodes[0]!.name} + ${spec.resourceCodes[1]!.name}`,
          description: "Combined two-resource booking (atomic lock)",
          bundleMultiplier: "0.95",
          resourceIds: [createdResIds[0]!, createdResIds[1]!],
        });
        await createVenuePackage(db, saActor, {
          venueId: venue.id,
          code: "WHOLE-VENUE",
          name: "Whole Venue",
          description: "All physical resources booked together",
          isWholeVenue: true,
          bundleMultiplier: "0.90",
          resourceIds: [],
        });
      }

      log(`Seeded venue: ${spec.name} (${spec.city})`);
    } else {
      // Keep existing seeded venues aligned with Nashik relocation & local photos
      const needsLocationOrPhotoSync =
        venue.city !== spec.city ||
        venue.locality !== spec.locality ||
        venue.address !== spec.address ||
        venue.description !== spec.description ||
        JSON.stringify(venue.photos) !== JSON.stringify(spec.photos);

      if (needsLocationOrPhotoSync) {
        await db
          .update(venues)
          .set({
            city: spec.city,
            locality: spec.locality,
            address: spec.address,
            lat: spec.lat,
            lng: spec.lng,
            description: spec.description,
            photos: spec.photos,
          })
          .where(eq(venues.id, venue.id));
        log(`Updated demo venue to Nashik: ${spec.name} (${spec.locality})`);
      }

      if (
        venue.slotStepMinutes !== spec.slotStepMinutes ||
        venue.minBookingMinutes !== spec.minBookingMinutes
      ) {
        await db
          .update(venues)
          .set({
            slotStepMinutes: spec.slotStepMinutes,
            minBookingMinutes: spec.minBookingMinutes,
          })
          .where(eq(venues.id, venue.id));

        const existingScheds = await db
          .select()
          .from(venueSchedules)
          .where(eq(venueSchedules.venueId, venue.id));
        const defaultSched = existingScheds.find((s) => s.dayOfWeek === null);
        if (defaultSched) {
          await db
            .update(venueSchedules)
            .set({
              openMinuteOfDay: spec.openMin,
              totalOperatingMinutes: spec.totalMin,
            })
            .where(eq(venueSchedules.id, defaultSched.id));
        } else {
          await db.insert(venueSchedules).values({
            venueId: venue.id,
            dayOfWeek: null,
            openMinuteOfDay: spec.openMin,
            totalOperatingMinutes: spec.totalMin,
          });
        }

        const existingRules = await db
          .select()
          .from(venuePricingRules)
          .where(eq(venuePricingRules.venueId, venue.id));
        for (const seedRow of seedPricingRows) {
          const match = existingRules.find(
            (r) => r.label === seedRow.label && r.dayType === seedRow.dayType
          );
          if (match) {
            await db
              .update(venuePricingRules)
              .set({
                startMinute: seedRow.startMinute,
                endMinute: seedRow.endMinute,
              })
              .where(eq(venuePricingRules.id, match.id));
          }
        }
        log(`Updated demo schedule to 1-hr slots (05:00–01:00): ${spec.name}`);
      }
    }

    venueIdBySlug.set(spec.slug, venue.id);
    const vPkgs = await db
      .select()
      .from(packages)
      .where(eq(packages.venueId, venue.id));
    if (vPkgs.length > 0) {
      firstPkgBySlug.set(spec.slug, vPkgs[0]!.id);
    }
    void resources;
  }

  // Assign Manager & multi-venue Staff (idempotent)
  const skylineId = venueIdBySlug.get("skyline-cricket-park")!;
  const metroId = venueIdBySlug.get("metro-box-arena")!;

  const existingAssignments = await db
    .select()
    .from(roleAssignments)
    .where(eq(roleAssignments.adminUserId, staffUser.id));

  if (existingAssignments.length === 0) {
    await db.insert(roleAssignments).values([
      {
        adminUserId: managerUser.id,
        ownerId: ownerNorth.id,
        venueId: skylineId,
        role: "MANAGER",
        permissions: ["bookings.view", "bookings.approve", "bookings.manage"],
        assignedByAdminId: ownerNorthUser.id,
      },
      {
        adminUserId: staffUser.id,
        ownerId: ownerNorth.id,
        venueId: skylineId,
        role: "STAFF",
        permissions: [
          "bookings.view",
          "checkin.qr",
          "collections.record",
          "noshow.mark",
        ],
        assignedByAdminId: ownerNorthUser.id,
      },
      {
        adminUserId: staffUser.id,
        ownerId: ownerNorth.id,
        venueId: metroId,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
        assignedByAdminId: ownerNorthUser.id,
      },
    ]);
    log("Seeded Manager & multi-venue Staff assignments.");
  }

  // Ensure sandbox demo reviewer customer exists (OTP configured via DEMO_OTP_PHONE / DEMO_OTP_CODE)
  const [existingReviewer] = await db
    .select()
    .from(users)
    .where(eq(users.phoneE164, "+919876543210"));
  if (!existingReviewer) {
    await db
      .insert(users)
      .values({ phoneE164: "+919876543210", username: "Demo Reviewer" });
    log("Seeded demo reviewer customer: +919876543210");
  }

  // Create a sample customer + 2 bookings so Approval Inbox & Staff Ops look alive
  let sampleBookingsCreated = 0;
  let [demoCustomer] = await db
    .select()
    .from(users)
    .where(eq(users.phoneE164, "+919876500001"));
  if (!demoCustomer) {
    [demoCustomer] = await db
      .insert(users)
      .values({ phoneE164: "+919876500001", username: "Demo Player" })
      .returning();
  }

  const existingDemo = await db
    .select()
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.customerId, demoCustomer!.id));

  if (existingDemo.length === 0) {
    const skylinePkg = firstPkgBySlug.get("skyline-cricket-park")!;
    const tomorrow = addCalendarDays(
      formatDateInTimezone(new Date(), "Asia/Kolkata"),
      1
    );

    // 1. Pending manual approval request (appears in Owner/Manager Approval Inbox!)
    await submitBookingRequest(db, {
      customerId: demoCustomer!.id,
      venueId: skylineId,
      packageId: skylinePkg,
      businessDate: tomorrow,
      startAt: venueLocalMinuteToUtc(tomorrow, 18 * 60, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(tomorrow, 19 * 60, "Asia/Kolkata"),
      payReservationFee: false,
      idempotencyKey: "seed-demo-pending-1",
    });
    sampleBookingsCreated += 1;

    // 2. Approved booking (appears in Staff Ops for QR check-in testing!)
    const approvedReq = await submitBookingRequest(db, {
      customerId: demoCustomer!.id,
      venueId: skylineId,
      packageId: skylinePkg,
      businessDate: tomorrow,
      startAt: venueLocalMinuteToUtc(tomorrow, 20 * 60, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(tomorrow, 21 * 60, "Asia/Kolkata"),
      payReservationFee: false,
      idempotencyKey: "seed-demo-approved-1",
    });
    await approveBookingRequest(
      db,
      { id: ownerNorthUser.id, role: "OWNER" },
      { bookingId: approvedReq.booking.id }
    );
    sampleBookingsCreated += 1;
    log("Seeded 2 sample bookings (1 PENDING_APPROVAL, 1 APPROVED).");
  }

  return {
    ownersReady: 2,
    venuesReady: venueSpecs.length,
    sampleBookingsCreated,
  };
}

const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1]?.replace(/\\/g, "/").endsWith("src/db/seed-marketplace.ts");

if (isDirectRun) {
  (async () => {
    const { getDbRuntime } = await import("./index");
    const runtime = await getDbRuntime();
    const res = await seedMarketplaceDemo(runtime.db);
    await runtime.close();
    console.log("Marketplace seed complete:", res);
  })().catch((err) => {
    console.error("Marketplace seed failed:", err);
    process.exit(1);
  });
}
