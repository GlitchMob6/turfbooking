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

  const res = NextResponse.next();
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
