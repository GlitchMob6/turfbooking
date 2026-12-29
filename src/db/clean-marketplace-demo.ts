import { and, eq, inArray, or } from "drizzle-orm";
import { getDbRuntime } from "./index";
import {
  adminUsers,
  changeRequests,
  commissionLedger,
  deviceTokens,
  disputes,
  financialLedger,
  marketplaceBookings,
  owners,
  packages,
  payments,
  pricingHistory,
  receipts,
  resourceAllocations,
  resources,
  reviews,
  roleAssignments,
  sessions,
  users,
  venueHolidays,
  venuePricingRules,
  venueSchedules,
  venues,
} from "./schema";

const DEMO_VENUE_SLUGS = [
  "skyline-cricket-park",
  "metro-box-arena",
  "boundary-hub-turf",
];

const DEMO_ADMIN_EMAILS = [
  "owner.north@byt.local",
  "owner.south@byt.local",
  "manager.skyline@byt.local",
  "staff.byt@byt.local",
];

const DEMO_CUSTOMER_PHONES = ["+919876543210", "+919876500001"];

/**
 * Safely deletes seeded Bookyourplace (BYT) demo marketplace data ONLY.
 * Preserves:
 * - SUPER_ADMIN accounts & any non-demo real users/owners/venues
 * - sports ("cricket") & platform_policies
 * - legacy single-arena tables (turfs, grounds, bookings, admin@greenpitch.in, staff@greenpitch.in)
 */
