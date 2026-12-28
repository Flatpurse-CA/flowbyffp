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

/** What moving a paying shop to another plan costs today, shown before they agree to it. */
export type PlanChange = {
  plan: BillablePlanKey; interval: BillingInterval;
  /** Charged to the card now, tax included. */
  today: number;
  /** Left over from the old plan, taken off the next bills. */
  credit: number;
  /** Regular price after today, before tax. */
  price: number; founders: boolean;
  renewsOn: string;
  /** Stripe works out the difference to the second, so the charge uses the same moment as the quote. */
  at: number;
};

const QUOTE_MINUTES = 30;

/** The part of a Stripe preview that is billed now. Lines for the next period start later and are left out. */
export function billedNow(inv: Pick<Stripe.Invoice, "total" | "amount_due" | "lines">, at: number): { due: number; credit: number } {
  const lines = inv.lines.data;
  const now = lines.filter((l) => l.period.start <= at + 60);
  if (now.length === lines.length) return { due: inv.amount_due, credit: Math.max(0, -inv.total) };
  const total = now.reduce((n, l) => n + l.amount
    - (l.discount_amounts ?? []).reduce((d, x) => d + x.amount, 0)
    + (l.taxes ?? []).reduce((t, x) => t + (x.tax_behavior === "exclusive" ? x.amount : 0), 0), 0);
  return { due: Math.max(0, total), credit: Math.max(0, -total) };
}

type Change = { sub: Stripe.Subscription; item: Stripe.SubscriptionItem; price: string; founders: boolean };

async function paidChange(admin: SupabaseClient, shopId: string, plan: BillablePlanKey, interval: BillingInterval): Promise<Change | { error: string }> {
  const { data: shop } = await admin.from("shops").select("subscription_id, subscription_status, is_founder").eq("id", shopId).maybeSingle();
  if (!shop?.subscription_id || shop.subscription_status !== "active") return { error: "There's no active plan to change." };
  const { sub, editable } = await liveSubscription(shop.subscription_id as string);
  if (!sub || !editable) return { error: `Reply to George's email and he'll move you to ${getPlan(plan).label}` };
  if (sub.status !== "active") return { error: "Your last payment didn't go through. Update your card under Manage billing, then change your plan." };
  if (sub.pause_collection) return { error: "Your plan is paused. Resume it first, then change your plan." };
  if (sub.cancel_at || sub.cancel_at_period_end) return { error: "Your plan is set to cancel. Choose to keep it first, then change your plan." };
  const item = sub.items.data[0];
  const founders = Boolean(shop.is_founder) || isFoundersPriceId(item.price.id);
  const price = priceIdFor(plan, interval, founders);
  if (item.price.id === price) return { error: `You're already on ${getPlan(plan).label}, billed ${interval === "annual" ? "yearly" : "monthly"}.` };
  return { sub, item, price, founders };
}

async function quote(c: Change, plan: BillablePlanKey, interval: BillingInterval, at: number): Promise<PlanChange> {
  const [inv, next] = await Promise.all([
    stripe().invoices.createPreview({
      subscription: c.sub.id,
      subscription_details: { items: [{ id: c.item.id, price: c.price }], proration_behavior: "always_invoice", proration_date: at },
    }),
    stripe().prices.retrieve(c.price),
  ]);
  const { due, credit } = billedNow(inv, at);
  // Going between monthly and yearly starts a new billing period today.
  const sameInterval = c.item.price.recurring?.interval === next.recurring?.interval;
  const renews = new Date((sameInterval ? c.item.current_period_end : at) * 1000);
  if (!sameInterval) { if (interval === "annual") renews.setFullYear(renews.getFullYear() + 1); else renews.setMonth(renews.getMonth() + 1); }
  return { plan, interval, today: due / 100, credit: credit / 100, price: (next.unit_amount ?? 0) / 100, founders: c.founders, renewsOn: renews.toISOString(), at };
}

/** Step 1 for a paying shop: the exact charge or credit. Changes nothing. */
export async function quotePlanChange(admin: SupabaseClient, shopId: string, plan: BillablePlanKey, interval: BillingInterval): Promise<{ change?: PlanChange; error?: string }> {
  try {
    const c = await paidChange(admin, shopId, plan, interval);
    if ("error" in c) return c;
    return { change: await quote(c, plan, interval, Math.floor(Date.now() / 1000)) };
  } catch (e) {
    console.error("couldn't quote a plan change", e);
    return { error: "We couldn't work out the price just now. Nothing was changed. Try again in a minute." };
  }
}

/**
 * Step 2: moves the shop on the same subscription and charges the amount they
 * agreed to. If the card is declined Stripe leaves the old plan in place.
 */
export async function applyPlanChange(admin: SupabaseClient, shopId: string, agreed: Pick<PlanChange, "plan" | "interval" | "today" | "at">): Promise<{ error?: string }> {
  const age = Date.now() / 1000 - agreed.at;
  if (!(age >= -60 && age <= QUOTE_MINUTES * 60)) return { error: "That price has expired. Choose the plan again to see today's price." };
  try {
    const c = await paidChange(admin, shopId, agreed.plan, agreed.interval);
    if ("error" in c) return c;
    const now = await quote(c, agreed.plan, agreed.interval, agreed.at);
    if (Math.round(now.today * 100) !== Math.round(agreed.today * 100)) return { error: "The price changed since you looked. Choose the plan again to see today's price." };
    await stripe().subscriptions.update(c.sub.id, {
      items: [{ id: c.item.id, price: c.price }],
      proration_behavior: "always_invoice", proration_date: agreed.at,
      payment_behavior: "error_if_incomplete",
      metadata: { ...c.sub.metadata, plan_key: agreed.plan, interval: agreed.interval },
    }, { idempotencyKey: `plan-change-${c.sub.id}-${c.price}-${agreed.at}` });
  } catch (e) {
    console.error("plan change failed", e);
    const card = (e as { type?: string }).type === "StripeCardError" || (e as { statusCode?: number }).statusCode === 402;
    return { error: card ? "Your card was declined, so your plan hasn't changed. Update your card under Manage billing and try again." : "We couldn't change your plan. Nothing was charged. Try again in a minute." };
  }
  const { error } = await admin.from("shops").update({ plan: agreed.plan, billing_interval: agreed.interval }).eq("id", shopId);
  return error ? { error: "Stripe has your new plan but we couldn't save it here. Refresh the page." } : {};
}
