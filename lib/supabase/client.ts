import { createBrowserClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "./env";

/** Browser client. Uses the anon key and the user's session; RLS applies. */
export function createClient() {
  return createBrowserClient(supabaseUrl(), supabaseAnonKey());
}
