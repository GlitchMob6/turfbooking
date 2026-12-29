import { env } from "@/lib/env";
import { AppError } from "@/lib/http";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const CLOCK_SKEW_SECONDS = 60;
const DEFAULT_JWKS_CACHE_MS = 60 * 60 * 1000; // 1 hour

export interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: true;
  name: string | null;
  picture: string | null;
}

interface JwksCacheEntry {
  keys: GoogleJwk[];
  expiresAtMs: number;
}

let jwksCache: JwksCacheEntry | null = null;

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + "=".repeat(padLen);
  const bin = atob(base64);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(input: string): T {
  const bytes = base64UrlToUint8Array(input);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_JWKS_CACHE_MS;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_JWKS_CACHE_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_JWKS_CACHE_MS;
  return Math.min(seconds * 1000, 24 * 60 * 60 * 1000);
}

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (!forceRefresh && jwksCache && jwksCache.expiresAtMs > now) {
    return jwksCache.keys;
  }

  const res = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new AppError(
      "Unable to verify Google sign-in right now. Please try again.",
      503,
      "GOOGLE_AUTH_UNAVAILABLE"
    );
  }

  const data = (await res.json()) as { keys?: GoogleJwk[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new AppError(
      "Invalid Google verification keys.",
      503,
      "GOOGLE_AUTH_UNAVAILABLE"
    );
  }

  jwksCache = {
    keys: data.keys,
    expiresAtMs: now + parseMaxAgeMs(res.headers.get("cache-control")),
  };
  return jwksCache.keys;
}

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("https://")) return null;
  if (raw.length > 1024) return null;
  return raw;
}

/**
 * Sanitizes a Google display name so it fits BYT's player display-name convention.
 * Returns null if the name is missing or too short so the user completes the username step.
 */
export function sanitizeGoogleDisplayName(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9 ._-]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 40)
    .trim();
  if (cleaned.length < 2) return null;
  if (!/^[a-zA-Z0-9]/.test(cleaned)) return null;
  return cleaned;
}

export function resetGoogleJwksCacheForTests(): void {
  jwksCache = null;
}

/**
 * Cryptographically verifies a Google ID token (RS256) using the standard
 * Web Crypto API (zero Node-only dependencies; compatible with Cloudflare Workers).
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options?: {
    allowedAudiencesOverride?: string[];
    jwksLoader?: (forceRefresh: boolean) => Promise<GoogleJwk[]>;
    now?: Date;
  }
): Promise<VerifiedGoogleIdentity> {
  const allowedAudiences =
    options?.allowedAudiencesOverride ?? env.GOOGLE_ALLOWED_CLIENT_IDS;
  if (allowedAudiences.length === 0) {
    throw new AppError(
      "Google Sign-In is not configured on this server.",
      503,
      "GOOGLE_AUTH_DISABLED"
    );
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new AppError("Invalid Google ID token format.", 401, "GOOGLE_TOKEN_INVALID");
  }
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw new AppError("Invalid Google ID token.", 401, "GOOGLE_TOKEN_INVALID");
  }

  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new AppError("Malformed Google ID token.", 401, "GOOGLE_TOKEN_INVALID");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new AppError("Unsupported Google token algorithm.", 401, "GOOGLE_TOKEN_INVALID");
  }

  const loader = options?.jwksLoader ?? fetchGoogleJwks;
  let keys = await loader(false);
  let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) {
    // Handle Google signing key rotation once
    keys = await loader(true);
    jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  }
  if (!jwk) {
    throw new AppError("Google signing key not found.", 401, "GOOGLE_TOKEN_INVALID");
  }

  let signatureValid = false;
  try {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlToUint8Array(sigB64);
    signatureValid = await globalThis.crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      signature,
      signingInput
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new AppError(
      "Google ID token signature verification failed.",
      401,
      "GOOGLE_TOKEN_INVALID"
    );
  }

  const iss = typeof payload.iss === "string" ? payload.iss : "";
  if (!GOOGLE_ISSUERS.has(iss)) {
    throw new AppError("Invalid Google token issuer.", 401, "GOOGLE_TOKEN_INVALID");
  }

  const aud = typeof payload.aud === "string" ? payload.aud : "";
  if (!aud || !allowedAudiences.includes(aud)) {
    throw new AppError("Invalid Google token audience.", 401, "GOOGLE_TOKEN_INVALID");
  }

  const nowSec = Math.floor((options?.now ?? new Date()).getTime() / 1000);
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  const iat = typeof payload.iat === "number" ? payload.iat : 0;
  if (exp <= nowSec - CLOCK_SKEW_SECONDS) {
    throw new AppError("Google ID token has expired.", 401, "GOOGLE_TOKEN_INVALID");
  }
  if (iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new AppError("Google ID token issued in the future.", 401, "GOOGLE_TOKEN_INVALID");
  }

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const rawEmail = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!sub || !rawEmail) {
    throw new AppError("Google token missing account identity.", 401, "GOOGLE_TOKEN_INVALID");
  }

  const emailVerified =
    payload.email_verified === true || payload.email_verified === "true";
  if (!emailVerified) {
    throw new AppError(
      "Please verify your email address with Google before signing in.",
      403,
      "GOOGLE_EMAIL_UNVERIFIED"
    );
  }

  return {
    sub,
    email: rawEmail,
    emailVerified: true,
    name: typeof payload.name === "string" ? payload.name : null,
    picture: sanitizeAvatarUrl(payload.picture),
  };
}
