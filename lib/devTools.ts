// Development-only tools (/dev/*, such as /dev/outbox). Unreachable outside development, by two independent
// guards: the proxy answers 404 for the whole /dev path, and each page calls notFound() itself. Both use this
// rule, so removing either guard alone still keeps the tools closed. "development" is what `next dev` sets;
// `next build`/`next start` and every deployment set "production", and the tests run as "test".

export function devToolsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "development";
}

export function isDevToolPath(path: string): boolean {
  return path === "/dev" || path.startsWith("/dev/");
}
