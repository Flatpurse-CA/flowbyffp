"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { getRequestOrigin } from "@/lib/requestOrigin";
import { checkRateLimit } from "@/lib/rateLimit";
import { closeOpenCharge, loadCheckout } from "@/lib/checkout/settle";
import { cleanTip } from "@/lib/checkout/totals";
import { bookNext } from "@/lib/checkout/nextVisit";

const TOKEN = /^[a-f0-9]{24}$/;

/** The client picked a tip: build a Stripe payment page for the exact total on the salon's own account. */
export async function startPayment(token: string, tipInput: number): Promise<{ url?: string; error?: string }> {
  if (!TOKEN.test(token)) return { error: "This bill can't be found" };
  if (!await checkRateLimit(`pay:${token}`, 15, 10 * 60 * 1000)) return { error: "Too many tries. Wait a few minutes and try again." };
  const admin = createAdminClient();
  const c = await loadCheckout(admin, { token });
  if (!c) return { error: "This bill can't be found" };
  if (c.appt.status === "completed") return { error: "This bill is already paid" };
  if (["cancelled", "no_show"].includes(c.appt.status)) return { error: "This booking is closed. Ask the front desk." };
  if (!c.shop.stripe_connected || !c.shop.stripe_account_id) return { error: "Card payments aren't set up here yet. Ask the front desk." };
  const tip = c.tipsOn ? cleanTip(tipInput) : 0;
  if (tip === null) return { error: "Check the tip amount" };
  const dueCents = Math.round(c.due * 100);
  const tipCents = Math.round(tip * 100);
  if (dueCents + tipCents < 50) return { error: "There's nothing left to pay" };

  const account = { stripeAccount: c.shop.stripe_account_id };
  const origin = await getRequestOrigin();
  try {
    // Changing the tip starts over, so close the last page first: only one can ever be paid.
    if (await closeOpenCharge(admin, c) === "paid") return { error: "This bill is already paid" };
    const line = (name: string, cents: number) => ({ price_data: { currency: c.currency, product_data: { name }, unit_amount: cents }, quantity: 1 });
    const session = await stripe().checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [
        ...(dueCents > 0 ? [line(c.paid > 0 ? `${c.appt.service_name} (balance)` : c.appt.service_name, dueCents)] : []),
        ...(tipCents > 0 ? [line("Tip", tipCents)] : []),
      ],
      ...(c.appt.client_email ? { customer_email: c.appt.client_email } : {}),
      payment_intent_data: { metadata: { appointment_id: c.appt.id, kind: "chair", channel: c.appt.checkout_channel === "qr" ? "qr" : "link", tip_cents: String(tipCents), tax_amount: c.tax.tax.toFixed(2) } },
      success_url: `${origin}/pay/${token}?done=1`,
      cancel_url: `${origin}/pay/${token}`,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    }, account);
    await admin.from("appointments").update({ checkout_session_id: session.id }).eq("id", c.appt.id);
    return { url: session.url ?? undefined };
  } catch (e) {
    console.error("client payment page failed", e);
    return { error: "Couldn't open the payment page. Try again, or pay at the front desk." };
  }
}

/** One tap after paying: books the visit suggested on the page. */
export async function bookNextFromPay(token: string, startsAt: string): Promise<{ error?: string }> {
  if (!TOKEN.test(token)) return { error: "This bill can't be found" };
  if (!await checkRateLimit(`pay-next:${token}`, 5, 10 * 60 * 1000)) return { error: "Too many tries. Wait a few minutes and try again." };
  const admin = createAdminClient();
  const c = await loadCheckout(admin, { token });
  if (!c || c.appt.status !== "completed" || !c.shop.book_next_enabled) return { error: "Ask the front desk to book your next visit" };
  const { error } = await bookNext(admin, { id: c.appt.id, shopId: c.appt.shop_id, startsAt });
  return error ? { error } : {};
}
