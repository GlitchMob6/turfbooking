import { eq } from "drizzle-orm";
import { getDbRuntime } from "@/db";
import { adminUsers, users } from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { getAppEnv } from "@/lib/env";
import { seedMarketplaceDefaults } from "@/lib/marketplace/venue-service";

/**
 * Ephemeral CI / local development seed script for Playwright E2E.
 * HARD-BLOCKED in production environments.
 */
async function main() {
  if (
    getAppEnv() === "production" ||
    process.env.CASHFREE_ENV === "PRODUCTION"
  ) {
    throw new Error("Refusing to run E2E seed script in production.");
  }

  const adminEmail = (
    process.env.E2E_ADMIN_EMAIL || "e2e.admin@byp.test"
  ).toLowerCase();
  const adminPassword = process.env.E2E_ADMIN_PASSWORD || "E2eOnlyAdmin!2027";
  const customerEmail = "e2e.player@byp.test";

  const runtime = await getDbRuntime();
  try {
    const { db } = runtime;
    await seedMarketplaceDefaults(db);

    const [existingAdmin] = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.email, adminEmail));

    if (!existingAdmin) {
      await db.insert(adminUsers).values({
        email: adminEmail,
        name: "E2E Super Admin",
        role: "SUPER_ADMIN",
        passwordHash: hashPassword(adminPassword),
        isActive: true,
      });
    } else {
      await db
        .update(adminUsers)
        .set({
          role: "SUPER_ADMIN",
          passwordHash: hashPassword(adminPassword),
          isActive: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(adminUsers.id, existingAdmin.id));
    }

    let [customer] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, customerEmail));

    if (!customer) {
      const [created] = await db
        .insert(users)
        .values({
          email: customerEmail,
          phoneE164: "+919900001122",
          username: "E2E Player",
          authProvider: "GOOGLE",
        })
        .returning({ id: users.id });
      customer = created!;
    }

    console.log(
      JSON.stringify({
        seeded: true,
        adminEmail,
        customerId: customer.id,
      })
    );
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error("[E2E SEED FAILED]", err);
  process.exit(1);
});
