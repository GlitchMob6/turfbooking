import crypto from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  sessions,
  users,
  adminUsers,
  type MarketplaceRole,
} from "@/db/schema";
import { generateSessionToken, hashSessionToken } from "@/lib/crypto";
import { getJwtSecret } from "@/lib/env";
import { AppError } from "@/lib/http";
import { assertMobileRoleAllowed } from "./permissions";

const JWT_ISSUER = "bookyourplace-api";
const JWT_AUDIENCE = "bookyourplace-mobile";
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const CUSTOMER_REFRESH_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days
export const STAFF_REFRESH_TTL_SECONDS = 12 * 60 * 60; // 12 hours

export interface AccessJwtClaims {
  sub: string;
  role: "CUSTOMER" | "STAFF";
  sid: string;
  typ: "access";
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Uint8Array): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

async function signHs256(message: string, secret: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message)
  );
  return base64UrlEncode(new Uint8Array(sig));
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Signs a short-lived (15m) HS256 JWT using standard Web Crypto API
 * (zero extra dependencies, works identically on Node.js & Cloudflare Workers).
 */
export async function signAccessJwt(params: {
  subjectId: string;
  role: "CUSTOMER" | "STAFF";
  familyId: string;
  now?: Date;
  secretOverride?: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const nowSec = Math.floor((params.now ?? new Date()).getTime() / 1000);
  const expSec = nowSec + ACCESS_TOKEN_TTL_SECONDS;
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload: AccessJwtClaims = {
    sub: params.subjectId,
    role: params.role,
    sid: params.familyId,
    typ: "access",
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: nowSec,
    exp: expSec,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const sig = await signHs256(signingInput, params.secretOverride ?? getJwtSecret());
  return {
    token: `${signingInput}.${sig}`,
    expiresAt: new Date(expSec * 1000),
  };
}

/**
 * Strictly verifies signature, algorithm, issuer, audience, token type, and expiry.
 */
export async function verifyAccessJwt(
  token: string,
  options?: { now?: Date; secretOverride?: string }
): Promise<AccessJwtClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AppError("Invalid access token.", 401, "UNAUTHORIZED");
  }
  const [headerB64, bodyB64, sigB64] = parts;
  if (!headerB64 || !bodyB64 || !sigB64) {
    throw new AppError("Invalid access token.", 401, "UNAUTHORIZED");
  }

  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(base64UrlDecode(headerB64)) as { alg?: string; typ?: string };
  } catch {
    throw new AppError("Invalid access token header.", 401, "UNAUTHORIZED");
  }
  if (header.alg !== "HS256") {
    throw new AppError("Unsupported token algorithm.", 401, "UNAUTHORIZED");
  }

  const expectedSig = await signHs256(
    `${headerB64}.${bodyB64}`,
    options?.secretOverride ?? getJwtSecret()
  );
  if (!timingSafeEqualStr(sigB64, expectedSig)) {
    throw new AppError("Invalid access token signature.", 401, "UNAUTHORIZED");
  }

  let claims: AccessJwtClaims;
  try {
    claims = JSON.parse(base64UrlDecode(bodyB64)) as AccessJwtClaims;
  } catch {
    throw new AppError("Invalid access token payload.", 401, "UNAUTHORIZED");
  }

  const nowSec = Math.floor((options?.now ?? new Date()).getTime() / 1000);
  if (
    claims.iss !== JWT_ISSUER ||
    claims.aud !== JWT_AUDIENCE ||
    claims.typ !== "access" ||
    !claims.sub ||
    !claims.sid ||
    (claims.role !== "CUSTOMER" && claims.role !== "STAFF")
  ) {
    throw new AppError("Invalid access token claims.", 401, "UNAUTHORIZED");
  }
  if (typeof claims.exp !== "number" || claims.exp <= nowSec) {
    throw new AppError("Access token expired.", 401, "TOKEN_EXPIRED");
  }

  return claims;
}

export async function issueMobileTokenPair(
  db: AppDb,
  params: {
    subjectId: string;
    role: MarketplaceRole;
    deviceName?: string;
    ip?: string;
    userAgent?: string;
    now?: Date;
  }
) {
  assertMobileRoleAllowed(params.role);
  const role = params.role as "CUSTOMER" | "STAFF";
  const now = params.now ?? new Date();
  const familyId = crypto.randomUUID();
  const rawRefresh = generateSessionToken();
  const refreshHash = hashSessionToken(rawRefresh);
  const ttlSec =
    role === "CUSTOMER" ? CUSTOMER_REFRESH_TTL_SECONDS : STAFF_REFRESH_TTL_SECONDS;
  const refreshExpiresAt = new Date(now.getTime() + ttlSec * 1000);

  await db.insert(sessions).values({
    subjectType: role === "CUSTOMER" ? "USER" : "ADMIN",
    subjectId: params.subjectId,
    tokenHash: refreshHash,
    authKind: "REFRESH",
    familyId,
    deviceName: params.deviceName?.slice(0, 120) ?? null,
    role,
    expiresAt: refreshExpiresAt,
    ipPrefix: params.ip?.slice(0, 45) ?? null,
    userAgent: params.userAgent?.slice(0, 200) ?? null,
    createdAt: now,
  });

  const access = await signAccessJwt({
    subjectId: params.subjectId,
    role,
    familyId,
    now,
  });

  return {
    accessToken: access.token,
    accessTokenExpiresAt: access.expiresAt,
    refreshToken: rawRefresh,
    refreshTokenExpiresAt: refreshExpiresAt,
    familyId,
    role,
  };
}

