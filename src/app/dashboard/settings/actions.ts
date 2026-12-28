"use server";

import { shopHasFeature } from "@/lib/dashboard/plan";
import { FEATURE_PLAN_LABEL } from "@/lib/planAccess";

import { requireTwoStep } from "@/lib/auth/twoStep";
import { revalidatePath } from "next/cache";
import { requireShop, getShopContext, getAuthUser } from "@/lib/dashboard/shop";
import type Stripe from "stripe";
import { toE164 } from "@/lib/phone";
import { stripe } from "@/lib/stripe";
import { getRequestOrigin } from "@/lib/requestOrigin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPlanCheckout } from "@/lib/billing/trialCheckout";
import { getFoundersSpotsLeft } from "@/lib/founders";
import { applyPlanChange, changeTrialPlan, livePrice, quotePlanChange, type PlanChange } from "@/lib/billing/subscription";
import { type BillablePlanKey, type BillingInterval } from "@/lib/plans";
import { effectiveRate, getProvince, normalizeProvince, type ShopTaxSettings } from "@/lib/tax";

export type BusinessHourRow = { weekday: number; open: boolean; start: string; end: string };

export async function getStripeStatus(): Promise<{ connected: boolean }> {
  const ctx = await getShopContext();
  if (!ctx) return { connected: false };
  const { supabase, shopId } = await requireShop();
  const { data } = await supabase.from("shops").select("stripe_connected").eq("id", shopId).maybeSingle();
  return { connected: Boolean(data?.stripe_connected) };
}

/** `back: "reader"` returns to the card reader step of onboarding instead of Settings. */
export async function startStripeOnboarding(back?: "reader"): Promise<{ url?: string; error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can connect Stripe" };
  const { supabase, shopId } = await requireShop();
  // FL-011: changing payout details on an already-connected account needs 2-step.
  const { data: existing } = await supabase.from("shops").select("stripe_connected").eq("id", shopId).maybeSingle();
  if (existing?.stripe_connected) { const twoStep = await requireTwoStep(); if (twoStep) return { error: twoStep }; }

  const { data: shop } = await supabase
    .from("shops")
    .select("stripe_account_id, name, handle, phone, city, province, business_type")
    .eq("id", shopId)
    .maybeSingle();
  if (!shop) return { error: "Shop not found" };

  const origin = await getRequestOrigin();
  let accountId = shop.stripe_account_id as string | null;

  // Stripe asks for a business website during onboarding, which most salons
  // don't have. Prefilling the shop's public booking page (it lists the
  // services, prices, location, contact details and policies Stripe checks
  // for) plus category and description means the owner only confirms these
  // instead of getting stuck. localhost isn't a URL Stripe will accept.
  const user = await getAuthUser();
  const businessType = ((shop.business_type as string | null) ?? "").toLowerCase();
  const location = [shop.city, shop.province].filter(Boolean).join(", ");
  const supportPhone = toE164(shop.phone as string | null);
  const businessProfile: Stripe.AccountCreateParams.BusinessProfile = {
    name: shop.name as string,
    // 7298 = health and beauty spas, 7230 = barber and beauty shops
    mcc: businessType.includes("spa") ? "7298" : "7230",
    product_description: `${businessType ? businessType.charAt(0).toUpperCase() + businessType.slice(1) : "Hair and beauty"} services booked by appointment${location ? ` in ${location}` : ""}.`,
    ...(shop.handle && origin.startsWith("https://") ? { url: `${origin}/book/${shop.handle}` } : {}),
    ...(user?.email ? { support_email: user.email } : {}),
    ...(supportPhone ? { support_phone: supportPhone } : {}),
  };

  // The shop pays Stripe's fees on its own direct charges and Stripe carries
  // fraud and chargeback losses. Flow takes no fee on card payments. Payouts default to weekly (each payout costs Flow $0.25).
  const createAccount = async () => {
    const account = await stripe().accounts.create({
      country: "CA",
      controller: {
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        requirement_collection: "stripe",
        stripe_dashboard: { type: "express" },
      },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: businessProfile,
      settings: { payouts: { schedule: { interval: "weekly", weekly_anchor: "monday" } } },
    });
    await supabase.from("shops").update({ stripe_account_id: account.id }).eq("id", shopId);
    return account.id;
  };

  try {
    if (accountId) {
      // Accounts created with type=express before this change leave Flow
      // paying the fees, and controller settings can't be changed later. If
      // the owner never finished onboarding, start them on a correct account.
      const existing = await stripe().accounts.retrieve(accountId);
      if (existing.controller?.fees?.payer !== "account" && !existing.details_submitted) {
        accountId = null;
      }
    }
    if (!accountId) {
      accountId = await createAccount();
    } else {
      // Accounts created before this prefill existed (or by an owner who
      // abandoned onboarding midway) — fill in whatever's still missing.
      // Non-fatal: once the owner has submitted details Stripe may reject
      // platform edits, and that must not block them returning to finish.
      try {
        const existing = await stripe().accounts.retrieve(accountId);
        if (!existing.details_submitted) {
          await stripe().accounts.update(accountId, { business_profile: businessProfile });
        }
      } catch {
        // ignore — onboarding link below still works
      }
    }

    const accountLink = await stripe().accountLinks.create({
      account: accountId,
      refresh_url: `${origin}/dashboard/settings/stripe-return?refresh=1${back === "reader" ? "&to=reader" : ""}`,
      return_url: `${origin}/dashboard/settings/stripe-return${back === "reader" ? "?to=reader" : ""}`,
      type: "account_onboarding",
    });

    return { url: accountLink.url };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start Stripe onboarding" };
  }
}

