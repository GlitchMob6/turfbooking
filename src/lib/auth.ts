import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, users } from "@/db/schema";
import { APP_CONFIG } from "./config";
import { env } from "./env";
import { generateSessionToken, hashSessionToken } from "./crypto";

export interface AuthenticatedUser {
  id: string;
  phoneE164: string | null;
  email: string | null;
  avatarUrl: string | null;
  authProvider: "PHONE_OTP" | "GOOGLE" | "BOTH";
  username: string | null;
  isBlocked: boolean;
  noShowCount: number;
  sessionId: string;
}

export async function createUserSession(
  userId: string,
  meta?: { ip?: string; userAgent?: string }
): Promise<{ token: string; expiresAt: Date }> {
  const db = await getDb();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(
    Date.now() + APP_CONFIG.userSessionDays * 24 * 60 * 60 * 1000
  );

  await db.insert(sessions).values({
    subjectType: "USER",
    subjectId: userId,
    tokenHash,
    expiresAt,
    ipPrefix: meta?.ip?.slice(0, 45) ?? null,
    userAgent: meta?.userAgent?.slice(0, 200) ?? null,
  });

  return { token, expiresAt };
}

export async function setUserSessionCookie(
  token: string,
  expiresAt: Date
): Promise<void> {
  const store = await cookies();
  store.set(APP_CONFIG.userCookieName, token, {
    httpOnly: true,
    secure: env.isProd && env.hasExternalPostgres,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearUserSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(APP_CONFIG.userCookieName, "", {
    httpOnly: true,
    secure: env.isProd && env.hasExternalPostgres,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const store = await cookies();
  const rawToken = store.get(APP_CONFIG.userCookieName)?.value;
  if (!rawToken) return null;

  const db = await getDb();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      sessionId: sessions.id,
      id: users.id,
      phoneE164: users.phoneE164,
      email: users.email,
      avatarUrl: users.avatarUrl,
      authProvider: users.authProvider,
      username: users.username,
      isBlocked: users.isBlocked,
      noShowCount: users.noShowCount,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.subjectId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        eq(sessions.subjectType, "USER"),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    );

  if (!row || row.isBlocked) return null;
  return row;
}

export async function revokeCurrentUserSession(): Promise<void> {
  const store = await cookies();
  const rawToken = store.get(APP_CONFIG.userCookieName)?.value;
  if (!rawToken) return;
  const db = await getDb();
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.tokenHash, hashSessionToken(rawToken)),
        eq(sessions.subjectType, "USER")
      )
    );
}
