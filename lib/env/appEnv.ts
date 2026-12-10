/*
  Which environment this server is (Week 4 stage B). NODE_ENV cannot tell: every deployment, staging included,
  runs with NODE_ENV=production. So deployments say it explicitly with CLEARPOST_ENV:

    production  the real service: real clients, real Xero organisations (with the operator's switch).
    staging     a deployed copy with FAKE data only: Xero demo companies only, never a real client.

  Without CLEARPOST_ENV this is a developer's machine: "test" under the test runners, otherwise "development".
  An unknown value is refused, never guessed.

  This file is imported by the build-time deployment guard (scripts/deploy-guard.mts), so it uses relative
  imports only.
*/
export type AppEnv = "development" | "test" | "staging" | "production";
export const DEPLOYED_ENVS = ["staging", "production"] as const;

export class AppEnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppEnvError";
  }
}

export function appEnv(env: Record<string, string | undefined> = process.env): AppEnv {
  const v = env.CLEARPOST_ENV?.trim();
  if (v) {
    if (v === "staging" || v === "production") return v;
    throw new AppEnvError('CLEARPOST_ENV must be "staging" or "production" (or unset on a developer machine).');
  }
  return env.NODE_ENV === "test" ? "test" : "development";
}

/** The real service. Only here can a tenant post to a real (non-demo) Xero organisation. */
export function isProduction(env: Record<string, string | undefined> = process.env): boolean {
  return appEnv(env) === "production";
}

/** Running on Vercel (build or runtime), or explicitly deployed: the deployment checks apply. */
export function isDeployment(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL === "1" || !!env.CLEARPOST_ENV?.trim();
}
