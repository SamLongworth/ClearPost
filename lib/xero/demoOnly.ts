import { isProduction } from "@/lib/env/appEnv";

/*
  Outside production (staging, development) only a Xero demo company may be connected: staging holds fake data
  only, never a real client's organisation. Asked of Xero itself (Organisation.IsDemoCompany), before anything
  is stored. Anything but an explicit `true` from Xero is refused.
*/
type OrgReader = { get<T>(path: string): Promise<T | null | undefined> };

export async function mustRefuseNonDemo(api: OrgReader, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (isProduction(env)) return false;
  const info = (await api.get<{ Organisations?: { IsDemoCompany?: unknown }[] }>("Organisation"))?.Organisations?.[0];
  return info?.IsDemoCompany !== true;
}
