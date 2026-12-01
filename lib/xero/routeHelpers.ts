import "server-only";
import { NextResponse, type NextRequest } from "next/server";

/** 303 redirect to a path on this site. */
export function redirectTo(req: NextRequest, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, req.nextUrl.origin), 303);
}

/** Rejects cross-site form posts. Browsers always send Origin on POST. */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  return origin !== null && origin === req.nextUrl.origin;
}