export type BillingStatus = {
  plan: string;
  subscriptionStatus: string | null;
  billingInterval: BillingInterval | null;
  isFounder: boolean;
  foundersEligible: boolean;
  foundersSpotsRemaining: number;
  /** Comped by an admin (trial_override): full access, nothing to pay or manage. */
  unlimited: boolean;
  /** Read from Stripe, so the page shows what is really charged. Null without a subscription. */
  live: { amount: number; interval: BillingInterval; founders: boolean; trialEnd: string | null } | null;
};

export async function getBillingStatus(): Promise<BillingStatus | null> {
  const ctx = await getShopContext();
  if (!ctx) return null;
  const { supabase, shopId } = await requireShop();

  const [{ data: shop }, spotsLeft] = await Promise.all([
    supabase.from("shops").select("plan, subscription_status, billing_interval, is_founder, founder_discount_claimed_at, trial_override, subscription_id").eq("id", shopId).maybeSingle(),
    getFoundersSpotsLeft(createAdminClient()),
  ]);

  const spotsRemaining = spotsLeft ?? 0;
  const live = shop?.trial_override ? null : await livePrice(shop?.subscription_id as string | null);
  return {
    live: live && { amount: live.amount, interval: live.interval, founders: live.founders, trialEnd: live.trialEnd?.toISOString() ?? null },
    plan: (shop?.plan as string) ?? "starter",
    subscriptionStatus: (shop?.subscription_status as string | null) ?? null,
    billingInterval: (shop?.billing_interval as BillingInterval | null) ?? null,
    isFounder: Boolean(shop?.is_founder),
    foundersEligible: !shop?.founder_discount_claimed_at && spotsRemaining > 0,
    foundersSpotsRemaining: spotsRemaining,
    unlimited: Boolean(shop?.trial_override),
  };
}

/**
 * Starts Stripe Checkout for Pro/Pro+. Starter needs no payment (handled by
 * just writing shops.plan directly); Enterprise is sales-negotiated, not
 * self-serve. `claimFounders` puts the fixed Founders price on the Checkout page
 * itself so the customer sees the real price they're agreeing to. The spot is
 * only taken once the webhook sees payment succeed. A shop that already pays
 * gets a `change` to confirm instead: a new checkout would be a second plan.
 */
