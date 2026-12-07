// The deployment guard: the first step of every Vercel build (vercel.ts buildCommand). It checks every setting
// the deployment needs (lib/env/deployConfig.ts) and stops the build if any is missing or invalid, so a
// misconfigured deploy never goes live. It prints only variable NAMES and rules, never a value.
// On a developer machine (not on Vercel, no CLEARPOST_ENV) it does nothing.
import { isDeployment } from "../lib/env/appEnv.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkDeployConfig, workerSchedule } from "../lib/env/deployConfig.ts";
import { productionMarketingProblems } from "../lib/marketing/publish.ts";
import { config } from "../vercel.ts";

if (!isDeployment()) {
  console.log("deploy guard: not a deployment (no VERCEL or CLEARPOST_ENV); nothing to check.");
} else {
  // The worker's schedule is the one in vercel.ts (the one Vercel will actually use), not a variable.
  const withSchedule = { ...process.env, CLEARPOST_WORKER_SCHEDULE: config.crons[0]?.schedule ?? "" };
  const { env, errors } = checkDeployConfig(withSchedule, "build");
  // The marketing site's content: no [[...]] placeholders and no draft privacy policy in production. Staging builds
  // with them and shows a "staging, draft content" notice. (The settings are checked by checkDeployConfig.)
  if (env === "production") {
    const settings = new Set(errors);
    for (const p of productionMarketingProblems(process.env, marketingFiles())) if (!settings.has(p)) errors.push(p);
  }
  const where = `${env ?? "unknown environment"}${process.env.VERCEL_ENV ? ` (Vercel ${process.env.VERCEL_ENV})` : ""}`;
  if (errors.length) {
    console.error(`\nDEPLOY REFUSED for ${where}: ${errors.length} setting(s) or content to fix (settings in this Vercel project's environment variables; content in the code):\n`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error("\nSee docs/deployment-checklist.md. Nothing was deployed.\n");
    process.exitCode = 1;
  } else {
    console.log(`deploy guard: ${where} settings are complete. Worker schedule: ${workerSchedule(withSchedule)}.`);
  }
}

/** The marketing site's source files: what visitors can read comes from these. */
function marketingFiles(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(name)) out.push({ path: p.replaceAll("\\", "/"), text: readFileSync(p, "utf8") });
    }
  };
  for (const dir of ["app/(marketing)", "components/marketing", "lib/marketing"]) walk(dir);
  return out;
}
