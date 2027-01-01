import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  marketplaceBookings,
  owners,
  roleAssignments,
  venues,
  type AdminRole,
  type MarketplaceRole,
} from "@/db/schema";
import { AppError } from "@/lib/http";

export const MANAGER_PERMISSIONS = [
  "bookings.view",
  "bookings.approve",
  "bookings.manage",
  "pricing.manage",
  "schedules.manage",
  "staff.manage",
  "finance.view",
  "collections.record",
  "noshow.mark",
  "offline.create",
  "checkin.qr",
] as const;

export const STAFF_PERMISSIONS = [
  "bookings.view",
  "bookings.approve",
  "bookings.manage",
  "checkin.qr",
  "collections.record",
  "noshow.mark",
  "offline.create",
] as const;

export type ManagerPermission = (typeof MANAGER_PERMISSIONS)[number];
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];
export type VenuePermission = ManagerPermission | StaffPermission;

export interface AdminActor {
  id: string;
  role: AdminRole;
}

/**
 * Mobile app (Flutter Android) supports CUSTOMER and STAFF only.
 * OWNER, MANAGER, and SUPER_ADMIN administration stay on the Web Portal.
 */
export function canAccessMobileApp(role: MarketplaceRole): boolean {
  return role === "CUSTOMER" || role === "STAFF";
}

export function assertMobileRoleAllowed(role: MarketplaceRole): void {
  if (!canAccessMobileApp(role)) {
    throw new AppError(
      "Please use the BookYourPlay Web Portal for this role.",
      403,
      "MOBILE_ROLE_NOT_ALLOWED"
    );
  }
}

export function assertSuperAdmin(actor: AdminActor): void {
  if (actor.role !== "SUPER_ADMIN") {
    throw new AppError(
      "Only BookYourPlay Super Admin can perform this action.",
      403,
      "PERMISSION_DENIED"
    );
  }
}

/**
 * Returns true if the admin owns the venue (directly via owners.adminUserId)
 * or holds an active OWNER role assignment for the owner/venue.
 */
export async function isOwnerOfVenue(
  db: AppDb,
  adminUserId: string,
  venueId: string
): Promise<boolean> {
  const [venueRow] = await db
    .select({
      venueId: venues.id,
      ownerId: venues.ownerId,
      ownerAdminUserId: owners.adminUserId,
    })
    .from(venues)
    .innerJoin(owners, eq(venues.ownerId, owners.id))
    .where(eq(venues.id, venueId));

  if (!venueRow) return false;
  if (venueRow.ownerAdminUserId === adminUserId) return true;

  const [assignment] = await db
    .select({ id: roleAssignments.id })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.adminUserId, adminUserId),
        eq(roleAssignments.role, "OWNER"),
        eq(roleAssignments.isActive, true),
        or(
          // Venue-specific assignment grants access strictly to this venue (even when ownerId is null)
          eq(roleAssignments.venueId, venueId),
          // Owner-wide assignment grants access to all venues of that owner strictly when venueId IS NULL
          and(
            isNull(roleAssignments.venueId),
            eq(roleAssignments.ownerId, venueRow.ownerId)
          )
        )
      )
    )
    .limit(1);

  return Boolean(assignment);
}

/**
 * Strict owner-or-super-admin guard for venue management & financial views.
 * Never allows cross-owner access.
 */
export async function assertOwnerOrSuperAdminForVenue(
  db: AppDb,
  actor: AdminActor,
  venueId: string
): Promise<void> {
  if (actor.role === "SUPER_ADMIN") return;
  if (actor.role !== "OWNER") {
    throw new AppError(
      "You do not have owner access to this venue.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }
  const owns = await isOwnerOfVenue(db, actor.id, venueId);
  if (!owns) {
    throw new AppError(
      "Cross-owner venue access is not permitted.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }
}

/**
 * Strict multi-tenant venue + granular permission guard.
 * - SUPER_ADMIN: allowed platform-wide
 * - OWNER: allowed only on owned venues
 * - MANAGER / STAFF: allowed only on explicitly assigned venues WITH the exact permission key
 */
export async function assertVenuePermission(
  db: AppDb,
  actor: AdminActor,
  venueId: string,
  requiredPermission: VenuePermission
): Promise<void> {
  if (actor.role === "SUPER_ADMIN") return;

  if (actor.role === "OWNER") {
    const owns = await isOwnerOfVenue(db, actor.id, venueId);
    if (!owns) {
      throw new AppError(
        "Cross-owner venue access is not permitted.",
        403,
        "TENANT_ACCESS_DENIED"
      );
    }
    return;
  }

  const [assignment] = await db
    .select({
      id: roleAssignments.id,
      role: roleAssignments.role,
      permissions: roleAssignments.permissions,
    })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.adminUserId, actor.id),
        eq(roleAssignments.venueId, venueId),
        eq(roleAssignments.role, actor.role),
        eq(roleAssignments.isActive, true)
      )
    );

  if (!assignment) {
    throw new AppError(
      "You are not assigned to this venue.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }

  const perms = Array.isArray(assignment.permissions) ? assignment.permissions : [];
  // Approved Decision #2: bookings.approve is strictly explicit opt-in granted by
  // Super Admin (default OFF). Never implicitly derived from bookings.view.
  if (!perms.includes(requiredPermission)) {
    throw new AppError(
      `Missing required permission: ${requiredPermission}.`,
      403,
      "PERMISSION_DENIED"
    );
  }
}

/**
 * Returns the venue IDs assigned to a STAFF or MANAGER (or owned by an OWNER).
 */
export async function getAssignedVenueIds(
  db: AppDb,
  actor: AdminActor
): Promise<string[]> {
  if (actor.role === "SUPER_ADMIN") {
    const all = await db.select({ id: venues.id }).from(venues);
    return all.map((v) => v.id);
  }

  if (actor.role === "OWNER") {
    const [directOwned, ownerAssignments] = await Promise.all([
      db
        .select({ id: venues.id })
        .from(venues)
        .innerJoin(owners, eq(venues.ownerId, owners.id))
        .where(eq(owners.adminUserId, actor.id)),
      db
        .select({
          ownerId: roleAssignments.ownerId,
          venueId: roleAssignments.venueId,
        })
        .from(roleAssignments)
        .where(
          and(
            eq(roleAssignments.adminUserId, actor.id),
            eq(roleAssignments.role, "OWNER"),
            eq(roleAssignments.isActive, true)
          )
        ),
    ]);

    const ids = new Set<string>(directOwned.map((v) => v.id));
    const delegatedOwnerIds = new Set<string>();
    for (const row of ownerAssignments) {
      if (row.venueId) ids.add(row.venueId);
      else if (row.ownerId) delegatedOwnerIds.add(row.ownerId);
    }
    if (delegatedOwnerIds.size > 0) {
      const assignedOwnerVenues = await db
        .select({ id: venues.id })
        .from(venues)
        .where(inArray(venues.ownerId, Array.from(delegatedOwnerIds)));
      for (const v of assignedOwnerVenues) ids.add(v.id);
    }
    return Array.from(ids);
  }

  const assigned = await db
    .select({ venueId: roleAssignments.venueId })
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.adminUserId, actor.id),
        eq(roleAssignments.role, actor.role),
        eq(roleAssignments.isActive, true)
      )
    );

  return assigned
    .map((r) => r.venueId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/**
 * Strict ownership guard for customer-facing booking, receipt, dispute, and review routes.
 */
export async function assertCustomerOwnsBooking(
  db: AppDb,
  customerId: string,
  bookingId: string
): Promise<typeof marketplaceBookings.$inferSelect> {
  const [booking] = await db
    .select()
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, bookingId));

  if (!booking) {
    throw new AppError("Booking not found.", 404, "NOT_FOUND");
  }
  if (booking.customerId !== customerId) {
    throw new AppError("Booking not found.", 404, "NOT_FOUND");
  }
  return booking;
}

