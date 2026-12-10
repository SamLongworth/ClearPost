import type { NextConfig } from "next";
import { staticSecurityHeaders } from "./lib/security/headers";

// HSTS only where the site is served over https: on Vercel (staging and production), never on localhost.
const deployed = process.env.VERCEL === "1" || !!process.env.CLEARPOST_ENV?.trim();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    // The Content Security Policy is per request (a nonce), so it is set in proxy.ts, not here.
    return [{ source: "/:path*", headers: staticSecurityHeaders({ hsts: deployed }) }];
  },
};

export default nextConfig;
