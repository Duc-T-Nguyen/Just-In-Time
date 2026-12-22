import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/auth/auth.config";

/**
 * Proxy (formerly middleware): first line of defense.
 *  - Unauthenticated /api/* requests (except public ones) → 401 JSON.
 *  - Unauthenticated page requests → redirect to /login.
 * Route Handlers additionally enforce auth via `withAuth` (defense in depth).
 */
const { auth } = NextAuth(authConfig);

const PUBLIC_API_PREFIXES = ["/api/auth", "/api/health", "/api/orchestrator/sweep"];
const PUBLIC_PAGES = ["/", "/login", "/signup"];

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isAuthed = Boolean(req.auth?.user);

  if (pathname.startsWith("/api/")) {
    if (PUBLIC_API_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
      return NextResponse.next();
    }
    if (!isAuthed) {
      return NextResponse.json(
        { error: "unauthorized", message: "Authentication required" },
        { status: 401 },
      );
    }
    return NextResponse.next();
  }

  if (!isAuthed && !PUBLIC_PAGES.includes(pathname)) {
    const url = new URL("/login", req.nextUrl.origin);
    url.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
