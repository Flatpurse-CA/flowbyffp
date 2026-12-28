import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { priceIdFor, type BillablePlanKey, type BillingInterval } from "@/lib/plans";
import { foundersEligible } from "@/lib/founders";
import { TRIAL_DAYS } from "@/lib/dashboard/accessStatus";
import { inComebackWindow } from "@/lib/billing/lifecycle";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Founders prices apply to all three plans (Nov 21 decision, supersedes D3). */
export const FOUNDERS_PLANS: BillablePlanKey[] = ["starter", "pro", "pro_plus"];

/**
 * Whole trial days still left on the shop's 14-day clock. Stripe needs at
 * least 1 day for a trial, so anything under a day is treated as "no trial,
 * charge now".
 */
export function remainingTrialDays(trialStartedAt: string | null, now = Date.now()): number {
  if (!trialStartedAt) return TRIAL_DAYS;
  const ends = new Date(trialStartedAt).getTime() + TRIAL_DAYS * DAY_MS;
  return Math.max(0, Math.floor((ends - now) / DAY_MS));
}

/** Statuses where Stripe still has a plan for the shop, so a new checkout would be a second one. */
const LIVE_STATUSES = ["active", "trialing", "past_due", "unpaid", "paused"];

/** A shop with no plan running in Stripe, so it can start one: new, ended or cancelled. */
export const canStartPlan = (shop: { subscription_status: string | null; trial_override: boolean | null; plan: string | null }) =>
  !shop.trial_override && shop.plan !== "enterprise" && !LIVE_STATUSES.includes(shop.subscription_status ?? "");

/** Free days a new checkout would give. The card page and Checkout both use this, so they can't disagree. */
export async function freeDaysLeft(admin: SupabaseClient, shop: { id: string; phone: string | null; subscription_status: string | null; trial_started_at: string | null }): Promise<number> {
  // A shop that already had a subscription gets no new trial.
  if (shop.subscription_status) return 0;
  // One free trial per phone number (FL-023). Card is checked in the webhook.
  if (shop.phone) {
    const { count } = await admin.from("shops").select("id", { count: "exact", head: true })
      .eq("phone", shop.phone).neq("id", shop.id).not("subscription_status", "is", null);
    if ((count ?? 0) > 0) return 0;
  }
  return remainingTrialDays(shop.trial_started_at);
}

/**
 * Starts Stripe Checkout for a platform subscription with the card collected
 * up front. While the shop still has trial time left, the subscription is
 * created in Stripe's trial state and the first charge lands when the trial
 * ends. The plan only becomes the shop's plan once the webhook confirms the
 * session completed, so a plan can never activate without a card (FL-020).
 */
export async function createPlanCheckout(opts: {
  admin: SupabaseClient;
  shopId: string;
  planKey: BillablePlanKey;
  interval: BillingInterval;
  claimFounders: boolean;
  origin: string;
  successPath: string;
  cancelPath: string;
}): Promise<{ url?: string; error?: string }> {
  const { admin, shopId, planKey, interval, origin } = opts;

  const { data: shop } = await admin
    .from("shops")
    .select("stripe_customer_id, name, phone, founder_discount_claimed_at, is_founder, founder_status, trial_started_at, subscription_status, plan_ended_at")
    .eq("id", shopId)
    .maybeSingle();
  if (!shop) return { error: "Shop not found" };

  try {
    let customerId = shop.stripe_customer_id as string | null;
    // One subscription per shop. Stripe is asked, not our copy, so a late webhook
    // or a second open tab can't lead to paying twice.
    if (customerId) {
      const [subs, open] = await Promise.all([
        stripe().subscriptions.list({ customer: customerId, status: "all", limit: 20 }),
        stripe().checkout.sessions.list({ customer: customerId, status: "open", limit: 20 }),
      ]);
      if (subs.data.some((s) => LIVE_STATUSES.includes(s.status))) return { error: "You already have a plan. Refresh the page, then change it in Settings > Billing." };
      await Promise.all(open.data.filter((s) => s.mode === "subscription").map((s) => stripe().checkout.sessions.expire(s.id)));
    }
    if (!customerId) {
      const customer = await stripe().customers.create({ name: shop.name as string, metadata: { shop_id: shopId } });
      customerId = customer.id;
      await admin.from("shops").update({ stripe_customer_id: customerId }).eq("id", shopId);
    }

    // Founders keep Founders prices on any plan or interval change. The spot
    // itself is claimed on the first paid invoice (webhook), not here.
    const applyFounders = FOUNDERS_PLANS.includes(planKey) &&
      (Boolean(shop.is_founder || shop.founder_status) || (opts.claimFounders && !shop.founder_discount_claimed_at && await foundersEligible(admin, shop)));

    const trialDays = await freeDaysLeft(admin, { id: shopId, ...shop } as Parameters<typeof freeDaysLeft>[1]);

    // C6/C7 comeback offer: 50% off the first 2 months back (never stacks with Founders).
    const comeback = !applyFounders && inComebackWindow(shop.plan_ended_at as string | null);
    if (comeback) {
      try { await stripe().coupons.retrieve("flow-save-50-2m"); }
      catch { await stripe().coupons.create({ id: "flow-save-50-2m", percent_off: 50, duration: "repeating", duration_in_months: 2, name: "50% off 2 months" }); }
    }

    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: priceIdFor(planKey, interval, applyFounders), quantity: 1 }],
      payment_method_collection: "always",
      subscription_data: {
        metadata: { shop_id: shopId, plan_key: planKey, interval },
        ...(trialDays > 0 ? { trial_period_days: trialDays, trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } } } : {}),
      },
      // Stripe rejects the request if both are present.
      ...(applyFounders ? {}
        : comeback ? { discounts: [{ coupon: "flow-save-50-2m" }] } : { allow_promotion_codes: true }),
      success_url: `${origin}${opts.successPath}`,
      cancel_url: `${origin}${opts.cancelPath}`,
      metadata: {
        context: "platform_subscription",
        shop_id: shopId,
        plan_key: planKey,
        interval,
        founder_claim: applyFounders ? "true" : "false",
      },
    });

    return { url: session.url ?? undefined };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start checkout" };
  }
}
