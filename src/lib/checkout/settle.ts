import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { computeTax, shopTaxSettings, type TaxBreakdown } from "@/lib/tax";
import { enqueueJob } from "@/lib/scheduler";
import { newManageToken } from "@/lib/booking/policy";
import { DEFAULT_TIP_PRESETS, alreadyPaid, balanceDue, paidSoFar } from "@/lib/checkout/totals";

const SHOP_COLUMNS = "id, name, handle, country, timezone, stripe_account_id, stripe_connected, province, province_code, tax_registered, pst_on_services, tax_inclusive, tips_enabled, tip_presets, checkout_qr_enabled, checkout_link_enabled, interac_enabled, book_next_enabled, review_request_enabled, review_delay_hours";
const APPT_COLUMNS = "id, shop_id, status, price, service_name, stylist_name, client_name, client_email, client_phone, paid_amount, deposit_amount, refunded_amount, tip_amount, starts_at, checkout_token, checkout_session_id, checkout_channel";

export type Checkout = {
  appt: {
    id: string; shop_id: string; status: string; service_name: string; stylist_name: string | null; client_name: string;
    client_email: string | null; client_phone: string | null; paid_amount: number | null; deposit_amount: number | null; refunded_amount: number | null;
    tip_amount: number | null; price: number; starts_at: string; checkout_token: string | null; checkout_session_id: string | null; checkout_channel: string | null;
  };
  shop: {
    id: string; name: string; handle: string | null; timezone: string | null; stripe_account_id: string | null; stripe_connected: boolean;
    checkout_qr_enabled: boolean; checkout_link_enabled: boolean; interac_enabled: boolean; book_next_enabled: boolean;
    review_request_enabled: boolean; review_delay_hours: number;
  };
  tax: TaxBreakdown;
  paid: number;
  due: number;
  tipsOn: boolean;
  tipPresets: number[];
  currency: "cad" | "usd";
};

/** Everything needed to ring up one visit, worked out from the database, never from the browser. */
export async function loadCheckout(admin: SupabaseClient, by: { id: string; shopId: string } | { token: string }): Promise<Checkout | null> {
  const q = admin.from("appointments").select(APPT_COLUMNS);
  const { data: a } = "token" in by ? await q.eq("checkout_token", by.token).maybeSingle() : await q.eq("id", by.id).eq("shop_id", by.shopId).maybeSingle();
  if (!a) return null;
  const { data: s } = await admin.from("shops").select(SHOP_COLUMNS).eq("id", a.shop_id).maybeSingle();
  if (!s) return null;
  const { data: exempt } = await admin.from("services").select("id").eq("shop_id", a.shop_id).eq("name", a.service_name).eq("tax_exempt", true).limit(1);
  const tax = computeTax(shopTaxSettings(s), [{ amount: Number(a.price), kind: "service", exempt: Boolean(exempt?.length) }]);
  const appt = a as unknown as Checkout["appt"];
  return {
    appt, shop: s as unknown as Checkout["shop"], tax,
    paid: alreadyPaid(appt), due: balanceDue(tax.total, appt),
    tipsOn: s.tips_enabled !== false,
    tipPresets: Array.isArray(s.tip_presets) && s.tip_presets.length === 3 ? (s.tip_presets as number[]) : DEFAULT_TIP_PRESETS,
    currency: (s.country as string | null)?.trim().toLowerCase() === "united states" ? "usd" : "cad",
  };
}

export async function ensureCheckoutToken(admin: SupabaseClient, c: Checkout): Promise<string> {
  if (c.appt.checkout_token) return c.appt.checkout_token;
  const token = newManageToken();
  const { data } = await admin.from("appointments").update({ checkout_token: token }).eq("id", c.appt.id).is("checkout_token", null).select("checkout_token").maybeSingle();
  if (data) return token;
  const { data: again } = await admin.from("appointments").select("checkout_token").eq("id", c.appt.id).maybeSingle();
  return (again?.checkout_token as string | null) ?? token;
}

/**
 * Marks a visit done and paid. Safe to call twice: only the first call for a
 * visit changes anything. `collected` is what was just taken, tip included.
 */
export async function finishVisit(admin: SupabaseClient, input: {
  appointmentId: string; shopId: string; tip: number; collected: number; method: string; paymentIntentId?: string | null;
}): Promise<{ done: boolean; error?: string }> {
  const c = await loadCheckout(admin, { id: input.appointmentId, shopId: input.shopId });
  if (!c) return { done: false, error: "Booking not found" };
  if (c.appt.status === "completed") return { done: false };
  const now = new Date().toISOString();
  const { data, error } = await admin.from("appointments").update({
    status: "completed", completed_at: now, updated_at: now,
    tax_amount: c.tax.tax, tax_breakdown: c.tax,
    tip_amount: input.tip, payment_method: input.method,
    // Everything the client paid for this visit: deposit, balance and tip.
    paid_amount: Math.round((paidSoFar(c.appt) + input.collected) * 100) / 100,
    ...(input.paymentIntentId ? { stripe_payment_intent: input.paymentIntentId } : {}),
  }).eq("id", input.appointmentId).eq("shop_id", input.shopId).neq("status", "completed").select("id").maybeSingle();
  if (error) return { done: false, error: error.message };
  if (!data) return { done: false };

  if (c.shop.review_request_enabled && (c.appt.client_email || c.appt.client_phone)) {
    await enqueueJob("review.request", new Date(Date.now() + Number(c.shop.review_delay_hours ?? 2) * 3_600_000), { appointmentId: input.appointmentId }, { shopId: input.shopId, dedupeKey: `review:${input.appointmentId}` });
  }
  return { done: true };
}

