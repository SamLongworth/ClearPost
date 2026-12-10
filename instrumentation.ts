import type { Instrumentation } from "next";

// Runs once when a server starts.
//  1. On a deployment, the same settings check as the build's deployment guard (lib/env/deployConfig.ts): a
//     server whose settings are missing or invalid refuses to start, rather than running half-configured.
//     Only variable names are logged, never values.
//  2. Server error reporting (lib/observability/sentry.ts). Node.js runtime only; off unless SENTRY_DSN is an
//     EU-region DSN.
//  3. When the marketing site is published, whether walkthrough requests can be stored: logged as "marketing leads
//     unavailable" with the reason if not. A warning only, in the background: the app itself still starts.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { isDeployment } = await import("./lib/env/appEnv");
  if (isDeployment()) {
    const { checkDeployConfig } = await import("./lib/env/deployConfig");
    const { errors } = checkDeployConfig(process.env, "runtime");
    if (errors.length) {
      for (const e of errors) console.error(`[config] ${e}`);
      throw new Error(`Clearpost refuses to start: ${errors.length} setting(s) missing or invalid (listed above by name).`);
    }
  }
  const { startSentry } = await import("./lib/observability/sentryServer");
  startSentry();
  void checkMarketingLeads();
}

async function checkMarketingLeads() {
  try {
    const { marketingPublished } = await import("./lib/marketing/site");
    if (!marketingPublished()) return;
    const { createServiceClient } = await import("./lib/supabase/service");
    const { marketingLeadsReady } = await import("./lib/marketing/leadsReady");
    const r = await marketingLeadsReady(createServiceClient());
    if (!r.ok) console.error(`[marketing] marketing leads unavailable: ${r.reason}`);
  } catch (e) {
    console.error(`[marketing] marketing leads unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// The request (path, headers) and context are deliberately NOT passed on: only the error is reported, and
// it is scrubbed before it leaves the server.
export const onRequestError: Instrumentation.onRequestError = async (err) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportServerError } = await import("./lib/observability/sentryServer");
  reportServerError(err);
};