export async function startCheckout(input: { planKey: BillablePlanKey; interval: BillingInterval; claimFounders: boolean }): Promise<{ url?: string; change?: PlanChange; error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can manage billing" };
  const { shopId } = await requireShop();
  const admin = createAdminClient();
  // Still on the free trial with a card on file: change the plan on the same
  // subscription. A new checkout would add a second one and charge today.
  const { data: live } = await admin.from("shops").select("subscription_id, subscription_status").eq("id", shopId).maybeSingle();
  if (live?.subscription_id && live.subscription_status === "trialing") {
    const r = await changeTrialPlan(admin, shopId, input.planKey, input.interval);
    if (r.error) return r;
    revalidatePath("/dashboard", "layout");
    return { url: "/dashboard/settings?tab=Billing&changed=1" };
  }
  if (live?.subscription_id && live.subscription_status === "active") return quotePlanChange(admin, shopId, input.planKey, input.interval);
  if (["past_due", "unpaid", "paused"].includes(live?.subscription_status ?? "")) {
    return { error: "Your last payment didn't go through. Update your card under Manage billing, then change your plan." };
  }
  return createPlanCheckout({
    admin,
    shopId,
    planKey: input.planKey,
    interval: input.interval,
    claimFounders: input.claimFounders,
    origin: await getRequestOrigin(),
    successPath: "/dashboard/settings?tab=Billing&checkout=success",
    cancelPath: "/dashboard/settings?tab=Billing&checkout=cancelled",
  });
}

/** The owner agreed to the amount `startCheckout` showed: charge it and switch plan. */
export async function confirmPlanChange(agreed: Pick<PlanChange, "plan" | "interval" | "today" | "at">): Promise<{ error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can manage billing" };
  const { shopId } = await requireShop();
  const r = await applyPlanChange(createAdminClient(), shopId, agreed);
  if (!r.error) revalidatePath("/dashboard", "layout");
  return r;
}

export async function openBillingPortal(): Promise<{ url?: string; error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can manage billing" };
  const { supabase, shopId } = await requireShop();

  const { data: shop } = await supabase
    .from("shops")
    .select("stripe_customer_id, subscription_status, plan, billing_interval")
    .eq("id", shopId)
    .maybeSingle();
  if (!shop) return { error: "Shop not found" };

  // A shop can be nominally "on" a paid plan (chosen at signup) without ever
  // having completed Checkout, so there's no active subscription for the
  // portal to manage yet. Rather than dead-ending with an error, start real
  // Checkout for that plan — this is the actual "add a card" path.
  if (!shop.stripe_customer_id || !["active", "trialing", "past_due", "unpaid", "paused"].includes(shop.subscription_status as string)) {
    // Enterprise is sales-negotiated and has no Price, so it falls back to Pro
    const planKey: BillablePlanKey =
      shop.plan === "pro_plus" ? "pro_plus" : shop.plan === "starter" ? "starter" : "pro";
    return startCheckout({
      planKey,
      interval: (shop.billing_interval as BillingInterval | null) ?? "monthly",
      claimFounders: false,
    });
  }

  const origin = await getRequestOrigin();
  try {
    const session = await stripe().billingPortal.sessions.create({
      customer: shop.stripe_customer_id as string,
      return_url: `${origin}/dashboard/settings?tab=Billing`,
    });
    return { url: session.url };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't open billing portal" };
  }
}

export type FlowKey = "rebooking" | "noshow" | "winback" | "birthday" | "lastminute" | "frontdesk";

const FLOW_COLUMN: Record<FlowKey, string> = {
  rebooking:  "reminders_enabled",
  noshow:     "noshow_recovery_enabled",
  winback:    "winback_enabled",
  birthday:   "birthday_enabled",
  lastminute: "filler_enabled",
  frontdesk:  "frontdesk_enabled",
};

