import { supabase } from "./supabase";

export async function recordAuthActivity(user, eventType) {
  if (!user?.id) {
    throw new Error("Cannot record authentication activity without a user ID.");
  }

  const { error } = await supabase.from("customer_auth_activity").insert({
    user_id: user.id,
    event_type: eventType,
    email: user.email ?? null,
    full_name:
      user.user_metadata?.full_name ?? user.user_metadata?.name ?? null,
    phone: user.user_metadata?.phone ?? null,
    user_role: user.app_metadata?.role ?? "customer",
  });

  if (error) throw error;
}
