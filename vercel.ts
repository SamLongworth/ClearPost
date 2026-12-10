// The fields used here, as in Vercel's project configuration reference (no package needed: the type is ours).
type VercelConfig = {
  framework: "nextjs";
  regions: string[];
  buildCommand: string;
  crons: { path: string; schedule: string }[];
};

// Vercel project configuration (replaces vercel.json). Keep every value a plain LITERAL: Vercel validates this
// file without running its code (a schedule computed from an environment variable was rejected with
// "crons[0] missing required property schedule"), and a test checks that the schedule below is a literal.
//
//   - Region: London.
//   - The build first runs the deployment guard (scripts/deploy-guard.mts), which refuses a deploy with a
//     missing or invalid setting.
//   - The worker's schedule is once a day at 06:00 UTC: the most Vercel's free (Hobby) plan allows; anything more
//     frequent fails the deploy there. PRODUCTION needs every ten minutes ("*/10 * * * *"), which needs Vercel Pro.
//     The guard reads this schedule and refuses a production deploy that is not every ten minutes, and refuses a
//     free-plan deploy that is more often than daily. So at the production upgrade, the production project
//     deploys a branch where this line is "*/10 * * * *" (docs/runbook.md, "Releases").
export const config: VercelConfig = {
  framework: "nextjs",
  regions: ["lhr1"],
  buildCommand: "node scripts/deploy-guard.mts && next build",
  crons: [{ path: "/api/worker", schedule: "0 6 * * *" }],
};
