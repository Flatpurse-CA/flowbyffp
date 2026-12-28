import { NextResponse } from "next/server";
import { getShopContext } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { closeOpenCharge, loadCheckout } from "@/lib/checkout/settle";
import { cleanTip } from "@/lib/checkout/totals";

/**
 * Starts an in-person card payment, directly on the shop's own Stripe account
 * and with no platform fee. The amount always comes from the booking.
 *
 * Capture is automatic on purpose: Interac debit is declined on every payment
 * set to manual capture.
 *
 * channel "reader": a smart reader, where the client picks the tip on the reader.
 * channel "tap": Tap to Pay in the native app, where the tip is passed in.
 */
export async function POST(req: Request) {
  const ctx = await getShopContext();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const appointmentId = typeof body?.appointmentId === "string" ? body.appointmentId : null;
  const channel = body?.channel === "tap" ? "tap" : "reader";
  if (!appointmentId) return NextResponse.json({ error: "Which booking is this for?" }, { status: 400 });

  const admin = createAdminClient();
  const c = await loadCheckout(admin, { id: appointmentId, shopId: ctx.shopId });
  if (!c) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  if (!c.shop.stripe_connected || !c.shop.stripe_account_id) return NextResponse.json({ error: "Connect Stripe in Settings > Payments to take card payments" }, { status: 400 });
  if (["completed", "cancelled", "no_show"].includes(c.appt.status)) return NextResponse.json({ error: "This visit is already closed" }, { status: 409 });
  const tip = channel === "tap" ? cleanTip(body?.tip ?? 0) : 0;
  if (tip === null) return NextResponse.json({ error: "Check the tip amount" }, { status: 400 });
  const amount = Math.round((c.due + tip) * 100);
  if (amount < 50) return NextResponse.json({ error: "There's nothing left to charge. Close it as cash instead." }, { status: 400 });

  try {
    if (await closeOpenCharge(admin, c) === "paid") return NextResponse.json({ error: "This visit is already paid" }, { status: 409 });
    const pi = await stripe().paymentIntents.create({
      amount,
      currency: c.currency,
      payment_method_types: c.currency === "cad" && c.shop.interac_enabled ? ["card_present", "interac_present"] : ["card_present"],
      capture_method: "automatic",
      metadata: { appointment_id: appointmentId, kind: "chair", channel, ...(channel === "tap" ? { tip_cents: String(Math.round(tip * 100)) } : {}) },
    }, { stripeAccount: c.shop.stripe_account_id });
    await admin.from("appointments").update({ checkout_session_id: pi.id, checkout_channel: channel === "reader" ? "reader" : null, checkout_started_at: new Date().toISOString() }).eq("id", appointmentId);
    return NextResponse.json({
      clientSecret: pi.client_secret, paymentIntentId: pi.id,
      tipsOn: c.tipsOn, tipBaseCents: Math.round(c.tax.subtotal * 100),
    });
  } catch (e) {
    console.error("in-person payment failed to start", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't start the payment" }, { status: 502 });
  }
}
