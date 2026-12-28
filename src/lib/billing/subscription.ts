import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { getPlan, isFoundersPriceId, priceIdFor, type BillablePlanKey, type BillingInterval } from "@/lib/plans";

export type LivePrice = { amount: number; interval: BillingInterval; founders: boolean; discounted: boolean; trialEnd: Date | null; editable: boolean };

/** What Stripe will really charge next, read from the subscription instead of worked out from the plan. */
export async function livePrice(subscriptionId: string | null | undefined): Promise<LivePrice | null> {
  if (!subscriptionId) return null;
  try {
    const { sub, editable } = await liveSubscription(subscriptionId);
    const price = sub?.items.data[0]?.price;
    if (!sub || price?.unit_amount == null) return null;
    return {
      amount: price.unit_amount / 100, interval: price.recurring?.interval === "year" ? "annual" : "monthly",
      founders: isFoundersPriceId(price.id), discounted: (sub.discounts?.length ?? 0) > 0,
      trialEnd: sub.trial_end ? new Date(sub.trial_end * 1000) : null, editable,
    };
  } catch (e) {
    console.error("couldn't read the subscription price", e);
    return null;
  }
}

/** Early Founders shops store a schedule id; those are changed by hand. */
async function liveSubscription(id: string): Promise<{ sub: Stripe.Subscription | null; editable: boolean }> {
  if (!id.startsWith("sub_sched_")) return { sub: await stripe().subscriptions.retrieve(id), editable: true };
  const sched = await stripe().subscriptionSchedules.retrieve(id);
  const subId = typeof sched.subscription === "string" ? sched.subscription : sched.subscription?.id;
  return { sub: subId ? await stripe().subscriptions.retrieve(subId) : null, editable: false };
}

/**
 * Moves a shop that is still on its free trial to another plan, on the same
 * subscription: nothing is charged now and the trial end date stays the same.
 */
export async function changeTrialPlan(admin: SupabaseClient, shopId: string, plan: BillablePlanKey, interval?: BillingInterval): Promise<{ error?: string }> {
  const { data: shop } = await admin.from("shops").select("plan, billing_interval, subscription_id, subscription_status").eq("id", shopId).maybeSingle();
  if (!shop?.subscription_id || shop.subscription_status !== "trialing") return { error: "Your trial has ended. Change your plan in Settings > Billing." };
  const next = interval ?? (shop.billing_interval as BillingInterval | null) ?? "monthly";
  if (shop.plan === plan && shop.billing_interval === next) return {};
  try {
    const { sub, editable } = await liveSubscription(shop.subscription_id as string);
    if (!sub || !editable) return { error: `Reply to George's email and he'll move you to ${getPlan(plan).label}` };
    if (sub.status !== "trialing") return { error: "Your trial has ended. Change your plan in Settings > Billing." };
    const item = sub.items.data[0];
    await stripe().subscriptions.update(sub.id, {
      items: [{ id: item.id, price: priceIdFor(plan, next, isFoundersPriceId(item.price.id)) }],
      proration_behavior: "none",
      // Moving between monthly and yearly must not restart or end the trial.
      ...(sub.trial_end ? { trial_end: sub.trial_end } : {}),
      metadata: { ...sub.metadata, plan_key: plan, interval: next },
    });
    const { error } = await admin.from("shops").update({ plan, billing_interval: next }).eq("id", shopId);
    return error ? { error: "Stripe has your new plan but we couldn't save it here. Refresh the page." } : {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't change your plan" };
  }
}
