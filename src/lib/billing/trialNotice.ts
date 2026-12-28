import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { FOUNDERS_PRICES, getPlan, type BillablePlanKey, type BillingInterval } from "@/lib/plans";
import { TRIAL_DAYS } from "@/lib/dashboard/accessStatus";
import { fmtDate, trialStats, type TrialStats } from "@/lib/billing/notices";
import { livePrice } from "@/lib/billing/subscription";
import { planThatKeeps } from "@/lib/billing/trialPick";

const DAY_MS = 24 * 60 * 60 * 1000;
export type TrialPlan = { key: BillablePlanKey; label: string; price: number; fits: boolean; staffLimit: number | null };

export type TrialNotice = {
  day: number;
  chargeDate: string;
  per: "month" | "year";
  current: BillablePlanKey;
  currentLabel: string;
  pick: BillablePlanKey;
  plans: TrialPlan[];
  staff: number;
  stats: TrialStats;
  last4: string | null;
  founders: boolean;
  discounted: boolean;
  canExtend: boolean;
};

/** Data for the day 12 trial-end screen and the banner that follows it. Null on every other day. */
export async function getTrialNotice(admin: SupabaseClient, shopId: string): Promise<TrialNotice | null> {
  const { data: shop } = await admin
    .from("shops")
    .select("plan, billing_interval, is_founder, trial_started_at, subscription_status, subscription_id, stripe_customer_id, billing_notices, noshow_recovery_enabled, filler_enabled, winback_enabled, reminders_enabled, birthday_enabled, frontdesk_enabled")
    .eq("id", shopId)
    .maybeSingle();
  if (!shop || shop.subscription_status !== "trialing" || !shop.trial_started_at) return null;

  const extended = Boolean((shop.billing_notices as Record<string, string> | null)?.trial_extended);
  const charge = new Date(shop.trial_started_at).getTime() + (TRIAL_DAYS + (extended ? 7 : 0)) * DAY_MS;
  const daysLeft = Math.ceil((charge - Date.now()) / DAY_MS);
  if (daysLeft > 2 || daysLeft < 1) return null;

  const [stats, live, { count: staff }, pms] = await Promise.all([
    trialStats(admin, shopId, shop.trial_started_at),
    livePrice(shop.subscription_id as string | null),
    admin.from("staff").select("id", { count: "exact", head: true }).eq("shop_id", shopId).eq("active", true),
    shop.stripe_customer_id ? stripe().paymentMethods.list({ customer: shop.stripe_customer_id, type: "card", limit: 1 }).catch(() => null) : null,
  ]);
  // Plan limits count the owner as a team member (see inviteStaff).
  const team = (staff ?? 0) + 1;
  const interval: BillingInterval = live?.interval ?? (shop.billing_interval === "annual" ? "annual" : "monthly");
  const founders = live?.founders ?? Boolean(shop.is_founder);
  const current = (["starter", "pro", "pro_plus"].includes(shop.plan) ? shop.plan : "pro_plus") as BillablePlanKey;
  const on = { noshow: shop.noshow_recovery_enabled, filler: shop.filler_enabled, winback: shop.winback_enabled, reminders: shop.reminders_enabled, birthday: shop.birthday_enabled, frontdesk: shop.frontdesk_enabled };
  const flows = [...Object.entries(on).filter(([, v]) => v).map(([k]) => k), ...stats.flows.map((f) => f.key)];

  return {
    day: TRIAL_DAYS - daysLeft,
    chargeDate: fmtDate(live?.trialEnd ?? new Date(charge)),
    per: interval === "annual" ? "year" : "month",
    current, currentLabel: getPlan(current).label,
    pick: planThatKeeps({ flows, staff: team }),
    plans: (["starter", "pro", "pro_plus"] as BillablePlanKey[]).map((key) => {
      const p = getPlan(key);
      const list = (interval === "annual" ? p.annualPrice : p.monthlyPrice) ?? 0;
      return { key, label: p.label, price: key === current && live ? live.amount : founders ? FOUNDERS_PRICES[key][interval] : list, fits: team <= (p.teamMemberLimit ?? Infinity), staffLimit: p.teamMemberLimit };
    }),
    staff: team, stats, founders, discounted: live?.discounted ?? false,
    last4: pms?.data[0]?.card?.last4 ?? null,
    canExtend: !extended && !shop.is_founder && stats.bookings < 3 && stats.recovered === 0,
  };
}
