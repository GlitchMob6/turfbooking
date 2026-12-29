import { describe, expect, it, beforeEach } from "vitest";
import {
  resetGoogleJwksCacheForTests,
  sanitizeGoogleDisplayName,
  verifyGoogleIdToken,
  type GoogleJwk,
} from "@/lib/google-auth";

function toBase64Url(input: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function generateRsaFixture(kid: string) {
  const pair = (await globalThis.crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;

  const publicJwk = (await globalThis.crypto.subtle.exportKey(
    "jwk",
    pair.publicKey
  )) as GoogleJwk;
  publicJwk.kid = kid;
  publicJwk.alg = "RS256";
  publicJwk.use = "sig";

  async function signToken(
    payload: Record<string, unknown>,
    headerOverrides?: Record<string, unknown>
  ): Promise<string> {
    const header = { alg: "RS256", typ: "JWT", kid, ...headerOverrides };
    const headerB64 = toBase64Url(JSON.stringify(header));
    const payloadB64 = toBase64Url(JSON.stringify(payload));
    const input = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = await globalThis.crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      pair.privateKey,
      input
    );
    return `${headerB64}.${payloadB64}.${toBase64Url(sig)}`;
  }

  return { publicJwk, signToken };
}

const TEST_AUD = "123456-test.apps.googleusercontent.com";

describe("verifyGoogleIdToken (Web Crypto RS256 JWKS)", () => {
  beforeEach(() => {
    resetGoogleJwksCacheForTests();
  });

  it("accepts a valid Google ID token and normalizes email + avatar", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { publicJwk, signToken } = await generateRsaFixture("kid-1");
    const token = await signToken({
      iss: "https://accounts.google.com",
      aud: TEST_AUD,
      sub: "google-sub-001",
      email: "Player.One@Gmail.com",
      email_verified: true,
      name: "Rohit Sharma",
      picture: "https://lh3.googleusercontent.com/avatar.png",
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });

    const identity = await verifyGoogleIdToken(token, {
      allowedAudiencesOverride: [TEST_AUD],
      jwksLoader: async () => [publicJwk],
      now: new Date(nowSec * 1000),
    });

    expect(identity).toEqual({
      sub: "google-sub-001",
      email: "player.one@gmail.com",
      emailVerified: true,
      name: "Rohit Sharma",
      picture: "https://lh3.googleusercontent.com/avatar.png",
    });
  });

  it("refreshes JWKS once when kid rotates", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const oldKey = await generateRsaFixture("kid-old");
    const newKey = await generateRsaFixture("kid-new");
    const token = await newKey.signToken({
      iss: "accounts.google.com",
      aud: TEST_AUD,
      sub: "google-sub-002",
      email: "player@example.com",
      email_verified: true,
      iat: nowSec,
      exp: nowSec + 600,
    });

    let calls = 0;
    const identity = await verifyGoogleIdToken(token, {
      allowedAudiencesOverride: [TEST_AUD],
      jwksLoader: async (forceRefresh) => {
        calls++;
        return forceRefresh ? [newKey.publicJwk] : [oldKey.publicJwk];
      },
      now: new Date(nowSec * 1000),
    });

    expect(calls).toBe(2);
    expect(identity.sub).toBe("google-sub-002");
  });

  it("rejects wrong audience, wrong issuer, expired token, and tampered signature", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { publicJwk, signToken } = await generateRsaFixture("kid-sec");
    const base = {
      iss: "https://accounts.google.com",
      aud: TEST_AUD,
      sub: "sub-1",
      email: "p@example.com",
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 600,
    };
    const opts = {
      allowedAudiencesOverride: [TEST_AUD],
      jwksLoader: async () => [publicJwk],
      now: new Date(nowSec * 1000),
    };

    const wrongAud = await signToken({ ...base, aud: "other-client" });
    await expect(verifyGoogleIdToken(wrongAud, opts)).rejects.toMatchObject({
      code: "GOOGLE_TOKEN_INVALID",
    });

    const wrongIss = await signToken({ ...base, iss: "https://evil.example" });
    await expect(verifyGoogleIdToken(wrongIss, opts)).rejects.toMatchObject({
      code: "GOOGLE_TOKEN_INVALID",
    });

    const expired = await signToken({ ...base, exp: nowSec - 120 });
    await expect(verifyGoogleIdToken(expired, opts)).rejects.toMatchObject({
      code: "GOOGLE_TOKEN_INVALID",
    });

    const valid = await signToken(base);
    const parts = valid.split(".");
    const tampered = `${parts[0]}.${toBase64Url(JSON.stringify({ ...base, sub: "hacked" }))}.${parts[2]}`;
    await expect(verifyGoogleIdToken(tampered, opts)).rejects.toMatchObject({
      code: "GOOGLE_TOKEN_INVALID",
    });
  });

  it("rejects unverified Google email with 403 GOOGLE_EMAIL_UNVERIFIED", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { publicJwk, signToken } = await generateRsaFixture("kid-unverified");
    const token = await signToken({
      iss: "https://accounts.google.com",
      aud: TEST_AUD,
      sub: "sub-unverified",
      email: "unverified@example.com",
      email_verified: false,
      iat: nowSec,
      exp: nowSec + 600,
    });

    await expect(
      verifyGoogleIdToken(token, {
        allowedAudiencesOverride: [TEST_AUD],
        jwksLoader: async () => [publicJwk],
        now: new Date(nowSec * 1000),
      })
    ).rejects.toMatchObject({
      status: 403,
      code: "GOOGLE_EMAIL_UNVERIFIED",
    });
  });

  it("sanitizes Google display names cleanly", () => {
    expect(sanitizeGoogleDisplayName("Virat Kohli!")).toBe("Virat Kohli");
    expect(sanitizeGoogleDisplayName("A")).toBeNull();
    expect(sanitizeGoogleDisplayName("  ***  ")).toBeNull();
    expect(sanitizeGoogleDisplayName(null)).toBeNull();
  });
});
