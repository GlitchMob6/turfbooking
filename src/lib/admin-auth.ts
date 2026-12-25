import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { authenticator } from "otplib";
import { getDb } from "@/db";
import { adminUsers, sessions, type AdminRole } from "@/db/schema";
import { APP_CONFIG } from "./config";
import { env } from "./env";
import { generateSessionToken, hashSessionToken } from "./crypto";

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  sessionId: string;
}

export function verifyTotp(secret: string, token: string): boolean {
  try {
    return authenticator.check(token.replace(/\s+/g, ""), secret);
  } catch {
    return false;
  }
}

export function generateTotpSecret(): string {
  return authenticator.generateSecret();
}

export async function createAdminSession(
  adminId: string,
  meta?: { ip?: string; userAgent?: string }
): Promise<{ token: string; expiresAt: Date }> {
  const db = await getDb();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(
    Date.now() + APP_CONFIG.adminSessionHours * 60 * 60 * 1000
  );

  await db.insert(sessions).values({
    subjectType: "ADMIN",
    subjectId: adminId,
    tokenHash,
    expiresAt,
    ipPrefix: meta?.ip?.slice(0, 45) ?? null,
    userAgent: meta?.userAgent?.slice(0, 200) ?? null,
  });

  return { token, expiresAt };
}

export async function setAdminSessionCookie(
  token: string,
  expiresAt: Date
): Promise<void> {
  const store = await cookies();
  store.set(APP_CONFIG.adminCookieName, token, {
    httpOnly: true,
    secure: env.isProd && env.hasExternalPostgres,
    sameSite: "strict",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearAdminSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(APP_CONFIG.adminCookieName, "", {
    httpOnly: true,
    secure: env.isProd && env.hasExternalPostgres,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentAdmin(): Promise<AuthenticatedAdmin | null> {
  const store = await cookies();
  const rawToken = store.get(APP_CONFIG.adminCookieName)?.value;
  if (!rawToken) return null;

  const db = await getDb();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      sessionId: sessions.id,
      id: adminUsers.id,
      email: adminUsers.email,
      name: adminUsers.name,
      role: adminUsers.role,
      isActive: adminUsers.isActive,
    })
    .from(sessions)
    .innerJoin(adminUsers, eq(sessions.subjectId, adminUsers.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        eq(sessions.subjectType, "ADMIN"),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    );

  if (!row || !row.isActive) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    sessionId: row.sessionId,
  };
}

export async function revokeCurrentAdminSession(): Promise<void> {
  const store = await cookies();
  const rawToken = store.get(APP_CONFIG.adminCookieName)?.value;
  if (!rawToken) return;
  const db = await getDb();
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.tokenHash, hashSessionToken(rawToken)),
        eq(sessions.subjectType, "ADMIN")
      )
    );
}
