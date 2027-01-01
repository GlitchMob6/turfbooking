import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isLegacyRoutesEnabled } from "./env";
import { logger } from "./logger";

export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status = 400, code = "BAD_REQUEST") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function assertLegacyRoutesEnabled(): void {
  if (!isLegacyRoutesEnabled()) {
    throw new AppError(
      "This legacy endpoint is disabled in production.",
      410,
      "LEGACY_ROUTE_DISABLED"
    );
  }
}

export function jsonError(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: err.issues[0]?.message ?? "Invalid request payload.",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  logger.error("api_error", {
    errorName: err instanceof Error ? err.name : "UnknownError",
    message,
  });
  return NextResponse.json(
    {
      error:
        process.env.NODE_ENV === "production"
          ? "Something went wrong. Please try again."
          : message,
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}

/**
 * Strict CSRF Origin guard for state-mutating cookie-authenticated requests.
 * Rejects missing Origin (unless Sec-Fetch-Site: same-origin) and mismatched hosts.
 * Callers must only skip this check for non-cookie auth after verifying the
 * credential (e.g., Bearer JWT verified as authMode === "BEARER" or verified webhook HMAC).
 */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) {
    const fetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
    if (fetchSite === "same-origin") return;
    throw new AppError("Missing request origin.", 403, "CSRF_BLOCKED");
  }

  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  let expectedHost = forwardedHost || req.headers.get("host")?.trim() || "";
  if (!expectedHost) {
    try {
      expectedHost = new URL(req.url).host;
    } catch {
      expectedHost = "";
    }
  }
  if (!expectedHost) {
    throw new AppError("Unable to verify request host.", 403, "CSRF_BLOCKED");
  }

  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
      throw new AppError("Invalid request origin protocol.", 403, "CSRF_BLOCKED");
    }
    if (parsedOrigin.host.toLowerCase() !== expectedHost.toLowerCase()) {
      throw new AppError("Cross-origin request blocked.", 403, "CSRF_BLOCKED");
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("Invalid request origin.", 403, "CSRF_BLOCKED");
  }
}
