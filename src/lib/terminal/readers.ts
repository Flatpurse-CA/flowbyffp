import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { DEFAULT_TIP_PRESETS } from "@/lib/checkout/totals";

const COUNTRY: Record<string, string> = { canada: "CA", "united states": "US" };

/** The salon's address on its own Stripe account. A reader can't be registered without one. */
export async function ensureLocation(admin: SupabaseClient, shopId: string): Promise<{ locationId?: string; account?: string; error?: string }> {
  const { data: s } = await admin.from("shops").select("name, stripe_account_id, stripe_connected, stripe_terminal_location_id, street_address, city, province, province_code, postal_code, country").eq("id", shopId).maybeSingle();
  if (!s?.stripe_account_id || !s.stripe_connected) return { error: "Connect Stripe first, then pair your reader" };
  const account = s.stripe_account_id as string;
  if (s.stripe_terminal_location_id) return { locationId: s.stripe_terminal_location_id as string, account };
  if (!s.street_address || !s.city || !(s.province_code || s.province) || !s.postal_code) return { error: "Add your full street address in Settings > Business first. Stripe needs it to register a reader." };
  const loc = await stripe().terminal.locations.create({
    display_name: s.name as string,
    address: { line1: s.street_address as string, city: s.city as string, state: (s.province_code ?? s.province) as string, postal_code: s.postal_code as string, country: COUNTRY[String(s.country ?? "canada").trim().toLowerCase()] ?? "CA" },
  }, { stripeAccount: account });
  await admin.from("shops").update({ stripe_terminal_location_id: loc.id }).eq("id", shopId);
  return { locationId: loc.id, account };
}

/** Puts the salon's three tip buttons on its readers. Readers pick the change up within about 5 minutes. */
export async function syncReaderTips(admin: SupabaseClient, shopId: string): Promise<{ error?: string }> {
  const { data: s } = await admin.from("shops").select("stripe_account_id, stripe_terminal_location_id, stripe_terminal_config_id, tip_presets, country").eq("id", shopId).maybeSingle();
  if (!s?.stripe_account_id || !s.stripe_terminal_location_id) return {};
  const account = { stripeAccount: s.stripe_account_id as string };
  const percentages = (s.tip_presets as number[] | null) ?? DEFAULT_TIP_PRESETS;
  const tipping = COUNTRY[String(s.country ?? "canada").trim().toLowerCase()] === "US" ? { usd: { percentages } } : { cad: { percentages } };
  try {
    if (s.stripe_terminal_config_id) {
      await stripe().terminal.configurations.update(s.stripe_terminal_config_id as string, { tipping }, account);
      return {};
    }
    const cfg = await stripe().terminal.configurations.create({ tipping }, account);
    await stripe().terminal.locations.update(s.stripe_terminal_location_id as string, { configuration_overrides: cfg.id }, account);
    await admin.from("shops").update({ stripe_terminal_config_id: cfg.id }).eq("id", shopId);
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't update the tip buttons on your reader" };
  }
}
