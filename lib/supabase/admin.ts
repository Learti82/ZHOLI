import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseSecretKey, supabaseUrl } from "./env";

let admin: SupabaseClient | null = null;

/** Server-only client with the secret (service role) key. Never import from client code. */
export function getAdminSupabase(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("admin client used in the browser");
  if (!admin) {
    admin = createClient(supabaseUrl(), supabaseSecretKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}
