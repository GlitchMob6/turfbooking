import { NextResponse, type NextRequest } from "next/server";
import { APP_CONFIG } from "@/lib/config";

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Fast edge redirect for unauthenticated admin page requests.
  // Note: Every admin API route & Server Component ALSO verifies the DB session & role.
  if (pathname.startsWith("/admin") && pathname !== "/admin/login") {
    const hasCookie = req.cookies.get(APP_CONFIG.adminCookieName)?.value;
    if (!hasCookie) {
      const loginUrl = new URL("/admin/login", req.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  const incomingRequestId = req.headers.get("x-request-id")?.trim();
  const requestId =
    incomingRequestId && /^[A-Za-z0-9._-]{8,64}$/.test(incomingRequestId)
      ? incomingRequestId
      : crypto.randomUUID();

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-request-id", requestId);

  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set("X-Request-Id", requestId);
  if (pathname.startsWith("/api/")) {
    res.headers.set("X-Content-Type-Options", "nosniff");
    const isPublicCatalogRead =
      req.method === "GET" &&
      (pathname === "/api/config" || pathname === "/api/venues");
    if (!isPublicCatalogRead) {
      res.headers.set("Cache-Control", "no-store");
    }
  }
  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/api/:path*"],
};
