import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { settleIntent } from "@/lib/checkout/settle";
import { checkRateLimit } from "@/lib/rateLimit";
import { stripe } from "@/lib/stripe";
import { VOICE_SOURCE } from "@/lib/voice/core";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

/**
 * The deposit link Flo texts after a phone booking. Opens Stripe's own card
 * page on the salon's account. Stripe sends the client back here after paying,
 * which records the deposit without waiting for the webhook.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const manage = `${site()}/a/${token}`;
  const go = (url: string) => NextResponse.redirect(url, 303);
  if (!/^[a-f0-9]{24}$/.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!await checkRateLimit(`deposit:${token}`, 15, 10 * 60_000)) return go(`${manage}?deposit=retry`);

  const admin = createAdminClient();
  const { data: a } = await admin.from("appointments").select("id, shop_id, status, booking_source, deposit_amount, paid_amount, starts_at").eq("manage_token", token).maybeSingle();
  const cents = Math.round(Number(a?.deposit_amount ?? 0) * 100);
  // Already paid, cancelled, or nothing owed: their booking page says so.
  if (!a || a.booking_source !== VOICE_SOURCE || a.status !== "deposit" || a.paid_amount != null || cents < 50 || new Date(a.starts_at as string).getTime() < Date.now()) return go(manage);
  const { data: shop } = await admin.from("shops").select("country, stripe_account_id, stripe_connected").eq("id", a.shop_id).maybeSingle();
  if (!shop?.stripe_connected || !shop.stripe_account_id) return go(manage);

  const accountId = shop.stripe_account_id as string;
  const currency = (shop.country as string | null)?.trim().toLowerCase() === "united states" ? "usd" : "cad";
  try {
    // The same key gives back the same page, so tapping the link twice can't pay twice.
    let key = `voice-deposit-${a.id}-${cents}`;
    for (let i = 0; i < 4; i++) {
      const made = await stripe().checkout.sessions.create({
        mode: "payment", payment_method_types: ["card"],
        line_items: [{ price_data: { currency, product_data: { name: "Booking deposit" }, unit_amount: cents }, quantity: 1 }],
        payment_intent_data: { metadata: { appointment_id: a.id as string, kind: "deposit" } },
        success_url: `${manage}/deposit`, cancel_url: manage,
      }, { stripeAccount: accountId, idempotencyKey: key });
      const now = await stripe().checkout.sessions.retrieve(made.id, { expand: ["payment_intent"] }, { stripeAccount: accountId });
      if (now.status === "complete") {
        await settleIntent(admin, now.payment_intent as Stripe.PaymentIntent, accountId);
        return go(manage);
      }
      if (now.status === "open" && now.url) return go(now.url);
      key = `${key}-${made.id.slice(-8)}`; // that page expired: start a new one
    }
  } catch (e) {
    console.error("[voice] deposit page failed", e);
  }
  return go(`${manage}?deposit=retry`);
}
