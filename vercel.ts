// The fields used here, as in Vercel's project configuration reference (no package needed: the type is ours).
type VercelConfig = {
  framework: "nextjs";
  regions: string[];
  buildCommand: string;
  crons: { path: string; schedule: string }[];
};

// Vercel project configuration (replaces vercel.json; evaluated at build time). Both the staging and the
// production Vercel projects deploy this repository; what differs between them comes from each project's
// environment variables:
//   - the worker's cron schedule: CLEARPOST_WORKER_SCHEDULE. Unset, it runs once a day (the most Vercel's free
//     plan allows; a more frequent schedule fails the deploy there). Production sets "*/10 * * * *", which
//     needs Vercel Pro; the deployment guard refuses production without it.
//   - the build first runs the deployment guard, which refuses a deploy with a missing or invalid setting.
// Keep the default schedule in step with DAILY_WORKER_SCHEDULE in lib/env/deployConfig.ts (a unit test checks).
// Only a non-empty string counts; anything else (unset, empty, or not a string at all, as Vercel's own
// evaluation of this file once produced) falls back to the daily schedule.
const fromEnv: unknown = process.env.CLEARPOST_WORKER_SCHEDULE;
const schedule: string = typeof fromEnv === "string" && fromEnv.trim() !== "" ? fromEnv.trim() : "0 6 * * *";

export const config: VercelConfig = {
  framework: "nextjs",
  regions: ["lhr1"],
  buildCommand: "node scripts/deploy-guard.mts && next build",
  crons: [{ path: "/api/worker", schedule }],
};