/**
 * Strict owner financial access guard: prevents reading another owner's ledger or commission balance.
 */
export async function assertOwnerFinancialAccess(
  db: AppDb,
  actor: AdminActor,
  targetOwnerId: string
): Promise<void> {
  if (actor.role === "SUPER_ADMIN") return;
  if (actor.role !== "OWNER") {
    throw new AppError(
      "Only the venue owner or Super Admin can access owner financial records.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }
  const [owner] = await db
    .select({ id: owners.id, adminUserId: owners.adminUserId })
    .from(owners)
    .where(eq(owners.id, targetOwnerId));

  if (!owner || owner.adminUserId !== actor.id) {
    throw new AppError(
      "Cross-owner financial access is not permitted.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }
}

/**
 * Legacy turf authorization guard backed by venues.legacyTurfId.
 * - SUPER_ADMIN: platform-wide access (including unlinked legacy turfs).
 * - OWNER / MANAGER / STAFF: allowed ONLY if the legacy turf is linked to a venue
 *   where the actor passes assertVenuePermission(requiredPermission).
 * Fails closed (403) for unlinked legacy turfs.
 */
export async function assertLegacyTurfPermission(
  db: AppDb,
  actor: AdminActor,
  turfId: string,
  requiredPermission: VenuePermission
): Promise<{ venueId: string | null }> {
  if (actor.role === "SUPER_ADMIN") {
    const [linked] = await db
      .select({ id: venues.id })
      .from(venues)
      .where(eq(venues.legacyTurfId, turfId));
    return { venueId: linked?.id ?? null };
  }

  const [linked] = await db
    .select({ id: venues.id })
    .from(venues)
    .where(eq(venues.legacyTurfId, turfId));

  if (!linked) {
    throw new AppError(
      "You are not authorized to access this venue.",
      403,
      "TENANT_ACCESS_DENIED"
    );
  }

  await assertVenuePermission(db, actor, linked.id, requiredPermission);
  return { venueId: linked.id };
}

/**
 * Returns legacy turf IDs the actor is authorized to access for a given permission.
 * - Returns null for SUPER_ADMIN (platform-wide, no filter required).
 * - Returns string[] (possibly empty) for OWNER / MANAGER / STAFF.
 */
export async function getAuthorizedLegacyTurfIds(
  db: AppDb,
  actor: AdminActor,
  requiredPermission: VenuePermission
): Promise<string[] | null> {
  if (actor.role === "SUPER_ADMIN") return null;

  let venueIds: string[] = [];
  if (actor.role === "OWNER") {
    venueIds = await getAssignedVenueIds(db, actor);
  } else {
    const assigned = await db
      .select({
        venueId: roleAssignments.venueId,
        permissions: roleAssignments.permissions,
      })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.adminUserId, actor.id),
          eq(roleAssignments.role, actor.role),
          eq(roleAssignments.isActive, true)
        )
      );
    venueIds = assigned
      .filter((r) => {
        const perms = Array.isArray(r.permissions) ? r.permissions : [];
        return Boolean(r.venueId) && perms.includes(requiredPermission);
      })
      .map((r) => r.venueId as string);
  }

  if (venueIds.length === 0) return [];

  const linked = await db
    .select({ legacyTurfId: venues.legacyTurfId })
    .from(venues)
    .where(
      and(inArray(venues.id, venueIds), isNotNull(venues.legacyTurfId))
    );

  return Array.from(
    new Set(
      linked
        .map((r) => r.legacyTurfId)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  );
}
