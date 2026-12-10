import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MODULES, type ModuleKey } from "./modules";

/** The modules the signed-in person's organisation has, live today (has_module answers for their own organisation only). */
export async function activeModules(supabase: SupabaseClient, tenantId: string): Promise<ModuleKey[]> {
  const answers = await Promise.all(MODULES.map((m) => supabase.rpc("has_module", { p_tenant: tenantId, p_module: m.key })));
  return MODULES.filter((_m, i) => answers[i].data === true).map((m) => m.key);
}
