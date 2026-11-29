import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const browserClients: Partial<Record<"storefront" | "admin", SupabaseClient | null>> = {};

export function getSupabaseBrowserClient(scope: "storefront" | "admin" = "storefront") {
  if (browserClients[scope] !== undefined) return browserClients[scope];

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    browserClients[scope] = null;
    return null;
  }

  const client = createClient(url, publishableKey, {
    auth: {
      // Keep the existing session key for administrators.
      ...(scope === "storefront" && { storageKey: "je-tiki-storefront-auth" }),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  browserClients[scope] = client;
  return client;
}