export async function setFlowEnabled(flow: FlowKey, enabled: boolean): Promise<{ error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can change AutoPilot flows" };
  const { supabase, shopId } = await requireShop();

  if (enabled) {
    const feature = flow === "frontdesk" ? "frontdesk" : flow === "noshow" ? "noshow_recovery" : "autopilot";
    if (!(await shopHasFeature(shopId, feature))) {
      return { error: `This flow is on ${FEATURE_PLAN_LABEL[feature]}. Upgrade in Settings > Billing to turn it on.` };
    }
  }

  const column = FLOW_COLUMN[flow];
  const { error } = await supabase.from("shops").update({ [column]: enabled }).eq("id", shopId);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/autopilot");
  return {};
}

export type NotificationPrefs = {
  new_booking: boolean;
  cancellation: boolean;
  no_show_alert: boolean;
  payment_received: boolean;
  autopilot_win: boolean;
  daily_brief: boolean;
  weekly_revenue_recap: boolean;
  monthly_statement: boolean;
  renewal_reminder: boolean;
};

export async function updateNotificationPrefs(prefs: NotificationPrefs): Promise<{ error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can change notification settings" };
  const { supabase, shopId } = await requireShop();

  const { error } = await supabase.from("shops").update({ notification_prefs: prefs }).eq("id", shopId);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/settings");
  return {};
}

export async function updateTaxSettings(input: ShopTaxSettings & { taxNumber: string }): Promise<{ error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can change tax settings" };
  const province = getProvince(input.provinceCode);
  if (input.provinceCode && !province) return { error: "Choose a province or territory from the list" };
  const { supabase, shopId } = await requireShop();

  const settings: ShopTaxSettings = {
    provinceCode: province?.code ?? null,
    registered: input.registered,
    pstOnServices: Boolean(province?.pstOnServicesConfigurable) && input.pstOnServices,
    inclusive: input.inclusive,
  };
  const { error } = await supabase.from("shops").update({
    province_code: settings.provinceCode,
    tax_registered: settings.registered,
    pst_on_services: settings.pstOnServices,
    tax_inclusive: settings.inclusive,
    tax_number: input.taxNumber.trim().slice(0, 40) || null,
    // Kept for older readers that expect a single number.
    tax_rate: effectiveRate(settings),
  }).eq("id", shopId);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/settings");
  return {};
}

export async function getBusinessHours(): Promise<BusinessHourRow[]> {
  const ctx = await getShopContext();
  if (!ctx) return [];
  const { supabase, shopId } = await requireShop();

  const { data } = await supabase
    .from("business_hours")
    .select("weekday, open, start_time, end_time")
    .eq("shop_id", shopId)
    .order("weekday", { ascending: true });

  return (data ?? []).map(r => ({
    weekday: r.weekday as number,
    open: Boolean(r.open),
    start: String(r.start_time).slice(0, 5),
    end: String(r.end_time).slice(0, 5),
  }));
}

export async function updateBusinessHours(rows: BusinessHourRow[]) {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") throw new Error("Only the shop owner can change business hours");
  const { supabase, shopId } = await requireShop();

  const { error } = await supabase
    .from("business_hours")
    .upsert(
      rows.map(r => ({ shop_id: shopId, weekday: r.weekday, open: r.open, start_time: r.start, end_time: r.end })),
      { onConflict: "shop_id,weekday" },
    );

  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/settings");
}


export type BusinessProfile = {
  name: string;
  handle: string;
  businessType: string;
  bio: string;
  city: string;
  province: string;
  postalCode: string;
  phone: string;
};

// Route segments under src/app/ that a shop handle can't collide with,
// since /book/[handle] would otherwise be ambiguous with a real route.
const RESERVED_HANDLES = new Set([
  "admin", "api", "auth", "book", "cookie-policy", "customer", "dashboard",
  "forgot-password", "home-main", "login", "main", "onboarding", "privacy",
  "refund-policy", "request-call", "reset-password", "signup", "staff", "terms", "voice", "waitlist", "waitlist2",
]);

