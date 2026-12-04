import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, "");
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase = createClient(supabaseUrl, supabasePublishableKey);

export async function getEnabledOAuthProviders() {
  const response = await fetch(`${supabaseUrl}/auth/v1/settings`, {
    headers: {
      apikey: supabasePublishableKey,
    },
  });

  if (!response.ok) {
    throw new Error(
      `Could not check Supabase sign-in providers (HTTP ${response.status}).`,
    );
  }

  const settings = await response.json();
  const providerSettings = settings.external;

  if (!providerSettings || typeof providerSettings !== "object") {
    throw new Error("Supabase returned invalid sign-in provider settings.");
  }

  return Object.entries(providerSettings)
    .filter(([, enabled]) => enabled === true)
    .map(([provider]) => provider);
}
