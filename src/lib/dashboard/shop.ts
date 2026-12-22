import { SHOP_TZ } from "@/lib/dashboard/shopTime";
import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { computeAccessStatus, type AccessStatus } from "@/lib/dashboard/accessStatus";

export type ShopRole = "owner" | "staff";
export type ShopContext = {
  shopId: string;
  role: ShopRole;
  staffId: string | null;
  staffName: string | null;
  accessStatus: AccessStatus;
  trialEndsAt: Date;
  graceEndsAt: Date;
  /** null means this owner never finished onboarding (never claimed a handle) — always null for staff. */
  handle: string | null;
  /** The shop's IANA time zone (shops.timezone), e.g. America/Toronto. */
  timezone: string;
};

// `auth.getUser()` is a real network round trip to Supabase's Auth server,
// not a local cookie read — the dashboard layout checks it once for the
// redirect guard, then getShopContext() below checked it again, on every
// single page. Sharing one cached call here dedupes that across a request.
export const getAuthUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user;
});

// Every dashboard page (and most of the actions it calls) asks "who is this
// user's shop" at least once. Without memoizing, a single page render was
// re-deriving it 8-9 times over (layout, page, and each parallel data fetch
// independently calling getCurrentShopId()/requireShop()), which is what
// made mobile nav taps feel sluggish instead of instant. `cache()` makes
// every call within one request share the same in-flight/resolved promise.
export const getShopContext = cache(async (): Promise<ShopContext | null> => {
  const supabase = await createClient();
  const user = await getAuthUser();
  if (!user) return null;

  const { data: shop } = await supabase
    .from("shops")
    .select("id, handle, timezone, trial_started_at, subscription_status, trial_override, trial_paused_at")
    .eq("owner_id", user.id)
    .maybeSingle();

  if (shop) {
    const { status, trialEndsAt, graceEndsAt } = computeAccessStatus(shop as { trial_started_at: string; subscription_status: string | null; trial_override: boolean; trial_paused_at: string | null });
    return { shopId: shop.id as string, role: "owner", staffId: null, staffName: null, accessStatus: status, trialEndsAt, graceEndsAt, handle: (shop.handle as string | null) ?? null, timezone: (shop.timezone as string | null) ?? SHOP_TZ };
  }

  const { data: staff } = await supabase
    .from("staff")
    .select("id, shop_id, full_name, shops(timezone, trial_started_at, subscription_status, trial_override, trial_paused_at)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (staff) {
    const staffShop = staff.shops as unknown as { timezone: string | null; trial_started_at: string; subscription_status: string | null; trial_override: boolean; trial_paused_at: string | null } | null;
    const { status, trialEndsAt, graceEndsAt } = staffShop
      ? computeAccessStatus(staffShop)
      : { status: "inactive" as const, trialEndsAt: new Date(0), graceEndsAt: new Date(0) };
    return { shopId: staff.shop_id as string, role: "staff", staffId: staff.id as string, staffName: staff.full_name as string, accessStatus: status, trialEndsAt, graceEndsAt, handle: null, timezone: staffShop?.timezone ?? SHOP_TZ };
  }

  return null;
});

export async function requireShop() {
  const supabase = await createClient();
  const ctx = await getShopContext();
  if (!ctx) throw new Error("No shop set up for this account yet");
  return { supabase, shopId: ctx.shopId };
}

export async function getCurrentShopId(): Promise<string | null> {
  const ctx = await getShopContext();
  return ctx?.shopId ?? null;
}
