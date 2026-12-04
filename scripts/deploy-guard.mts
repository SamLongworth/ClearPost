// The deployment guard: the first step of every Vercel build (vercel.ts buildCommand). It checks every setting
// the deployment needs (lib/env/deployConfig.ts) and stops the build if any is missing or invalid, so a
// misconfigured deploy never goes live. It prints only variable NAMES and rules, never a value.
// On a developer machine (not on Vercel, no CLEARPOST_ENV) it does nothing.
import { isDeployment } from "../lib/env/appEnv.ts";
import { checkDeployConfig, workerSchedule } from "../lib/env/deployConfig.ts";
import { config } from "../vercel.ts";

if (!isDeployment()) {
  console.log("deploy guard: not a deployment (no VERCEL or CLEARPOST_ENV); nothing to check.");
} else {
  // The worker's schedule is the one in vercel.ts (the one Vercel will actually use), not a variable.
  const withSchedule = { ...process.env, CLEARPOST_WORKER_SCHEDULE: config.crons[0]?.schedule ?? "" };
  const { env, errors } = checkDeployConfig(withSchedule, "build");
  const where = `${env ?? "unknown environment"}${process.env.VERCEL_ENV ? ` (Vercel ${process.env.VERCEL_ENV})` : ""}`;
  if (errors.length) {
    console.error(`\nDEPLOY REFUSED for ${where}: ${errors.length} setting(s) to fix in this Vercel project's environment variables:\n`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error("\nSee docs/deployment-checklist.md. Nothing was deployed.\n");
    process.exitCode = 1;
  } else {
    console.log(`deploy guard: ${where} settings are complete. Worker schedule: ${workerSchedule(withSchedule)}.`);
  }
}
