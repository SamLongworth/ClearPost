/*
  Security headers (Week 4 stage B).

  - Static headers on every response (next.config.ts): no MIME sniffing, no framing by other sites, a strict
    referrer policy (invitation links carry a one-time token in the URL), no camera, microphone or location,
    and, on deployments, HSTS.
  - A Content Security Policy on every page (proxy.ts), with a fresh nonce per request: scripts run only if
    Next.js put them there (nonce + strict-dynamic). The browser may talk only to this site and its Supabase
    project. Inline style attributes are allowed (style-src 'unsafe-inline'); inline scripts are not.
  There is deliberately NO form-action directive. With it, the first staging deploy's Connect Xero button did
  nothing: Chrome applies form-action to every hop of the redirect chain after a form post, and an OAuth
  sign-in is exactly that (our server redirects to Xero, which redirects on). Scripts are what the policy is
  really for, and those stay locked down by the nonce.
  The invoice document is shown in an iframe from this site, so framing by this site itself is allowed.
*/

export function contentSecurityPolicy(opts: { nonce: string; supabaseUrl: string | undefined; dev: boolean }): string {
  let supabase = "";
  try {
    if (opts.supabaseUrl) {
      const u = new URL(opts.supabaseUrl);
      supabase = ` ${u.origin} ${u.protocol === "https:" ? "wss" : "ws"}://${u.host}`;
    }
  } catch {
    supabase = "";
  }
  return [
    "default-src 'self'",
    // 'unsafe-eval' only under `next dev` (React's development tooling); never on a deployment.
    `script-src 'self' 'nonce-${opts.nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${supabase}`,
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    ...(opts.dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** A fresh nonce for each request (128 random bits, base64). */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function staticSecurityHeaders(opts: { hsts: boolean }): { key: string; value: string }[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "SAMEORIGIN" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-DNS-Prefetch-Control", value: "off" },
    // One year, this host only (no includeSubDomains: the domain's other subdomains are not ours to decide).
    ...(opts.hsts ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
  ];
}