export async function updateBusinessProfile(input: BusinessProfile): Promise<{ error?: string; handle?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can edit the business profile" };
  const { supabase, shopId } = await requireShop();

  const name = input.name.trim();
  if (!name) return { error: "Business name can't be empty" };

  const handle = input.handle.trim().toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(handle)) {
    return { error: "Booking link can only contain lowercase letters, numbers, and hyphens (3-40 characters)" };
  }
  if (RESERVED_HANDLES.has(handle)) {
    return { error: `"${handle}" is a reserved word and can't be used as a booking link` };
  }

  const { data: current } = await supabase.from("shops").select("handle").eq("id", shopId).maybeSingle();
  const previousHandle = current?.handle as string | null;

  if (handle !== previousHandle) {
    const { data: taken } = await supabase.from("shops").select("id").eq("handle", handle).neq("id", shopId).maybeSingle();
    if (taken) return { error: "That booking link is already taken by another shop" };
  }

  const { error } = await supabase
    .from("shops")
    .update({
      name,
      handle,
      business_type: input.businessType.trim(),
      bio: input.bio.trim(),
      city: input.city.trim(),
      province: input.province.trim(),
      // Keep the tax province in step when the typed province is recognisable.
      ...(normalizeProvince(input.province) ? { province_code: normalizeProvince(input.province) } : {}),
      postal_code: input.postalCode.trim(),
      phone: input.phone.trim(),
    })
    .eq("id", shopId);

  if (error) return { error: error.message };

  // Keep the old link alive as a redirect — best-effort: a stale handle
  // history row shouldn't block the actual profile save above.
  if (previousHandle && handle !== previousHandle) {
    await supabase.from("shop_handle_history").upsert({ old_handle: previousHandle, shop_id: shopId }, { onConflict: "old_handle" });
  }

  revalidatePath("/dashboard/settings");
  revalidatePath(`/book/${handle}`);
  return { handle };
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

// The file itself is uploaded here (not client-direct-to-storage) so type and
// size are actually enforced — a client-side-only check can be bypassed by
// anyone who skips the browser. Uses the session-bound client (not the admin
// client), so bucket "shop-assets" RLS (0033_shop_images.sql) still applies.
export async function updateShopImage(formData: FormData): Promise<{ error?: string; url?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can change photos" };
  const { supabase, shopId } = await requireShop();

  const kind = formData.get("kind") as "profile" | "cover" | null;
  const file = formData.get("file") as File | null;
  if (kind !== "profile" && kind !== "cover") return { error: "Invalid image kind" };
  if (!file || file.size === 0) return { error: "No file provided" };
  // Raster formats only: "image/*" would also admit SVG, which can carry
  // script and is served publicly from the bucket. Extension comes from the
  // checked type, never the client-supplied filename.
  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) return { error: "Please choose a JPG, PNG, WebP or GIF image" };
  if (file.size > MAX_IMAGE_BYTES) return { error: "Image must be under 5MB" };

  const path = `${shopId}/${kind}-${Date.now()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from("shop-assets").upload(path, file, { upsert: true, contentType: file.type });
  if (uploadError) return { error: uploadError.message };

  const { data: publicUrlData } = supabase.storage.from("shop-assets").getPublicUrl(path);
  const url = publicUrlData.publicUrl;

  const column = kind === "profile" ? "profile_image_url" : "cover_image_url";
  const { data: shop } = await supabase.from("shops").select("handle").eq("id", shopId).maybeSingle();
  const { error } = await supabase.from("shops").update({ [column]: url }).eq("id", shopId);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/settings");
  if (shop?.handle) revalidatePath(`/book/${shop.handle}`);
  return { url };
}
