import type { SupabaseClient } from "@supabase/supabase-js";
import { effectivePlan, planAllows, SHOP_PLAN_COLUMNS } from "@/lib/planAccess";
import { createAdminClient } from "@/lib/supabase/admin";
import { SITE_URL } from "@/lib/seo/facts";
import { DEFAULTS_COLUMNS, SMART_DEFAULTS, defaultsState, type DefaultKey, type DefaultsRow, type MessagePreview } from "@/lib/smartDefaults";

/** A shop's automated features, with the exact message each one sends. */
export async function loadDefaults(admin: SupabaseClient, shopId: string): Promise<{ row: DefaultsRow; previews: Partial<Record<DefaultKey, MessagePreview>>; allowed: Record<DefaultKey, boolean> } | null> {
  const [{ data: shop }, { data: services }] = await Promise.all([
    admin.from("shops").select(`name, handle, phone, ${SHOP_PLAN_COLUMNS}, ${DEFAULTS_COLUMNS}`).eq("id", shopId).maybeSingle(),
    admin.from("services").select("name, price").eq("shop_id", shopId).eq("active", true).order("created_at").limit(1),
  ]);
  if (!shop) return null;
  const row = shop as unknown as DefaultsRow & { name: string; handle: string | null; phone: string | null } & Parameters<typeof effectivePlan>[0];
  const c = { shop: row.name, service: (services?.[0]?.name as string | undefined) ?? "appointment", price: Number(services?.[0]?.price ?? 0), phone: row.phone, link: `${SITE_URL.replace(/^https?:\/\//, "")}/book/${row.handle ?? ""}`, offerPct: Number(row.winback_offer_pct) || 0 };
  const plan = effectivePlan(row);
  return {
    row,
    previews: Object.fromEntries(SMART_DEFAULTS.filter((d) => d.preview).map((d) => [d.key, d.preview!(c, row)])),
    allowed: Object.fromEntries(SMART_DEFAULTS.map((d) => [d.key, !d.feature || planAllows(plan, d.feature)])) as Record<DefaultKey, boolean>,
  };
}

/** The first-login preview: only for shops set up with the defaults, and only until the owner confirms. */
export async function messagesToReview(admin: SupabaseClient, shopId: string): Promise<{ key: DefaultKey; title: string; preview: MessagePreview }[] | null> {
  const { data: s } = await admin.from("shops").select("defaults_applied_at, messages_reviewed_at").eq("id", shopId).maybeSingle();
  if (!s?.defaults_applied_at || s.messages_reviewed_at) return null;
  const d = await loadDefaults(admin, shopId);
  if (!d) return null;
  const items = SMART_DEFAULTS.filter((x) => d.previews[x.key] && x.isOn(d.row) && d.allowed[x.key]).map((x) => ({ key: x.key, title: x.title, preview: d.previews[x.key]! }));
  return items.length ? items : null;
}

/** Written once, 30 days after onboarding. */
export async function snapshotDefaults(shopId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("shops").select(DEFAULTS_COLUMNS).eq("id", shopId).maybeSingle();
  if (!data) return;
  const { error } = await admin.from("shops").update({ defaults_kept_30d: defaultsState(data as unknown as DefaultsRow) }).eq("id", shopId).is("defaults_kept_30d", null);
  if (error) throw new Error(error.message);
}
