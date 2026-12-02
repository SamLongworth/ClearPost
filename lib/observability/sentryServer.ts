import * as Sentry from "@sentry/node";
import { sentryDsnFrom, sentryOptions } from "./sentry";

/*
  Starts Sentry on the Node.js server (called from instrumentation.ts). Only the integrations that catch
  errors are installed: no HTTP, database or framework instrumentation (which would add request data,
  breadcrumbs or spans).
*/
let started = false;

export function startSentry(env: Record<string, string | undefined> = process.env): boolean {
  if (started) return true;
  const check = sentryDsnFrom(env);
  if (!check.dsn) {
    if (env.SENTRY_DSN) console.warn(`[sentry] not started: ${check.reason}`);
    return false;
  }
  Sentry.init({
    ...sentryOptions(check.dsn, env),
    defaultIntegrations: false,
    integrations: [
      Sentry.onUncaughtExceptionIntegration(),
      Sentry.onUnhandledRejectionIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.dedupeIntegration(),
    ],
  });
  started = true;
  return true;
}

/** Reports a server error. Only the error itself: never the request, its headers, path or body. */
export function reportServerError(err: unknown): void {
  if (!started) return;
  Sentry.captureException(err);
}
