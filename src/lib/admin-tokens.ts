import crypto from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  adminUsers,
  auditLogs,
  passwordResetTokens,
  sessions,
} from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/http";

export const INVITE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

export function hashActionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Generates a single-use CSPRNG setup/reset token for an admin/owner/staff account.
 * - Stores ONLY the SHA-256 hash in password_reset_tokens.
 * - Revokes all active sessions immediately and sets mustChangePassword = true.
 * - Returns the raw token & setup URL ONCE so Super Admin UI can display it once
 *   until a transactional email provider is configured (Approved Decision #9).
 * - Never logs the raw token or setup URL.
 */
export async function issueAdminActionToken(
  db: AppDb,
  params: {
    adminUserId: string;
    purpose: "INVITE" | "RESET";
    createdByAdminId: string;
    actorLabel: string;
    now?: Date;
  }
): Promise<{
  token: string;
  setupUrl: string;
  expiresAt: Date;
  purpose: "INVITE" | "RESET";
}> {
  const now = params.now ?? new Date();
  const ttlMs =
    params.purpose === "INVITE" ? INVITE_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashActionToken(rawToken);

  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: adminUsers.id, email: adminUsers.email })
      .from(adminUsers)
      .where(eq(adminUsers.id, params.adminUserId));
    if (!target) {
      throw new AppError("Account not found.", 404, "NOT_FOUND");
    }

    // Invalidate any previously unconsumed tokens for this account
    await tx
      .update(passwordResetTokens)
      .set({ consumedAt: now })
      .where(
        and(
          eq(passwordResetTokens.adminUserId, params.adminUserId),
          isNull(passwordResetTokens.consumedAt)
        )
      );

    await tx.insert(passwordResetTokens).values({
      adminUserId: params.adminUserId,
      tokenHash,
      purpose: params.purpose,
      expiresAt,
      createdByAdminId: params.createdByAdminId,
      createdAt: now,
    });

    await tx
      .update(adminUsers)
      .set({ mustChangePassword: true, updatedAt: now })
      .where(eq(adminUsers.id, params.adminUserId));

    // Revoke all active web cookies & mobile refresh tokens immediately
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.subjectType, "ADMIN"),
          eq(sessions.subjectId, params.adminUserId),
          isNull(sessions.revokedAt)
        )
      );

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: params.createdByAdminId,
      actorLabel: params.actorLabel,
      action:
        params.purpose === "INVITE"
          ? "ADMIN_INVITE_TOKEN_ISSUED"
          : "ADMIN_RESET_TOKEN_ISSUED",
      entityType: "admin_user",
      entityId: params.adminUserId,
      afterJson: { purpose: params.purpose, expiresAt: expiresAt.toISOString() },
      createdAt: now,
    });
  });

  const baseUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const setupUrl = `${baseUrl}/portal/change-password?token=${encodeURIComponent(
    rawToken
  )}`;

  return { token: rawToken, setupUrl, expiresAt, purpose: params.purpose };
}

/**
 * Atomically consumes a single-use invite/reset token, sets a new password hash,
 * clears mustChangePassword, and revokes all active sessions.
 */
export async function consumeAdminActionToken(
  db: AppDb,
  params: { rawToken: string; newPassword: string; ip?: string; now?: Date }
): Promise<{ adminUserId: string; purpose: "INVITE" | "RESET" }> {
  const now = params.now ?? new Date();
  if (!params.rawToken || params.rawToken.trim().length < 20) {
    throw new AppError("Invalid or expired setup link.", 400, "TOKEN_INVALID");
  }
  if (!params.newPassword || params.newPassword.length < 10) {
    throw new AppError(
      "Password must be at least 10 characters long.",
      400,
      "VALIDATION_ERROR"
    );
  }

  const tokenHash = hashActionToken(params.rawToken.trim());
  const nextPasswordHash = hashPassword(params.newPassword);

  return db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(passwordResetTokens)
      .set({ consumedAt: now })
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.consumedAt),
          gt(passwordResetTokens.expiresAt, now)
        )
      )
      .returning();

    if (!consumed) {
      throw new AppError(
        "This setup link is invalid, expired, or has already been used.",
        400,
        "TOKEN_INVALID"
      );
    }

    await tx
      .update(adminUsers)
      .set({
        passwordHash: nextPasswordHash,
        mustChangePassword: false,
        passwordChangedAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(eq(adminUsers.id, consumed.adminUserId));

    // Revoke all existing sessions after password change
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.subjectType, "ADMIN"),
          eq(sessions.subjectId, consumed.adminUserId),
          isNull(sessions.revokedAt)
        )
      );

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: consumed.adminUserId,
      actorLabel: consumed.adminUserId,
      action:
        consumed.purpose === "INVITE"
          ? "ADMIN_PASSWORD_SET_VIA_INVITE"
          : "ADMIN_PASSWORD_RESET_COMPLETED",
      entityType: "admin_user",
      entityId: consumed.adminUserId,
      ip: params.ip ?? null,
      createdAt: now,
    });

    return {
      adminUserId: consumed.adminUserId,
      purpose: consumed.purpose,
    };
  });
}
