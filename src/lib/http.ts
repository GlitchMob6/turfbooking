import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status = 400, code = "BAD_REQUEST") {
    super(message);
    this.status = status;
    this.code = code;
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
  console.error("[API ERROR]", err);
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
 * Lightweight CSRF Origin guard for state-mutating cookie-authenticated requests.
 * Exempts webhook endpoints and non-browser API clients without an Origin header
 * when explicitly authorized via secret/token.
 */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return;
  try {
    const originHost = new URL(origin).host;
    if (originHost !== host) {
      throw new AppError("Cross-origin request blocked.", 403, "CSRF_BLOCKED");
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("Invalid request origin.", 403, "CSRF_BLOCKED");
  }
}
