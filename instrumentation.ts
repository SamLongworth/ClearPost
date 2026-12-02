import type { Instrumentation } from "next";

// Server error reporting (lib/observability/sentry.ts). Node.js runtime only; off unless SENTRY_DSN is an
// EU-region DSN.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startSentry } = await import("./lib/observability/sentryServer");
    startSentry();
  }
}

// The request (path, headers) and context are deliberately NOT passed on: only the error is reported, and
// it is scrubbed before it leaves the server.
export const onRequestError: Instrumentation.onRequestError = async (err) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportServerError } = await import("./lib/observability/sentryServer");
  reportServerError(err);
};
