import type { SupabaseClient } from "@supabase/supabase-js";
import type { ModuleKey } from "./modules";

/** For server code with the service key: does this organisation have the module, live today (tenant_has_module, server only)? */
export async function tenantHasModule(service: SupabaseClient, tenantId: string, key: ModuleKey): Promise<boolean> {
  const { data, error } = await service.rpc("tenant_has_module", { p_tenant: tenantId, p_module: key });
  if (error) throw new Error("Could not check the organisation's modules.");
  return data === true;
}