async function main() {
  const confirmed = process.argv.includes("--confirm");
  if (!confirmed) {
    console.error(
      "Refusing to delete demo marketplace data without --confirm.\n" +
        "Usage: npm run db:clean-demo -- --confirm"
    );
    process.exit(1);
  }

  const runtime = await getDbRuntime();
  try {
    const summary = await runtime.db.transaction(async (tx) => {
      const demoAdminRows = await tx
        .select({ id: adminUsers.id, email: adminUsers.email })
        .from(adminUsers)
        .where(
          and(
            inArray(adminUsers.email, DEMO_ADMIN_EMAILS),
            or(
              eq(adminUsers.role, "OWNER"),
              eq(adminUsers.role, "MANAGER"),
              eq(adminUsers.role, "STAFF")
            )
          )
        );
      const demoAdminIds = demoAdminRows.map((a) => a.id);

      const demoOwnerRows =
        demoAdminIds.length > 0
          ? await tx
              .select({ id: owners.id })
              .from(owners)
              .where(inArray(owners.adminUserId, demoAdminIds))
          : [];
      const demoOwnerIds = demoOwnerRows.map((o) => o.id);

      const venueConditions = [inArray(venues.slug, DEMO_VENUE_SLUGS)];
      if (demoOwnerIds.length > 0) {
        venueConditions.push(inArray(venues.ownerId, demoOwnerIds));
      }
      const demoVenueRows = await tx
        .select({ id: venues.id, slug: venues.slug })
        .from(venues)
        .where(or(...venueConditions));
      const demoVenueIds = demoVenueRows.map((v) => v.id);

      let deletedBookings = 0;
      if (demoVenueIds.length > 0) {
        const bookingRows = await tx
          .select({ id: marketplaceBookings.id })
          .from(marketplaceBookings)
          .where(inArray(marketplaceBookings.venueId, demoVenueIds));
        const bookingIds = bookingRows.map((b) => b.id);

        if (bookingIds.length > 0) {
          await tx.delete(reviews).where(inArray(reviews.bookingId, bookingIds));
          await tx.delete(disputes).where(inArray(disputes.bookingId, bookingIds));
          await tx.delete(receipts).where(inArray(receipts.bookingId, bookingIds));
          await tx
            .delete(commissionLedger)
            .where(inArray(commissionLedger.bookingId, bookingIds));
          await tx
            .delete(financialLedger)
            .where(inArray(financialLedger.bookingId, bookingIds));
          await tx
            .delete(payments)
            .where(inArray(payments.marketplaceBookingId, bookingIds));
          await tx
            .delete(resourceAllocations)
            .where(inArray(resourceAllocations.bookingId, bookingIds));
          await tx
            .delete(marketplaceBookings)
            .where(inArray(marketplaceBookings.id, bookingIds));
          deletedBookings = bookingIds.length;
        }

        await tx.delete(reviews).where(inArray(reviews.venueId, demoVenueIds));
        await tx.delete(disputes).where(inArray(disputes.venueId, demoVenueIds));
        await tx.delete(receipts).where(inArray(receipts.venueId, demoVenueIds));
        await tx
          .delete(commissionLedger)
          .where(inArray(commissionLedger.venueId, demoVenueIds));
        await tx
          .delete(financialLedger)
          .where(inArray(financialLedger.venueId, demoVenueIds));
        await tx
          .delete(changeRequests)
          .where(inArray(changeRequests.venueId, demoVenueIds));
        await tx
          .delete(pricingHistory)
          .where(inArray(pricingHistory.venueId, demoVenueIds));
        await tx
          .delete(venuePricingRules)
          .where(inArray(venuePricingRules.venueId, demoVenueIds));
        await tx
          .delete(venueHolidays)
          .where(inArray(venueHolidays.venueId, demoVenueIds));
        await tx
          .delete(venueSchedules)
          .where(inArray(venueSchedules.venueId, demoVenueIds));
        await tx
          .delete(roleAssignments)
          .where(inArray(roleAssignments.venueId, demoVenueIds));
        // Cascades to package_resources
        await tx.delete(packages).where(inArray(packages.venueId, demoVenueIds));
        await tx.delete(resources).where(inArray(resources.venueId, demoVenueIds));
        await tx.delete(venues).where(inArray(venues.id, demoVenueIds));
      }

      if (demoOwnerIds.length > 0) {
        await tx
          .delete(commissionLedger)
          .where(inArray(commissionLedger.ownerId, demoOwnerIds));
        await tx
          .delete(financialLedger)
          .where(inArray(financialLedger.ownerId, demoOwnerIds));
        await tx
          .delete(changeRequests)
          .where(inArray(changeRequests.ownerId, demoOwnerIds));
        await tx
          .delete(roleAssignments)
          .where(inArray(roleAssignments.ownerId, demoOwnerIds));
        await tx.delete(owners).where(inArray(owners.id, demoOwnerIds));
      }

      if (demoAdminIds.length > 0) {
        await tx
          .delete(roleAssignments)
          .where(inArray(roleAssignments.adminUserId, demoAdminIds));
        await tx
          .delete(sessions)
          .where(
            and(
              eq(sessions.subjectType, "ADMIN"),
              inArray(sessions.subjectId, demoAdminIds)
            )
          );
        await tx
          .delete(deviceTokens)
          .where(
            and(
              eq(deviceTokens.subjectType, "ADMIN"),
              inArray(deviceTokens.subjectId, demoAdminIds)
            )
          );
        await tx.delete(adminUsers).where(inArray(adminUsers.id, demoAdminIds));
      }

      // Remove demo customers ONLY if they have zero remaining marketplace bookings
      const demoCustomerRows = await tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.phoneE164, DEMO_CUSTOMER_PHONES));

      let deletedCustomers = 0;
      for (const c of demoCustomerRows) {
        const remaining = await tx
          .select({ id: marketplaceBookings.id })
          .from(marketplaceBookings)
          .where(eq(marketplaceBookings.customerId, c.id))
          .limit(1);
        if (remaining.length > 0) continue;

        await tx
          .delete(sessions)
          .where(and(eq(sessions.subjectType, "USER"), eq(sessions.subjectId, c.id)));
        await tx
          .delete(deviceTokens)
          .where(
            and(
              eq(deviceTokens.subjectType, "USER"),
              eq(deviceTokens.subjectId, c.id)
            )
          );
        await tx.delete(users).where(eq(users.id, c.id));
        deletedCustomers += 1;
      }

      return {
        driver: runtime.driver,
        deletedVenues: demoVenueRows.map((v) => v.slug),
        deletedOwners: demoOwnerIds.length,
        deletedDemoAdmins: demoAdminRows.map((a) => a.email),
        deletedBookings,
        deletedCustomers,
      };
    });

    console.log("Demo marketplace cleanup complete:", JSON.stringify(summary, null, 2));
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error("Cleanup failed:", err);
  process.exit(1);
});