/**
 * Atomic refresh token rotation with REUSE DETECTION.
 * Presenting an already-rotated token revokes the entire session family immediately.
 */
export async function rotateMobileRefreshToken(
  db: AppDb,
  params: { refreshToken: string; now?: Date }
) {
  const now = params.now ?? new Date();
  const tokenHash = hashSessionToken(params.refreshToken);

  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), eq(sessions.authKind, "REFRESH")))
      .for("update");

    if (!existing) {
      throw new AppError("Invalid refresh token.", 401, "REFRESH_INVALID");
    }

    // Reuse detection: token already rotated -> possible theft!
    // MUST commit revocation instead of throwing inside the transaction (which would roll it back!).
    if (existing.revokedAt && existing.replacedBySessionId && existing.familyId) {
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(
          and(eq(sessions.familyId, existing.familyId), isNull(sessions.revokedAt))
        );
      return { ok: false as const, code: "REFRESH_REUSED" as const };
    }

    if (existing.revokedAt) {
      throw new AppError("Session revoked.", 401, "SESSION_REVOKED");
    }
    if (existing.expiresAt.getTime() <= now.getTime()) {
      throw new AppError("Refresh token expired.", 401, "REFRESH_INVALID");
    }

    const role = (existing.role ?? (existing.subjectType === "USER" ? "CUSTOMER" : "STAFF")) as MarketplaceRole;
    assertMobileRoleAllowed(role);

    // Ensure underlying account is still active/unblocked
    if (role === "CUSTOMER") {
      const [u] = await tx
        .select({ isBlocked: users.isBlocked, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, existing.subjectId));
      if (!u || u.isBlocked || u.deletedAt) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(eq(sessions.id, existing.id));
        return { ok: false as const, code: "SESSION_REVOKED" as const };
      }
    } else {
      const [a] = await tx
        .select({ isActive: adminUsers.isActive, role: adminUsers.role })
        .from(adminUsers)
        .where(eq(adminUsers.id, existing.subjectId));
      if (!a || !a.isActive) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(eq(sessions.id, existing.id));
        return { ok: false as const, code: "SESSION_REVOKED" as const };
      }
      assertMobileRoleAllowed(a.role);
    }

    const familyId = existing.familyId ?? crypto.randomUUID();
    const nextRawRefresh = generateSessionToken();
    const nextHash = hashSessionToken(nextRawRefresh);
    const ttlSec =
      role === "CUSTOMER" ? CUSTOMER_REFRESH_TTL_SECONDS : STAFF_REFRESH_TTL_SECONDS;
    const nextExpiresAt = new Date(now.getTime() + ttlSec * 1000);

    const [nextRow] = await tx
      .insert(sessions)
      .values({
        subjectType: existing.subjectType,
        subjectId: existing.subjectId,
        tokenHash: nextHash,
        authKind: "REFRESH",
        familyId,
        deviceName: existing.deviceName,
        role,
        expiresAt: nextExpiresAt,
        createdAt: now,
      })
      .returning({ id: sessions.id });

    await tx
      .update(sessions)
      .set({ revokedAt: now, replacedBySessionId: nextRow!.id })
      .where(eq(sessions.id, existing.id));

    const access = await signAccessJwt({
      subjectId: existing.subjectId,
      role: role as "CUSTOMER" | "STAFF",
      familyId,
      now,
    });

    return {
      ok: true as const,
      tokens: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt,
        refreshToken: nextRawRefresh,
        refreshTokenExpiresAt: nextExpiresAt,
        familyId,
        role: role as "CUSTOMER" | "STAFF",
      },
    };
  });

  if (!result.ok) {
    if (result.code === "REFRESH_REUSED") {
      throw new AppError(
        "Refresh token reuse detected. Please sign in again.",
        401,
        "REFRESH_REUSED"
      );
    }
    throw new AppError("Session revoked.", 401, "SESSION_REVOKED");
  }

  return result.tokens;
}

export async function revokeSessionFamily(
  db: AppDb,
  familyId: string,
  now: Date = new Date()
): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.familyId, familyId), isNull(sessions.revokedAt)));
}

/**
 * Extracts and verifies a Bearer JWT from an incoming Request if present.
 * Returns null if no Authorization header is sent (allowing caller to fall back to web cookies).
 * Throws 401 strictly if a Bearer header IS present but invalid (never falls back to cookies).
 */
export async function tryVerifyBearerFromRequest(
  req: Request
): Promise<AccessJwtClaims | null> {
  const header = req.headers.get("authorization");
  if (!header) return null;
  if (!header.startsWith("Bearer ")) {
    throw new AppError("Malformed Authorization header.", 401, "UNAUTHORIZED");
  }
  const token = header.slice(7).trim();
  if (!token) {
    throw new AppError("Missing Bearer token.", 401, "UNAUTHORIZED");
  }
  return verifyAccessJwt(token);
}
