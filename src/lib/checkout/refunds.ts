import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";

export const REFUND_COLUMNS = "id, shop_id, paid_amount, refunded_amount, tax_amount, payment_method, stripe_payment_intent, deposit_payment_intent";
export type RefundAppt = { id: string; shop_id: string; paid_amount: number | null; refunded_amount: number | null; tax_amount: number | null; payment_method: string | null; stripe_payment_intent: string | null; deposit_payment_intent: string | null };
export type RefundCharge = { intent: string; chargeId: string; leftCents: number; refundedCents: number; interac: boolean };

/** A visit's card charges, the final bill first and then the deposit. */
export async function visitCharges(a: RefundAppt, account: string): Promise<RefundCharge[]> {
  const ids = [...new Set([a.stripe_payment_intent, a.deposit_payment_intent].filter((x): x is string => Boolean(x)))];
  const intents = await Promise.all(ids.map((id) => stripe().paymentIntents.retrieve(id, { expand: ["latest_charge"] }, { stripeAccount: account })));
  return intents.flatMap((pi) => {
    const c = pi.latest_charge as Stripe.Charge | null;
    if (!c || typeof c === "string" || !c.paid) return [];
    return [{ intent: pi.id, chargeId: c.id, leftCents: c.amount - c.amount_refunded, refundedCents: c.amount_refunded, interac: c.payment_method_details?.type === "interac_present" }];
  });
}

/** Splits a refund over the visit's charges. Whatever no card covers was paid in cash. */
export function splitRefund(cents: number, charges: Pick<RefundCharge, "intent" | "leftCents" | "interac">[]) {
  let left = cents;
  const parts = charges.map((c) => {
    const take = Math.min(left, Math.max(0, c.leftCents));
    left -= take;
    return { intent: c.intent, cents: take, interac: c.interac };
  }).filter((p) => p.cents > 0);
  return { card: parts.filter((p) => !p.interac), interac: parts.filter((p) => p.interac), cashCents: left };
}

/** Sets the refunded total from Stripe plus any cash handed back, so Flow and Stripe never disagree. */
export async function syncRefunded(admin: SupabaseClient, a: RefundAppt, account: string | null): Promise<number> {
  const [charges, { data: cash }] = await Promise.all([
    account ? visitCharges(a, account) : Promise.resolve([]),
    admin.from("refunds").select("amount").eq("appointment_id", a.id).is("stripe_refund_id", null),
  ]);
  const total = (charges.reduce((s, c) => s + c.refundedCents, 0) + (cash ?? []).reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0)) / 100;
  if (total !== Number(a.refunded_amount ?? 0)) await admin.from("appointments").update({ refunded_amount: total }).eq("id", a.id);
  return total;
}

/** A refund made straight in Stripe (or in the embedded payments list), reported by the webhook. */
export async function recordStripeRefund(admin: SupabaseClient, charge: Stripe.Charge, accountId: string | null | undefined): Promise<void> {
  const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intent || !accountId || !/^pi_\w+$/.test(intent)) return;
  const { data: shop } = await admin.from("shops").select("id").eq("stripe_account_id", accountId).maybeSingle();
  if (!shop) return;
  const { data: a } = await admin.from("appointments").select(REFUND_COLUMNS).eq("shop_id", shop.id).or(`stripe_payment_intent.eq.${intent},deposit_payment_intent.eq.${intent}`).limit(1).maybeSingle();
  if (!a) return;
  const appt = a as unknown as RefundAppt;
  const list = await stripe().refunds.list({ payment_intent: intent, limit: 100 }, { stripeAccount: accountId });
  const rows = list.data.filter((r) => r.status !== "failed" && r.status !== "canceled").map((r) => ({
    shop_id: shop.id, appointment_id: appt.id, amount: r.amount / 100, tax_amount: refundTax(appt, r.amount / 100),
    reason: r.metadata?.reason || "Refunded in Stripe", stripe_refund_id: r.id,
  }));
  if (rows.length) await admin.from("refunds").upsert(rows, { onConflict: "stripe_refund_id", ignoreDuplicates: true });
  await syncRefunded(admin, appt, accountId);
}

/** Tax goes back in proportion to the refund. */
export function refundTax(a: Pick<RefundAppt, "tax_amount" | "paid_amount">, amount: number): number {
  const paid = Number(a.paid_amount ?? 0);
  return paid > 0 ? Math.round((Number(a.tax_amount ?? 0) * amount / paid) * 100) / 100 : 0;
}