/**
 * Closes the last unfinished way of paying a visit (a pay page or a reader
 * payment), so only one can ever go through. Call it before starting a new one
 * or taking cash. "paid" means the last one went through and is now recorded.
 */
export async function closeOpenCharge(admin: SupabaseClient, c: Checkout): Promise<"paid" | "clear"> {
  const id = c.appt.checkout_session_id;
  if (!id || !c.shop.stripe_account_id) return "clear";
  if (await syncClientPayment(admin, c)) return "paid";
  const account = { stripeAccount: c.shop.stripe_account_id };
  try {
    if (id.startsWith("pi_")) {
      const pi = await stripe().paymentIntents.retrieve(id, {}, account);
      if (pi.status !== "canceled") await stripe().paymentIntents.cancel(id, {}, account);
    } else {
      const session = await stripe().checkout.sessions.retrieve(id, {}, account);
      if (session.status === "open") await stripe().checkout.sessions.expire(id, {}, account);
      else if (session.status === "complete" && session.payment_status !== "paid") throw new Error("still processing");
    }
    return "clear";
  } catch (e) {
    console.error("couldn't close the last payment", e);
    // It may have gone through a second ago.
    if (await syncClientPayment(admin, c)) return "paid";
    throw new Error("The last payment is still going through. Wait a few seconds and try again.");
  }
}

/**
 * Records a successful card charge made on a salon's own Stripe account.
 * `accountId` must be the account the charge really happened on, so one salon's
 * payment can never settle another salon's booking.
 */
export async function settleIntent(admin: SupabaseClient, pi: Stripe.PaymentIntent, accountId: string | null | undefined): Promise<void> {
  const id = pi.metadata?.appointment_id;
  if (!id || pi.status !== "succeeded" || !accountId) return;
  // No-show and late-cancel fees are recorded where they are charged.
  if (pi.metadata.fee_kind) return;
  const { data: a } = await admin.from("appointments").select("id, shop_id, status, paid_amount, stripe_payment_intent, deposit_payment_intent").eq("id", id).maybeSingle();
  if (!a) return;
  const { data: shop } = await admin.from("shops").select("stripe_account_id").eq("id", a.shop_id).maybeSingle();
  if (shop?.stripe_account_id !== accountId) return;
  const amount = pi.amount_received / 100;

  if (pi.metadata.kind === "chair") {
    const tip = Number(pi.metadata.tip_cents ?? pi.amount_details?.tip?.amount ?? 0) / 100;
    let method = pi.metadata.channel || "card";
    if (method === "reader") {
      const charge = pi.latest_charge;
      const full = typeof charge === "string" ? await stripe().charges.retrieve(charge, {}, { stripeAccount: accountId }).catch(() => null) : charge;
      if (full?.payment_method_details?.type === "interac_present") method = "interac";
    }
    await finishVisit(admin, { appointmentId: id, shopId: a.shop_id as string, tip, collected: amount, method, paymentIntentId: pi.id });
    return;
  }

  // Paid while booking online: a deposit, or the full price.
  if (a.stripe_payment_intent === pi.id || a.deposit_payment_intent === pi.id) return;
  if (a.status === "completed") return;
  const deposit = pi.metadata.kind === "deposit";
  await admin.from("appointments").update({
    paid_amount: amount, payment_method: "card",
    ...(deposit ? { deposit_amount: amount, deposit_payment_intent: pi.id } : { stripe_payment_intent: pi.id }),
    ...(a.status === "pending" || a.status === "deposit" ? { status: "confirmed" } : {}),
    updated_at: new Date().toISOString(),
  }).eq("id", id);
}

/** Asks Stripe whether the last pay page or reader payment went through, so nothing depends on a webhook arriving first. */
export async function syncClientPayment(admin: SupabaseClient, c: Checkout): Promise<boolean> {
  if (c.appt.status === "completed") return true;
  if (!c.appt.checkout_session_id || !c.shop.stripe_account_id) return false;
  try {
    if (c.appt.checkout_session_id.startsWith("pi_")) {
      const pi = await stripe().paymentIntents.retrieve(c.appt.checkout_session_id, { expand: ["latest_charge"] }, { stripeAccount: c.shop.stripe_account_id });
      if (pi.status !== "succeeded") return false;
      await settleIntent(admin, pi, c.shop.stripe_account_id);
      return true;
    }
    const session = await stripe().checkout.sessions.retrieve(c.appt.checkout_session_id, { expand: ["payment_intent.latest_charge"] }, { stripeAccount: c.shop.stripe_account_id });
    if (session.payment_status !== "paid" || !session.payment_intent || typeof session.payment_intent === "string") return false;
    await settleIntent(admin, session.payment_intent, c.shop.stripe_account_id);
    return true;
  } catch {
    return false;
  }
}
